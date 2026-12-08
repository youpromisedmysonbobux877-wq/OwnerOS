import { startOfDay, startOfWeek, startOfMonth, parseISO, addDays, format, endOfDay } from "date-fns";
import type { BreakRecord, Employee, TimeEntry, BusinessSettings } from "./types";

export function entryEnd(e: TimeEntry, now = new Date()) {
  return e.clock_out ? parseISO(e.clock_out) : now;
}

export function breakMinutes(b: BreakRecord, now = new Date()) {
  const end = b.end_at ? parseISO(b.end_at) : now;
  return Math.max(0, (end.getTime() - parseISO(b.start_at).getTime()) / 60000);
}

export interface EntryCalc {
  grossHours: number;
  breakMinutes: number;
  unpaidBreakMinutes: number;
  payableHours: number;
}

/** Payable time = worked time minus unpaid breaks. Breaks up to the paid-break allowance are paid. */
export function calcEntry(e: TimeEntry, breaks: BreakRecord[], settings: BusinessSettings, now = new Date()): EntryCalc {
  const gross = Math.max(0, (entryEnd(e, now).getTime() - parseISO(e.clock_in).getTime()) / 3600000);
  const mine = breaks.filter((b) => b.time_entry_id === e.id);
  let unpaid = 0;
  let total = 0;
  for (const b of mine) {
    const m = breakMinutes(b, now);
    total += m;
    if (!b.paid) unpaid += Math.max(0, m - settings.paid_break_minutes);
  }
  const deduct = settings.auto_deduct_unpaid_breaks ? unpaid : 0;
  return { grossHours: gross, breakMinutes: total, unpaidBreakMinutes: deduct, payableHours: Math.max(0, gross - deduct / 60) };
}

export function hoursInRange(entries: TimeEntry[], breaks: BreakRecord[], settings: BusinessSettings, from: Date, to: Date, now = new Date()) {
  return entries
    .filter((e) => {
      const s = parseISO(e.clock_in);
      return s >= from && s < to;
    })
    .reduce((sum, e) => sum + calcEntry(e, breaks, settings, now).payableHours, 0);
}

export function periodHours(entries: TimeEntry[], breaks: BreakRecord[], settings: BusinessSettings, now = new Date()) {
  const today = startOfDay(now);
  const week = startOfWeek(now, { weekStartsOn: 1 });
  const month = startOfMonth(now);
  const far = addDays(today, 1);
  return {
    today: hoursInRange(entries, breaks, settings, today, far, now),
    week: hoursInRange(entries, breaks, settings, week, far, now),
    month: hoursInRange(entries, breaks, settings, month, far, now),
  };
}

export function activeEntry(entries: TimeEntry[], employeeId: string) {
  return entries.find((e) => e.employee_id === employeeId && !e.clock_out) ?? null;
}

export function overtimeSplit(weekHours: number, settings: BusinessSettings) {
  const regular = Math.min(weekHours, settings.overtime_weekly_threshold);
  const overtime = Math.max(0, weekHours - settings.overtime_weekly_threshold);
  return { regular, overtime };
}

export interface TimesheetDay {
  date: string;
  entries: { entry: TimeEntry; calc: EntryCalc }[];
  hours: number;
  breakMinutes: number;
}

export function timesheetDays(entries: TimeEntry[], breaks: BreakRecord[], settings: BusinessSettings, from: Date, days: number, now = new Date()): TimesheetDay[] {
  return Array.from({ length: days }, (_, i) => {
    const day = addDays(from, i);
    const list = entries
      .filter((e) => {
        const s = parseISO(e.clock_in);
        return s >= startOfDay(day) && s <= endOfDay(day);
      })
      .sort((a, b) => a.clock_in.localeCompare(b.clock_in))
      .map((entry) => ({ entry, calc: calcEntry(entry, breaks, settings, now) }));
    return {
      date: format(day, "yyyy-MM-dd"),
      entries: list,
      hours: list.reduce((s, x) => s + x.calc.payableHours, 0),
      breakMinutes: list.reduce((s, x) => s + x.calc.breakMinutes, 0),
    };
  });
}

export function laborCost(hours: number, emp: Employee | undefined, overtimeHours = 0, multiplier = 1.5) {
  if (!emp?.hourly_rate) return null;
  return (hours - overtimeHours) * emp.hourly_rate + overtimeHours * emp.hourly_rate * multiplier;
}

export function forgotToClockOut(e: TimeEntry, settings: BusinessSettings, now = new Date()) {
  if (e.clock_out) return false;
  return (now.getTime() - parseISO(e.clock_in).getTime()) / 3600000 > settings.forgot_clock_out_hours;
}
