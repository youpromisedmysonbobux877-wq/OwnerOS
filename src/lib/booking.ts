/** Online booking rules shared by the server, the owner page and the demo. Pure functions, no I/O. */
import type { BookingHours, BookingPage, BookingService } from "./types";

const MIN = 60_000;
const DAY = 86_400_000;

export interface Busy { start: number; end: number }
export type SlotRules = Pick<BookingPage, "timezone" | "hours" | "blocked_dates" | "slot_step_minutes" | "buffer_minutes" | "min_notice_minutes" | "max_days_ahead">;

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DEFAULT_HOURS: BookingHours = Object.fromEntries(["1", "2", "3", "4", "5"].map((d) => [d, [{ start: "09:00", end: "17:00" }]]));

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(tz: string) {
  let f = formatters.get(tz);
  if (!f) formatters.set(tz, (f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  return f;
}

/** What a clock in `tz` reads at this instant, expressed as if it were UTC. */
function localAsUtc(ms: number, tz: string): number {
  const p = Object.fromEntries(wallClock(tz).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** Local date (yyyy-MM-dd) in a time zone. */
export const dateIn = (ms: number, tz: string) => new Date(localAsUtc(ms, tz)).toISOString().slice(0, 10);

/** The instant of a local date + minutes after midnight, or null when clocks skip that time (spring forward). */
export function zonedToUtc(date: string, minutes: number, tz: string): number | null {
  const want = Date.parse(`${date}T00:00:00Z`) + minutes * MIN;
  let guess = want - (localAsUtc(want, tz) - want);
  guess = want - (localAsUtc(guess, tz) - guess);
  return localAsUtc(guess, tz) === want ? guess : null;
}

/** Start of a local day. A few zones skip midnight itself, so step forward to the first time that exists. */
export function dayStart(date: string, tz: string): number {
  for (let m = 0; m <= 180; m += 30) { const t = zonedToUtc(date, m, tz); if (t != null) return t; }
  return Date.parse(`${date}T00:00:00Z`);
}

export const addDaysTo = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);

export const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

export function isTimezone(tz: string) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/**
 * Free start times (epoch ms) between two instants. A time is offered only if the whole appointment fits inside one
 * opening period, is far enough ahead, and keeps the buffer clear of everything already on the calendar.
 */
export function computeSlots(rules: SlotRules, durationMinutes: number, busy: Busy[], from: number, to: number, now = Date.now()): number[] {
  const tz = rules.timezone;
  const earliest = Math.max(from, now + rules.min_notice_minutes * MIN);
  const lastDay = addDaysTo(dateIn(now, tz), rules.max_days_ahead);
  const buffer = rules.buffer_minutes * MIN;
  const blocked = new Set(rules.blocked_dates);
  const out = new Set<number>();
  if (to <= from) return [];
  for (let date = dateIn(from, tz); date <= lastDay && dayStart(date, tz) < to; date = addDaysTo(date, 1)) {
    if (blocked.has(date)) continue;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    for (const period of rules.hours[String(weekday)] ?? []) {
      const close = zonedToUtc(date, toMinutes(period.end), tz);
      for (let m = toMinutes(period.start); m + durationMinutes <= toMinutes(period.end); m += rules.slot_step_minutes) {
        const start = zonedToUtc(date, m, tz);
        if (start == null || start < earliest || start >= to) continue;
        const end = start + durationMinutes * MIN;
        if (close != null && end > close) continue;
        if (busy.some((b) => start < b.end + buffer && end + buffer > b.start)) continue;
        out.add(start);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** Problems with a day's opening hours, in words for the owner. Null when fine. */
export function hoursProblem(hours: BookingHours): string | null {
  for (const [day, periods] of Object.entries(hours)) {
    const sorted = [...periods].sort((a, b) => a.start.localeCompare(b.start));
    for (const [i, p] of sorted.entries()) {
      if (!/^\d\d:\d\d$/.test(p.start) || !/^\d\d:\d\d$/.test(p.end)) return `${WEEKDAYS[Number(day)]} has a missing time.`;
      if (p.end <= p.start) return `${WEEKDAYS[Number(day)]} must close after it opens.`;
      if (i && p.start < sorted[i - 1].end) return `${WEEKDAYS[Number(day)]} has overlapping hours.`;
    }
  }
  return null;
}

export const RESERVED_SLUGS = ["manage", "demo"];
export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "");
export function slugProblem(s: string): string | null {
  if (!/^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$/.test(s)) return "Use 3 to 60 lowercase letters, numbers and dashes.";
  return RESERVED_SLUGS.includes(s) ? "That address is reserved. Try another one." : null;
}

/** What still has to be done before a page can take bookings. */
export function setupGaps(page: Pick<BookingPage, "hours">, services: Pick<BookingService, "active">[]): string[] {
  const gaps: string[] = [];
  if (!services.some((s) => s.active)) gaps.push("Add at least one service");
  if (!Object.values(page.hours).some((p) => p.length)) gaps.push("Set your opening hours");
  return gaps;
}

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsDate = (iso: string) => new Date(iso).toISOString().replace(/[-:]|\.\d{3}/g, "");
/** Lines over 75 bytes must be folded (RFC 5545). Splits on characters, never inside one. */
function fold(line: string) {
  const enc = new TextEncoder();
  let out = "", size = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (size + n > 73) { out += "\r\n "; size = 1; }
    out += ch; size += n;
  }
  return out;
}

/** An .ics file so the client can add the booking to any calendar. */
export function bookingIcs(b: { id: string; title: string; start_at: string; end_at: string; location?: string | null; description?: string }, now = new Date()) {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OwnerOS//Booking//EN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${b.id}@owneros`, `DTSTAMP:${icsDate(now.toISOString())}`, `DTSTART:${icsDate(b.start_at)}`, `DTEND:${icsDate(b.end_at)}`,
    `SUMMARY:${icsText(b.title)}`, ...(b.location ? [`LOCATION:${icsText(b.location)}`] : []), ...(b.description ? [`DESCRIPTION:${icsText(b.description)}`] : []),
    "END:VEVENT", "END:VCALENDAR", "",
  ].map(fold).join("\r\n");
}
