import "server-only";
import { computeSlots, type Busy } from "../booking";
import type { Booking, BookingPage, BookingService } from "../types";
import { HttpError, adminClient } from "./auth";
import { addBookingEvent, readBusy, removeBookingEvent } from "./connectors/booking-calendar";
import { emailConfigured, renderEmail, sendEmail } from "./email";
import { getAccessTokenFor } from "./oauth";

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PublicBusiness { name: string; logo_url: string | null; website: string | null }
interface OpenPage { page: BookingPage; business: PublicBusiness & { owner_id: string }; services: BookingService[] }

/** The visitor's address as set by the hosting proxy; used only for rate limits. */
export const clientIp = (req: Request) => req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown";

export async function openPage(slug: string): Promise<OpenPage> {
  const missing = new HttpError(404, "This booking page isn't available.");
  if (!/^[a-z0-9-]{3,60}$/.test(slug)) throw missing;
  const admin = adminClient();
  const { data, error } = await admin.from("booking_pages").select("*, businesses(name, logo_url, website, owner_id)").eq("slug", slug).eq("enabled", true).maybeSingle();
  if (error) throw new Error(`booking page: ${error.message}`);
  if (!data) throw missing;
  const { businesses, ...page } = data as BookingPage & { businesses: OpenPage["business"] };
  const { data: services, error: e2 } = await admin.from("booking_services").select("*").eq("business_id", page.business_id).eq("active", true).order("position").order("created_at");
  if (e2) throw new Error(`booking services: ${e2.message}`);
  return { page, business: businesses, services: (services ?? []) as BookingService[] };
}

/** Only what a visitor may see: never ids of the business, calendar or people. */
export function publicPage({ page, business, services }: OpenPage) {
  return {
    title: page.title || `Book with ${business.name}`, intro: page.intro, timezone: page.timezone, max_days_ahead: page.max_days_ahead,
    business: { name: business.name, logo_url: business.logo_url, website: business.website },
    services: services.map((s) => ({ id: s.id, name: s.name, description: s.description, duration_minutes: s.duration_minutes, price_label: s.price_label })),
  };
}

const live = new Map<string, { at: number; busy: Promise<Busy[]> }>();
/** Connected-calendar busy times, shared for a few seconds so browsing dates doesn't hammer the provider. */
async function connectedBusy(page: BookingPage, from: number, to: number, fresh: boolean): Promise<Busy[]> {
  if (!page.calendar_integration_id) return [];
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("id, provider, status").eq("id", page.calendar_integration_id).eq("business_id", page.business_id).maybeSingle();
  if (!integ) return [];
  try {
    if (integ.status !== "connected") throw new HttpError(409, "Calendar not connected.");
    const key = `${integ.id}:${from}:${to}:${page.timezone}`;
    const hit = live.get(key);
    if (!fresh && hit && Date.now() - hit.at < 20_000) return await hit.busy;
    const busy = getAccessTokenFor(integ.id).then((t) => readBusy(integ.provider, t, new Date(from).toISOString(), new Date(to).toISOString(), page.timezone));
    if (live.size > 500) live.clear();
    live.set(key, { at: Date.now(), busy });
    busy.catch(() => live.delete(key));
    return await busy;
  } catch (e) {
    // The calendar can't be reached or needs reconnecting. Fall back to its last synced copy so the page keeps working;
    // the owner sees a warning on the Booking page, and new bookings are flagged until they're added.
    console.warn("booking: live calendar check failed, using synced copy:", (e as Error).message);
    const { data, error } = await admin.from("integration_items").select("starts_at, ends_at").eq("integration_id", integ.id).eq("kind", "event").eq("deleted", false)
      .lt("starts_at", new Date(to).toISOString()).gt("ends_at", new Date(from).toISOString()).limit(1000);
    if (error) throw new Error(`synced events: ${error.message}`);
    return (data ?? []).map((i) => ({ start: Date.parse(i.starts_at), end: Date.parse(i.ends_at) }));
  }
}

