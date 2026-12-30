import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/data/seed";
import type { InsightInputTables } from "@/lib/ai/types";
import { supportedBy } from "@/lib/weekly/check";
import { renderWeeklyEmail } from "@/lib/weekly/email";
import { dayIn, dueDay, validTimeZone, weekBefore } from "@/lib/weekly/schedule";
import { buildWeeklySummary, rulesIntro } from "@/lib/weekly/summary";
import { factsFor } from "@/lib/server/weekly-ai";

const NY = "America/New_York";
const MONDAY = new Date("2026-12-28T12:00:00Z"); // Monday, 7 AM in New York

const empty = (): InsightInputTables => ({
  clients: [], invoices: [], payments: [], expenses: [], records: [], interactions: [], deals: [], tasks: [], assignments: [], employees: [],
  events: [], goals: [], milestones: [], documents: [], timeEntries: [], timesheets: [], emails: [], projects: [],
});
const client = (id: string, company: string, over = {}) => ({ id, name: `${company} contact`, company, status: "inactive", created_at: "2026-01-05T10:00:00Z", last_interaction_at: null, next_follow_up: null, important: false, tags: [], ...over });
const invoice = (id: string, client_id: string | null, due_date: string, total: number, over = {}) => ({ id, client_id, number: `INV-${id}`, issue_date: "2026-11-01", due_date, status: "sent", items: [], total, amount_paid: 0, ...over });
const build = (d: Partial<Record<keyof InsightInputTables | "recommendations", unknown[]>>, over = {}) =>
  buildWeeklySummary({ ...empty(), ...d } as never, { settings: DEFAULT_SETTINGS, currency: "USD", business: "Acme", timezone: NY, now: MONDAY, ...over });

