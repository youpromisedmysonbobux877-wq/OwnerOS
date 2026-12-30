import "server-only";
import { format, parseISO } from "date-fns";
import type { InvoiceItem } from "../types";
import { exactMoney } from "../utils";
import { HttpError } from "./auth";
import { renderEmail } from "./email";

/** How late a missed reminder may still go out. Older ones are skipped, so switching reminders on never emails about old debts. */
const CATCH_UP_DAYS = 3;

/** Which reminder (days after the due date) should go out today, if any. Only ever the most recent one. */
export function dueStep(daysLate: number, steps: number[]): number | null {
  const step = Math.max(0, ...steps.filter((s) => s <= daysLate));
  return step > 0 && daysLate - step <= CATCH_UP_DAYS ? step : null;
}
export const oldestReminderAge = (steps: number[]) => Math.max(...steps) + CATCH_UP_DAYS;

export function cleanSteps(input: unknown): number[] {
  const steps = Array.isArray(input) ? [...new Set(input as number[])].sort((a, b) => a - b) : [];
  if (!steps.length || steps.length > 6 || steps.some((s) => !Number.isInteger(s) || s < 1 || s > 90)) throw new HttpError(400, "Choose one to six reminders, each between 1 and 90 days after the due date.");
  return steps;
}

export interface InvoiceForEmail { number: string; total: number; amount_paid: number; due_date: string; notes: string | null; items: InvoiceItem[] }
interface EmailArgs { invoice: InvoiceForEmail; businessName: string; currency: string; clientName: string | null; payUrl: string | null }

const day = (d: string) => format(parseISO(d), "MMM d, yyyy");
const hello = (name: string | null) => (name ? `Hi ${name},` : "Hello,");
const footer = (a: EmailArgs) => `Sent for ${a.businessName}. Reply to this email to reach them.${a.payUrl ? " Card details are entered on Stripe and are never seen by the sender." : ""}`;
const payButton = (a: EmailArgs) => (a.payUrl ? { label: "Pay now", url: a.payUrl } : undefined);

export function invoiceEmail(a: EmailArgs): { subject: string; html: string; text: string } {
  const { invoice: i } = a;
  const balance = exactMoney(i.total - i.amount_paid, a.currency);
  const lines = i.items.map((it) => `${it.description} × ${it.quantity}: ${exactMoney(it.quantity * it.unit_price, a.currency)}`).join("\n");
  return {
    subject: `Invoice ${i.number} from ${a.businessName}`,
    ...renderEmail({
      businessName: a.businessName, heading: `Invoice ${i.number}: ${balance} due ${day(i.due_date)}`,
      paragraphs: [hello(a.clientName), `Here is your invoice from ${a.businessName}.`, ...(lines ? [lines] : []), `Total: ${exactMoney(i.total, a.currency)}${i.amount_paid > 0 ? `\nAlready paid: ${exactMoney(i.amount_paid, a.currency)}` : ""}\nBalance due: ${balance}`, ...(i.notes ? [i.notes] : [])],
      button: payButton(a), footer: footer(a),
    }),
  };
}

export function reminderEmail(a: EmailArgs & { days: number }): { subject: string; html: string; text: string } {
  const { invoice: i } = a;
  const late = `${a.days} day${a.days === 1 ? "" : "s"}`;
  return {
    subject: `Reminder: invoice ${i.number} from ${a.businessName} is ${late} overdue`,
    ...renderEmail({
      businessName: a.businessName, heading: `Invoice ${i.number} is ${late} overdue`,
      paragraphs: [hello(a.clientName), `This is a reminder that ${exactMoney(i.total - i.amount_paid, a.currency)} on invoice ${i.number} was due on ${day(i.due_date)}.`, "If you've already paid, thank you, and please ignore this message. If something is wrong with the invoice, just reply."],
      button: payButton(a), footer: footer(a),
    }),
  };
}