export async function freeSlots({ page, business }: OpenPage, service: BookingService, from: number, to: number, fresh = false): Promise<number[]> {
  from = Math.max(from, Date.now());
  to = Math.min(to, Date.now() + (page.max_days_ahead + 2) * DAY);
  if (to <= from) return [];
  // Look a day either side so long events and buffers at the edges count.
  const lo = Math.floor((from - DAY) / 60_000) * 60_000, hi = Math.ceil((to + DAY) / 60_000) * 60_000;
  const loIso = new Date(lo).toISOString(), hiIso = new Date(hi).toISOString();
  const admin = adminClient();
  const [emp, events, bookings, external] = await Promise.all([
    admin.from("employees").select("id").eq("business_id", page.business_id).eq("user_id", business.owner_id).maybeSingle(),
    admin.from("events").select("start_at, end_at, attendee_ids").eq("business_id", page.business_id).lt("start_at", hiIso).gt("end_at", loIso).limit(1000),
    admin.from("bookings").select("start_at, end_at").eq("business_id", page.business_id).eq("status", "confirmed").lt("start_at", hiIso).gt("end_at", loIso).limit(1000),
    connectedBusy(page, lo, hi, fresh),
  ]);
  const failed = emp.error ?? events.error ?? bookings.error;
  if (failed) throw new Error(`availability: ${failed.message}`);
  const ownerId = emp.data?.id as string | undefined;
  // Team events the owner isn't part of don't block the owner's time.
  const mine = (events.data ?? []).filter((e) => !e.attendee_ids?.length || (ownerId && e.attendee_ids.includes(ownerId)));
  const busy = [...mine, ...(bookings.data ?? [])].map((e) => ({ start: Date.parse(e.start_at), end: Date.parse(e.end_at) }));
  return computeSlots(page, service.duration_minutes, [...busy, ...external], from, to);
}

const DB_ERRORS: Record<string, [number, string]> = {
  slot_taken: [409, "That time was just taken. Pick another one."],
  page_closed: [404, "This booking page isn't available."],
  service_unavailable: [404, "That service isn't available any more."],
  too_many_bookings: [429, "There are too many upcoming bookings already. Contact the business directly."],
  not_found: [404, "We couldn't find that booking."],
  already_started: [409, "This booking has already started, so it can't be cancelled here."],
};
function dbError(message: string): Error {
  const known = Object.entries(DB_ERRORS).find(([k]) => message.includes(k));
  return known ? new HttpError(...known[1]) : new Error(`booking: ${message}`);
}

export interface BookingRequest { serviceId: string; start: string; name: string; email: string; phone?: string; notes?: string; timezone: string }

export async function createBooking(open: OpenPage, r: BookingRequest, origin: string): Promise<Booking> {
  const service = open.services.find((s) => s.id === r.serviceId);
  if (!service) throw new HttpError(404, "That service isn't available any more.");
  const start = Date.parse(r.start);
  // Re-check against opening hours and the live calendar. The database then re-checks OwnerOS's own calendar under a lock.
  const free = await freeSlots(open, service, start, start + 1, true);
  if (!free.includes(start)) throw new HttpError(409, "That time was just taken. Pick another one.");
  const { data, error } = await adminClient().rpc("create_booking", {
    p_page: open.page.id, p_service: service.id, p_start: new Date(start).toISOString(), p_name: r.name, p_email: r.email,
    p_phone: r.phone || null, p_notes: r.notes || null, p_timezone: r.timezone,
  });
  if (error) throw dbError(error.message);
  live.clear();
  const booking = await pushToCalendar(data as Booking, origin);
  // The calendar invitation is the confirmation. Without one, OwnerOS sends its own, if email is set up.
  if (!open.page.send_invites || booking.invited || !(await emailClient(booking, "confirmed", origin))) return booking;
  const { error: e2 } = await adminClient().from("bookings").update({ emailed: true }).eq("id", booking.id);
  if (e2) console.error("booking: couldn't record confirmation email", e2.message);
  return { ...booking, emailed: true };
}

