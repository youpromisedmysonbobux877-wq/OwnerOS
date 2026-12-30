import "server-only";
import { addDaysTo, dayStart, type Busy } from "../../booking";
import { api, ProviderError } from "./types";

const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const G = "https://graph.microsoft.com/v1.0/me";
const MAX_PAGES = 10;

export interface CalendarBooking { id: string; title: string; start: string; end: string; description?: string; location?: string | null; invite?: string | null }

interface GEvent { status?: string; transparency?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; attendees?: { self?: boolean; responseStatus?: string }[] }
interface MsEvent { isCancelled?: boolean; showAs?: string; isAllDay?: boolean; start?: { dateTime: string }; end?: { dateTime: string }; responseStatus?: { response?: string } }

/** All-day events carry dates without a zone: they block those days in the booking page's time zone. */
const allDay = (start: string, end: string, tz: string): Busy => {
  const s = start.slice(0, 10), e = end.slice(0, 10);
  return { start: dayStart(s, tz), end: dayStart(e > s ? e : addDaysTo(s, 1), tz) };
};
const msTime = (dt: string) => Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(dt) ? dt : `${dt}Z`);

export function googleBusy(e: GEvent, tz: string): Busy | null {
  if (e.status === "cancelled" || e.transparency === "transparent") return null;
  if (e.attendees?.some((a) => a.self && a.responseStatus === "declined")) return null;
  if (e.start?.date && e.end?.date) return allDay(e.start.date, e.end.date, tz);
  return e.start?.dateTime && e.end?.dateTime ? { start: Date.parse(e.start.dateTime), end: Date.parse(e.end.dateTime) } : null;
}
export function microsoftBusy(e: MsEvent, tz: string): Busy | null {
  if (e.isCancelled || e.showAs === "free" || e.showAs === "workingElsewhere" || e.responseStatus?.response === "declined" || !e.start || !e.end) return null;
  return e.isAllDay ? allDay(e.start.dateTime, e.end.dateTime, tz) : { start: msTime(e.start.dateTime), end: msTime(e.end.dateTime) };
}

/** Busy times straight from the connected calendar. Throws rather than returning a partial answer. */
export async function readBusy(provider: string, token: string, from: string, to: string, tz: string): Promise<Busy[]> {
  const out: Busy[] = [];
  const add = (b: Busy | null) => { if (b) out.push(b); };
  if (provider === "google_calendar") {
    const base = `${CAL}?singleEvents=true&maxResults=2500&timeMin=${encodeURIComponent(from)}&timeMax=${encodeURIComponent(to)}&fields=nextPageToken,items(status,transparency,start,end,attendees(self,responseStatus))`;
    let page = "";
    for (let n = 0; n < MAX_PAGES; n++) {
      const r = await api<{ items?: GEvent[]; nextPageToken?: string }>(base + (page && `&pageToken=${encodeURIComponent(page)}`), token, {}, "Google Calendar");
      for (const e of r.items ?? []) add(googleBusy(e, tz));
      if (!r.nextPageToken) return out;
      page = r.nextPageToken;
    }
  } else {
    let url: string | undefined = `${G}/calendarView?startDateTime=${encodeURIComponent(from)}&endDateTime=${encodeURIComponent(to)}&$select=start,end,showAs,isAllDay,isCancelled,responseStatus&$top=500`;
    for (let n = 0; n < MAX_PAGES; n++) {
      const r: { value?: MsEvent[]; "@odata.nextLink"?: string } = await api(url!, token, { headers: { Prefer: 'outlook.timezone="UTC"' } }, "Microsoft Calendar");
      for (const e of r.value ?? []) add(microsoftBusy(e, tz));
      if (!(url = r["@odata.nextLink"])) return out;
    }
  }
  throw new ProviderError(502, "This calendar has too many events to check.", "other");
}

/**
 * Adds a booking to the connected calendar. Safe to repeat: the booking's own id is used as the event id (Google) or
 * transaction id (Microsoft), so a retry never creates a second event. With `invite`, the calendar emails that person.
 */
export async function addBookingEvent(provider: string, token: string, b: CalendarBooking): Promise<string> {
  if (provider === "google_calendar") {
    const id = b.id.replace(/-/g, ""); // hex is valid in Google's base32hex id alphabet
    const body = {
      id, summary: b.title, description: b.description, location: b.location || undefined,
      start: { dateTime: b.start }, end: { dateTime: b.end }, attendees: b.invite ? [{ email: b.invite }] : [],
    };
    try {
      return (await api<{ id: string }>(`${CAL}?sendUpdates=${b.invite ? "all" : "none"}`, token, { method: "POST", body: JSON.stringify(body) }, "Google Calendar")).id;
    } catch (e) {
      if (!(e instanceof ProviderError) || !["other", "outage"].includes(e.kind)) throw e;
      // An earlier attempt may have got through even though its answer was lost.
      const existing = await api<{ id: string; status?: string }>(`${CAL}/${id}`, token, {}, "Google Calendar").catch(() => null);
      if (existing && existing.status !== "cancelled") return existing.id;
      throw e;
    }
  }
  const body = {
    transactionId: b.id, subject: b.title, body: b.description ? { contentType: "text", content: b.description } : undefined,
    start: { dateTime: b.start.replace(/Z$/, ""), timeZone: "UTC" }, end: { dateTime: b.end.replace(/Z$/, ""), timeZone: "UTC" },
    location: b.location ? { displayName: b.location } : undefined,
    attendees: b.invite ? [{ emailAddress: { address: b.invite }, type: "required" }] : [],
  };
  return (await api<{ id: string }>(`${G}/events`, token, { method: "POST", body: JSON.stringify(body) }, "Microsoft Calendar")).id;
}

/** Removes a booking from the connected calendar. Already gone counts as removed. Invited guests get a cancellation. */
export async function removeBookingEvent(provider: string, token: string, eventId: string, invited: boolean): Promise<void> {
  const id = encodeURIComponent(eventId);
  try {
    if (provider === "google_calendar") await api(`${CAL}/${id}?sendUpdates=${invited ? "all" : "none"}`, token, { method: "DELETE" }, "Google Calendar");
    else await api(`${G}/events/${id}`, token, { method: "DELETE" }, "Microsoft Calendar");
  } catch (e) {
    if (e instanceof ProviderError && (e.status === 404 || e.status === 410)) return;
    throw e;
  }
}
