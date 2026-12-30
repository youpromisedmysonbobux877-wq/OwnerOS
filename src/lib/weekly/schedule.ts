/** Dates for the weekly summary, always in the owner's own time zone. */
import { addDays, format, parseISO } from "date-fns";

export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

/** Hour (UTC) of the daily check in vercel.json. At noon UTC it is the same calendar day almost everywhere. */
export const CHECK_HOUR_UTC = 12;
/** A summary that failed on its day is retried on the next two daily checks. */
const CATCH_UP_DAYS = 2;

export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Calendar day (yyyy-MM-dd) of an instant in a time zone. Date-only values are already a day and pass through. */
export function dayIn(value: string | Date, tz: string): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(typeof value === "string" ? new Date(value) : value);
}

export const shiftDay = (day: string, n: number) => format(addDays(parseISO(day), n), "yyyy-MM-dd");

/** The seven full days before `day`. */
export const weekBefore = (day: string) => ({ start: shiftDay(day, -7), end: shiftDay(day, -1) });

/** The day a summary is due for, or null when nothing is due now. */
export function dueDay(s: { weekday: number; timezone: string; active_since: string }, now = new Date()): string | null {
  const today = dayIn(now, s.timezone);
  for (let back = 0; back <= CATCH_UP_DAYS; back++) {
    const day = shiftDay(today, -back);
    if (parseISO(day).getDay() !== s.weekday) continue;
    // Turning it on after this week's day has passed starts next week, not with a late one.
    return back === 0 || dayIn(s.active_since, s.timezone) < day ? day : null;
  }
  return null;
}