/** Emails the client about their booking. Returns whether it was sent; a failure never undoes the booking. */
async function emailClient(b: Booking, kind: "confirmed" | "cancelled", origin: string): Promise<boolean> {
  if (!emailConfigured()) return false;
  try {
    const { data } = await adminClient().from("businesses").select("name").eq("id", b.business_id).single();
    const business = (data?.name as string) ?? "the business";
    const when = new Intl.DateTimeFormat("en-US", { timeZone: b.timezone, weekday: "long", month: "long", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(b.start_at));
    const confirmed = kind === "confirmed";
    const mail = renderEmail({
      businessName: business,
      heading: confirmed ? "Your booking is confirmed" : "Your booking was cancelled",
      paragraphs: [`${b.service_name} with ${business}`, when, ...(confirmed && b.location ? [`Where: ${b.location}`] : [])],
      ...(confirmed ? { button: { label: "View or cancel booking", url: `${origin}/book/manage/${b.manage_token}` } } : {}),
    });
    await sendEmail({ to: b.email, subject: `${confirmed ? "Booking confirmed" : "Booking cancelled"}: ${b.service_name} with ${business}`, ...mail, fromName: business, idempotencyKey: `booking-${b.id}-${kind}` });
    return true;
  } catch (e) {
    console.error("booking: email failed", (e as Error).message);
    return false;
  }
}

/** Adds a confirmed booking to the connected calendar and records what happened. Never throws: the booking already stands. */
export async function pushToCalendar(b: Booking, origin: string): Promise<Booking> {
  if (!b.calendar_integration_id || b.status !== "confirmed") return b;
  const admin = adminClient();
  let patch: Partial<Booking>;
  try {
    const [{ data: integ }, { data: page }] = await Promise.all([
      admin.from("integrations").select("id, provider").eq("id", b.calendar_integration_id).eq("business_id", b.business_id).maybeSingle(),
      admin.from("booking_pages").select("send_invites").eq("business_id", b.business_id).maybeSingle(),
    ]);
    if (!integ) throw new HttpError(409, "That calendar isn't connected any more.");
    const invited = !!page?.send_invites && !b.emailed; // don't confirm the same booking twice
    const description = [
      `Booked online by ${b.name} (${b.email}${b.phone ? `, ${b.phone}` : ""}).`, b.notes && `Note: ${b.notes}`,
      `Cancel: ${origin}/book/manage/${b.manage_token}`,
    ].filter(Boolean).join("\n\n");
    const id = await addBookingEvent(integ.provider, await getAccessTokenFor(integ.id), {
      id: b.id, title: `${b.service_name} with ${b.name}`, start: new Date(b.start_at).toISOString(), end: new Date(b.end_at).toISOString(),
      location: b.location, description, invite: invited ? b.email : null,
    });
    patch = { calendar_status: "synced", external_event_id: id, calendar_error: null, invited };
  } catch (e) {
    patch = { calendar_status: "error", calendar_error: publicReason(e) };
    await notifyCalendarProblem(b, "wasn't added to your connected calendar");
  }
  const { error } = await admin.from("bookings").update(patch).eq("id", b.id);
  if (error) console.error("booking: couldn't record calendar result", error.message);
  return { ...b, ...patch };
}

export async function cancelBooking(id: string, by: "client" | "business", origin: string): Promise<Booking> {
  const { data: before } = await adminClient().from("bookings").select("status").eq("id", id).maybeSingle();
  const { data, error } = await adminClient().rpc("cancel_booking", { p_booking: id, p_by: by });
  if (error) throw dbError(error.message);
  live.clear();
  const b = data as Booking;
  if (before?.status === "cancelled") return b;
  if (b.emailed) await emailClient(b, "cancelled", origin); // invited clients hear from the calendar instead
  return removeFromCalendar(b);
}

export async function removeFromCalendar(b: Booking): Promise<Booking> {
  if (!b.calendar_integration_id || !b.external_event_id || b.calendar_status === "removed") return b;
  const admin = adminClient();
  let patch: Partial<Booking>;
  try {
    const { data: integ } = await admin.from("integrations").select("id, provider").eq("id", b.calendar_integration_id).eq("business_id", b.business_id).maybeSingle();
    if (!integ) throw new HttpError(409, "That calendar isn't connected any more.");
    await removeBookingEvent(integ.provider, await getAccessTokenFor(integ.id), b.external_event_id, b.invited);
    patch = { calendar_status: "removed", calendar_error: null };
  } catch (e) {
    patch = { calendar_status: "error", calendar_error: publicReason(e) };
    await notifyCalendarProblem(b, "was cancelled but is still on your connected calendar");
  }
  const { error } = await admin.from("bookings").update(patch).eq("id", b.id);
  if (error) console.error("booking: couldn't record calendar result", error.message);
  return { ...b, ...patch };
}

const publicReason = (e: unknown) => (e instanceof HttpError ? e.message : "The calendar couldn't be updated.").slice(0, 300);
async function notifyCalendarProblem(b: Booking, what: string) {
  await adminClient().from("notifications").insert({ business_id: b.business_id, kind: "booking", title: `${b.name}'s booking ${what}`, body: "Open Online Booking to try again.", link: "/booking" });
}

export async function bookingByToken(token: string): Promise<Booking> {
  const missing = new HttpError(404, "We couldn't find that booking.");
  if (!UUID.test(token)) throw missing;
  const { data, error } = await adminClient().from("bookings").select("*").eq("manage_token", token).maybeSingle();
  if (error) throw new Error(`booking: ${error.message}`);
  if (!data) throw missing;
  return data as Booking;
}

/** What the person holding the private link sees. */
export async function publicBooking(b: Booking) {
  const { data } = await adminClient().from("booking_pages").select("slug, enabled, businesses(name, logo_url, website)").eq("business_id", b.business_id).maybeSingle();
  return {
    id: b.id, service_name: b.service_name, name: b.name, start_at: b.start_at, end_at: b.end_at, location: b.location, timezone: b.timezone,
    status: b.status, confirmation: b.invited ? "invitation" : b.emailed ? "email" : null, slug: data?.enabled ? (data.slug as string) : null,
    business: (data?.businesses ?? { name: "the business", logo_url: null, website: null }) as unknown as PublicBusiness,
  };
}
