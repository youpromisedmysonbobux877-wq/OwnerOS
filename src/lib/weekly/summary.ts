/** The weekly summary's facts: what changed, who owes money, what to do next.
 *  Every figure is computed from the business's own records. AI may only reword these facts (see lib/server/weekly-ai.ts). */
import { parseISO, addHours, format } from "date-fns";
import type { AiRecommendation, BusinessSettings } from "../types";
import type { InsightInputTables } from "../ai/types";
import type { ShareArea } from "../ai/providers";
import { daysOverdue, invoiceBalance, invoiceState } from "../finance";
import { ALERT_PREF, computeInsights, type Insight } from "../insights";
import { formatMoney } from "../utils";
import { dayIn, weekBefore } from "./schedule";

export interface WeeklyChange { id: string; area: ShareArea; label: string; value: string; note: string }
export interface WeeklyDebtor { id: string; name: string; balance: number; overdue: number; daysLate: number; invoices: number }
export interface WeeklyStep { id: string; area: ShareArea; title: string; detail: string; link: string }
export interface WeeklySummary {
  business: string;
  currency: string;
  start: string;
  end: string;
  hasData: boolean;
  changes: WeeklyChange[];
  owed: { total: number; overdue: number; people: WeeklyDebtor[] };
  steps: WeeklyStep[];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const MAX_STEPS = 6;

export function periodLabel(start: string, end: string) {
  const a = parseISO(start), b = parseISO(end);
  return format(a, "MMM") === format(b, "MMM") ? `${format(a, "MMM d")}–${format(b, "d")}` : `${format(a, "MMM d")} – ${format(b, "MMM d")}`;
}

export function buildWeeklySummary(
  d: InsightInputTables & { recommendations?: Pick<AiRecommendation, "key" | "status">[] },
  opts: { settings: BusinessSettings; currency: string; business: string; timezone: string; now?: Date; /** day the summary is for; defaults to today */ day?: string },
): WeeklySummary {
  const { settings, currency, timezone: tz } = opts;
  const todayKey = dayIn(opts.now ?? new Date(), tz);
  const { start, end } = weekBefore(opts.day ?? todayKey);
  const before = weekBefore(start);
  // Midday of the owner's calendar day, so date-only comparisons don't depend on the server's time zone.
  const today = addHours(parseISO(todayKey), 12);
  const money = (n: number) => formatMoney(n, currency);
  const nameOf = (id: string | null) => { const c = d.clients.find((x) => x.id === id); return c?.company || c?.name || "No client on the invoice"; };

  const within = (v: string | null | undefined, p: { start: string; end: string }) => { if (!v) return false; const k = dayIn(v, tz); return k >= p.start && k <= p.end; };
  const both = <T,>(rows: T[], date: (r: T) => string | null | undefined, amount: (r: T) => number = () => 1) => {
    const sum = (p: { start: string; end: string }) => rows.filter((r) => within(date(r), p)).reduce((s, r) => s + amount(r), 0);
    return { now: sum({ start, end }), prev: sum(before) };
  };

  // What changed ------------------------------------------------------------
  const changes: WeeklyChange[] = [];
  const add = (id: string, area: ShareArea, label: string, v: { now: number; prev: number }, isMoney = false) => {
    if (!v.now && !v.prev) return;
    const show = (n: number) => (n === 0 ? "none" : isMoney ? money(n) : String(n));
    changes.push({ id, area, label, value: v.now ? show(v.now) : "None", note: v.now === v.prev ? "same as the week before" : `${show(v.prev)} the week before` });
  };
  const real = d.invoices.filter((i) => i.status !== "draft" && i.status !== "void");
  add("collected", "finance", "Payments received", both(d.payments, (p) => p.paid_at, (p) => p.amount), true);
  add("invoiced", "finance", "Invoiced", both(real, (i) => i.issue_date, (i) => i.total), true);
  add("spent", "finance", "Expenses", both(d.expenses, (e) => e.date, (e) => e.amount), true);
  add("clients", "clients", "Clients and leads added", both(d.clients, (c) => c.created_at));
  add("deals", "clients", "Deals added", both(d.deals, (x) => x.created_at));
  add("tasks", "tasks", "Tasks completed", both(d.tasks, (t) => t.completed_at));

  // Who owes you ------------------------------------------------------------
  const debtors = new Map<string, WeeklyDebtor>();
  for (const inv of d.invoices) {
    const state = invoiceState(inv, today);
    if (!["open", "partial", "overdue"].includes(state)) continue;
    const key = inv.client_id ?? "none";
    const p = debtors.get(key) ?? { id: key, name: nameOf(inv.client_id), balance: 0, overdue: 0, daysLate: 0, invoices: 0 };
    p.balance += invoiceBalance(inv);
    p.invoices += 1;
    if (state === "overdue") { p.overdue += invoiceBalance(inv); p.daysLate = Math.max(p.daysLate, daysOverdue(inv, today)); }
    debtors.set(key, p);
  }
  const people = [...debtors.values()].sort((a, b) => b.overdue - a.overdue || b.balance - a.balance);
  const owed = { total: people.reduce((s, p) => s + p.balance, 0), overdue: people.reduce((s, p) => s + p.overdue, 0), people };

  // What to do next ---------------------------------------------------------
  const hidden = new Set((d.recommendations ?? []).filter((r) => r.status === "done" || r.status === "dismissed").map((r) => r.key));
  const prefs = settings.notification_prefs ?? {};
  const insights = computeInsights({ ...d, settings, currency }, today).filter((i) => !hidden.has(i.id) && prefs[ALERT_PREF[i.kind] ?? ""] !== false);
  const steps: WeeklyStep[] = [];
  const chased = new Set<string>();
  for (const i of insights) {
    if (steps.length >= MAX_STEPS) break;
    if (i.kind === "invoice_overdue") {
      // One step per client, not one per invoice.
      const key = d.invoices.find((x) => `inv-${x.id}` === i.id)?.client_id ?? "none";
      const p = debtors.get(key);
      if (!p || chased.has(key)) continue;
      chased.add(key);
      steps.push({
        id: `chase-${key}`, area: "finance", link: i.link,
        title: key === "none" ? `Collect ${money(p.overdue)} in overdue invoices` : `Ask ${p.name} for ${money(p.overdue)}`,
        detail: `Oldest invoice is ${plural(p.daysLate, "day")} late.`,
      });
      continue;
    }
    const s = stepFor(i);
    if (s) steps.push({ id: i.id, area: i.category, link: i.link, ...s });
  }

  return {
    business: opts.business, currency, start, end,
    hasData: [d.invoices, d.payments, d.expenses, d.clients, d.deals, d.tasks].some((r) => r.length > 0),
    changes, owed, steps,
  };
}

/** Turns an alert ("Follow-up with Sam is overdue") into something to do ("Follow up with Sam"). */
function stepFor(i: Insight): { title: string; detail: string } | null {
  const subject = (i.action?.taskTitle ?? "").replace(/\s*\(\)$/, "");
  switch (i.kind) {
    case "client_stale": return { title: subject, detail: /in 999 days$/.test(i.title) ? "No contact recorded yet." : `${i.title}.` };
    case "follow_up_due": return { title: subject, detail: i.detail.trim() };
    case "proposal_follow_up": return { title: subject, detail: i.detail };
    case "expense_spike": return { title: `Check why ${i.title.replace(" spending up ", " spending is up ")}`, detail: i.detail };
    case "revenue_decline": return { title: "Look into last month's revenue drop", detail: `${i.title}: ${i.detail}` };
    case "tasks_overdue": return { title: `Clear ${i.title}`, detail: i.detail };
    case "deadline": return { title: `Finish “${i.title.replace(/ is due (today|tomorrow)$/, "")}”`, detail: `Due ${/today$/.test(i.title) ? "today" : "tomorrow"}. ${i.detail}` };
    case "project_behind": return { title: `Check on ${i.title.replace(/ may be behind schedule$/, "")}`, detail: "It may be behind schedule." };
    case "forgot_clock_out": return { title: "Fix an open time entry", detail: `${i.title}.` };
    case "timesheet_approval": return { title: `Approve ${i.title.replace(/ needs? approval$/, "")}`, detail: i.detail };
    case "time_flag": return { title: "Review flagged time entries", detail: `${i.title}.` };
    case "document_expiring": return { title: subject, detail: `${i.title}.` };
    case "goal_at_risk": return { title: i.title.replace(/^Goal at risk: /, "Get back on track: "), detail: i.detail };
    case "email_action": return { title: `Reply to ${i.title.replace(/ needs? a response$/, "")}`, detail: "Marked as needing an answer." };
    default: return null; // meetings: tomorrow's calendar isn't a weekly to-do
  }
}

/** Plain opening lines used when no AI is available, or when its text fails the checks. */
export function rulesIntro(s: WeeklySummary): { headline: string; overview: string } {
  const money = (n: number) => formatMoney(n, s.currency);
  const headline = s.owed.overdue > 0 ? `${money(s.owed.overdue)} is overdue` : s.owed.total > 0 ? `${money(s.owed.total)} is owed to you, none of it late` : "Nobody owes you money right now";
  const get = (id: string) => s.changes.find((c) => c.id === id);
  const parts: string[] = [];
  const collected = get("collected"), invoiced = get("invoiced"), spent = get("spent");
  const none = (c: WeeklyChange) => c.value === "None";
  if (collected) parts.push(none(collected) ? `No payments came in last week (${collected.note}).` : `You received ${collected.value} in payments last week (${collected.note}).`);
  if (invoiced) parts.push(none(invoiced) ? `You sent no invoices (${invoiced.note}).` : `You invoiced ${invoiced.value} (${invoiced.note}).`);
  if (spent && !none(spent)) parts.push(`Expenses came to ${spent.value} (${spent.note}).`);
  if (!s.changes.length) parts.push("No activity was recorded in OwnerOS last week.");
  return { headline, overview: parts.join(" ") };
}


