import { describe, expect, it } from "vitest";
import { cleanSteps, dueStep, invoiceEmail, reminderEmail } from "@/lib/server/invoice-emails";

describe("dueStep", () => {
  const steps = [1, 7, 14];
  it("picks the step for that day", () => {
    expect(dueStep(1, steps)).toBe(1);
    expect(dueStep(7, steps)).toBe(7);
  });
  it("catches up after a missed run, but only for a few days", () => {
    expect(dueStep(4, steps)).toBe(1);
    expect(dueStep(5, steps)).toBeNull();
  });
  it("sends nothing before the first step, or for long-overdue invoices when reminders are first switched on", () => {
    expect(dueStep(0, steps)).toBeNull();
    expect(dueStep(200, steps)).toBeNull();
  });
  it("sends only the latest step when two are close together", () => {
    expect(dueStep(3, [1, 3])).toBe(3);
  });
});

describe("cleanSteps", () => {
  it("sorts and removes repeats", () => expect(cleanSteps([14, 1, 7, 7])).toEqual([1, 7, 14]));
  it("refuses empty, zero, fractional and out-of-range schedules", () => {
    for (const bad of [[], [0], [1.5], [91], [1, 2, 3, 4, 5, 6, 7], "x"]) expect(() => cleanSteps(bad)).toThrow();
  });
});

const invoice = { number: "INV-7", total: 1200, amount_paid: 200, due_date: "2026-12-20", notes: null, items: [{ description: "Design", quantity: 2, unit_price: 600 }] };

describe("emails", () => {
  it("asks for the balance, not the original total, and links to the pay page", () => {
    const m = reminderEmail({ invoice, businessName: "Acme", currency: "USD", clientName: "Dana", days: 7, payUrl: "https://a.test/pay/t" });
    expect(m.subject).toBe("Reminder: invoice INV-7 from Acme is 7 days overdue");
    expect(m.text).toContain("$1,000.00");
    expect(m.text).toContain("Pay now: https://a.test/pay/t");
  });
  it("leaves out the pay button when online payment isn't available", () => {
    const m = invoiceEmail({ invoice, businessName: "Acme", currency: "USD", clientName: null, payUrl: null });
    expect(m.text).not.toContain("Pay now");
    expect(m.text).toContain("Design");
    expect(m.text).toContain("Dec 20, 2026");
  });
});
