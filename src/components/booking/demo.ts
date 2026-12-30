import type { DataStore } from "@/lib/data/store";
import type { Booking, Business } from "@/lib/types";
import { computeSlots } from "@/lib/booking";
import { uid } from "@/lib/utils";
import { BookingError, type BookingSource } from "./api";

/** The booking page over the demo workspace: same availability rules, saved only in this browser. */
export function demoSource(store: DataStore, business: Business, ownerEmployeeId: string | null): BookingSource {
  const load = async () => {
    await Promise.all((["booking_pages", "booking_services", "bookings", "events", "clients"] as const).map((t) => store.load(t)));
    const page = store.get("booking_pages")[0];
    if (!page?.enabled) throw new BookingError("This booking page is switched off.", 404);
    const services = store.get("booking_services").filter((s) => s.active).sort((a, b) => a.position - b.position);
    return { page, services };
  };
  const free = async (serviceId: string, from: number, to: number) => {
    const { page, services } = await load();
    const service = services.find((s) => s.id === serviceId);
    if (!service) throw new BookingError("That service isn't available any more.", 404);
    const mine = store.get("events").filter((e) => !e.attendee_ids.length || (ownerEmployeeId && e.attendee_ids.includes(ownerEmployeeId)));
    const busy = [...mine, ...store.get("bookings").filter((b) => b.status === "confirmed")].map((e) => ({ start: Date.parse(e.start_at), end: Date.parse(e.end_at) }));
    return { page, service, slots: computeSlots(page, service.duration_minutes, busy, from, to) };
  };
  return {
    async page() {
      const { page, services } = await load();
      return { title: page.title || `Book with ${business.name}`, intro: page.intro, timezone: page.timezone, max_days_ahead: page.max_days_ahead, business: { name: business.name, logo_url: business.logo_url, website: business.website }, services };
    },
    slots: async (serviceId, from, to) => (await free(serviceId, Date.parse(from), Date.parse(to))).slots.map((t) => new Date(t).toISOString()),
    async book(input) {
      const start = Date.parse(input.start);
      const { service, slots } = await free(input.serviceId, start, start + 1);
      if (!slots.includes(start)) throw new BookingError("That time was just taken. Pick another one.", 409);
      const start_at = new Date(start).toISOString(), end_at = new Date(start + service.duration_minutes * 60_000).toISOString();
      const email = input.email.toLowerCase();
      const client = store.get("clients").find((c) => c.email?.toLowerCase() === email)
        ?? await store.insert("clients", { name: input.name, company: null, email, phone: input.phone || null, website: null, category: null, status: "lead", tags: ["Booked online"], notes: null, preferences: null, last_interaction_at: new Date().toISOString(), next_follow_up: null, important: false });
      const event = await store.insert("events", { title: `${service.name} with ${input.name}`, start_at, end_at, client_id: client.id, location: service.location, notes: input.notes || null, attendee_ids: ownerEmployeeId ? [ownerEmployeeId] : [], source: "demo" });
      const row: Omit<Booking, "id" | "business_id" | "created_at"> = {
        service_id: service.id, service_name: service.name, client_id: client.id, event_id: event.id, name: input.name, email, phone: input.phone || null, notes: input.notes || null,
        start_at, end_at, location: service.location, timezone: input.timezone, status: "confirmed", cancelled_at: null, cancelled_by: null, manage_token: uid(),
        calendar_integration_id: null, external_event_id: null, calendar_status: "none", calendar_error: null, invited: false, emailed: false,
      };
      const b = await store.insert("bookings", row);
      await store.insert("notifications", { user_id: null, employee_id: null, kind: "booking", title: `New booking: ${input.name}`, body: service.name, link: "/booking", read: false });
      return { manageUrl: null, booking: { id: b.id, service_name: b.service_name, name: b.name, start_at, end_at, location: b.location, timezone: b.timezone, status: b.status, confirmation: null, slug: "demo", business: { name: business.name, logo_url: business.logo_url, website: business.website } } };
    },
  };
}