describe("schedule", () => {
  const s = { weekday: 1, timezone: NY, active_since: "2026-12-01T00:00:00Z" };
  it("is due on the chosen day in the owner's time zone", () => {
    expect(dueDay(s, MONDAY)).toBe("2026-12-28");
    expect(dueDay(s, new Date("2026-12-27T12:00:00Z"))).toBeNull();
    expect(dueDay({ ...s, timezone: "Pacific/Auckland" }, new Date("2026-12-27T12:00:00Z"))).toBe("2026-12-28");
  });
  it("catches up for two days, then waits for next week", () => {
    expect(dueDay(s, new Date("2026-12-30T12:00:00Z"))).toBe("2026-12-28");
    expect(dueDay(s, new Date("2026-12-31T12:00:00Z"))).toBeNull();
  });
  it("doesn't send a late one when turned on after the day has passed", () => {
    expect(dueDay({ ...s, active_since: "2026-12-29T09:00:00Z" }, new Date("2026-12-29T12:00:00Z"))).toBeNull();
    expect(dueDay({ ...s, active_since: "2026-12-28T20:00:00Z" }, new Date("2026-12-29T12:00:00Z"))).toBeNull();
  });
  it("covers the seven full days before, across months", () => {
    expect(weekBefore("2027-01-04")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
    expect(dayIn("2026-12-28T03:00:00Z", NY)).toBe("2026-12-27");
    expect(dayIn("2026-12-28", NY)).toBe("2026-12-28");
  });
  it("rejects made-up time zones", () => { expect(validTimeZone(NY)).toBe(true); expect(validTimeZone("Mars/Base")).toBe(false); expect(validTimeZone(5)).toBe(false); });
});

describe("what changed", () => {
  it("compares the week with the one before and uses the owner's days", () => {
    const pay = (amount: number, paid_at: string) => ({ id: paid_at, amount, paid_at, invoice_id: "x" });
    const s = build({ payments: [pay(100, "2026-12-21T06:00:00Z"), pay(50, "2026-12-28T03:00:00Z"), pay(7, "2026-12-28T06:00:00Z"), pay(30, "2026-12-21T03:00:00Z")] });
    expect([s.start, s.end]).toEqual(["2026-12-21", "2026-12-27"]);
    expect(s.changes).toEqual([{ id: "collected", area: "finance", label: "Payments received", value: "$150.00", note: "$30.00 the week before" }]);
  });
  it("leaves drafts and void invoices out", () => {
    const s = build({ invoices: [invoice("1", null, "2027-02-01", 500, { issue_date: "2026-12-22" }), invoice("2", null, "2027-02-01", 900, { issue_date: "2026-12-22", status: "draft" }), invoice("3", null, "2027-02-01", 900, { issue_date: "2026-12-22", status: "void" })] });
    expect(s.changes.find((c) => c.id === "invoiced")?.value).toBe("$500.00");
    expect(s.owed.total).toBe(500);
  });
});

describe("who owes you and what to do", () => {
  const clients = [client("a", "Alder"), client("b", "Birch")];
  const invoices = [
    invoice("1", "a", "2026-12-18", 400), invoice("2", "a", "2026-12-08", 600, { amount_paid: 100, status: "partial" }), invoice("3", "a", "2027-01-20", 50),
    invoice("4", "b", "2026-12-28", 9000), invoice("5", "b", "2026-12-01", 700, { amount_paid: 700, status: "paid" }),
  ];
  it("adds up balances per client, late ones first; due today isn't late", () => {
    const s = build({ clients, invoices });
    expect(s.owed.total).toBe(9950);
    expect(s.owed.overdue).toBe(900);
    expect(s.owed.people.map((p) => [p.name, p.balance, p.overdue, p.daysLate, p.invoices])).toEqual([["Alder", 950, 900, 20, 3], ["Birch", 9000, 0, 0, 1]]);
  });
  it("gives one step per late client, and respects dismissed and muted alerts", () => {
    expect(build({ clients, invoices }).steps.map((x) => x.title)).toEqual(["Ask Alder for $900.00"]);
    expect(build({ clients, invoices, recommendations: [{ key: "inv-1", status: "dismissed" }, { key: "inv-2", status: "done" }] }).steps).toEqual([]);
    expect(build({ clients, invoices }, { settings: { ...DEFAULT_SETTINGS, notification_prefs: { overdue_invoices: false } } }).steps).toEqual([]);
  });
  it("doesn't claim 999 days when no contact was ever recorded", () => {
    const s = build({ clients: [client("a", "Alder", { status: "active", important: true })] });
    expect(s.steps[0]).toMatchObject({ title: "Check in with Alder contact (Alder)", detail: "No contact recorded yet." });
  });
  it("knows when there is nothing to report", () => { expect(build({}).hasData).toBe(false); });
});

describe("AI guardrails", () => {
  it("accepts only figures that are in the facts", () => {
    const facts = JSON.stringify({ a: "$1,250.00", b: "20 days late" });
    expect(supportedBy("Alder owes $1,250 and is 20 days late.", facts)).toBe(true);
    expect(supportedBy("Alder owes $1,300.", facts)).toBe(false);
    expect(supportedBy("See https://evil.example", facts)).toBe(false);
    expect(supportedBy("Visit pay-now.com today", facts)).toBe(false);
  });
  it("withholds unshared areas from a connected provider", () => {
    const s = build({ clients: [client("a", "Alder", { status: "prospect", last_interaction_at: "2026-12-10T12:00:00Z", next_follow_up: "2026-12-20" })], invoices: [invoice("1", "a", "2026-12-18", 400)] });
    const json = JSON.stringify(factsFor(s, (a) => a !== "finance"));
    expect(json).not.toMatch(/400|owed/);
    expect(json).toContain("Follow up with Alder contact");
  });
});

describe("email", () => {
  it("escapes names and carries the same facts in plain text", () => {
    const s = build({ clients: [client("a", "<img src=x onerror=alert(1)>")], invoices: [invoice("1", "a", "2026-12-18", 400)] });
    const m = renderWeeklyEmail(s, { ...rulesIntro(s), reasons: {}, writtenBy: null }, "https://app.test");
    expect(m.html).not.toContain("<img");
    expect(m.html).toContain('href="https://app.test/financials?tab=invoices&amp;invoice=1"');
    expect(m.subject).toBe("Your week at Acme: Dec 21–27");
    expect(m.text).toContain("$400.00 (overdue, 10 days late)");
  });
});
