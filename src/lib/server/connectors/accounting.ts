import "server-only";
import type { InvoiceItem, InvoiceStatus } from "../../types";

/** What an accounting service hands to the sync: already mapped to OwnerOS's shape and to the company's own currency. */
export interface ContactInput { external_id: string; name: string; email: string | null }
export interface InvoiceInput {
  external_id: string; contact_id: string | null; number: string; issue_date: string; due_date: string; status: InvoiceStatus;
  items: InvoiceItem[]; tax_rate: number; total: number; amount_paid: number; notes: string | null;
}
export interface PaymentInput { external_id: string; invoice_external_id: string; amount: number; paid_at: string; method: string | null }
export interface ExpenseInput { external_id: string; date: string; vendor: string | null; category: string; amount: number; description: string | null }
export type MonthlyTotals = Record<string, { revenue: number; expenses: number }>;

export interface AccountingBatch {
  service: "QuickBooks" | "Xero";
  /** True when everything in the window was read, so a stored row that's missing here was deleted at the source. */
  full: boolean;
  windowStart: string;
  currency: string | null;
  contacts: ContactInput[];
  invoices: InvoiceInput[];
  payments: PaymentInput[];
  expenses: ExpenseInput[];
  removed: { invoices: string[]; payments: string[]; paymentPrefixes: string[]; expenses: string[] };
  cash: number | null;
  payable: number;
  /** Profit and Loss by month ("2026-11"), as the accounting service itself reports it. */
  totals: MonthlyTotals;
}
export interface AccountingPull { batch: AccountingBatch; cursor: Record<string, unknown> }

export type AccountMap = Map<string, { name: string; type: string }>;

export const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const num = (v: unknown) => { const n = typeof v === "string" ? Number(v.replace(/,/g, "")) : Number(v ?? 0); return Number.isFinite(n) ? n : 0; };

export const WINDOW_MONTHS = 24;
/** The last 24 months including the current one, oldest first, as "yyyy-MM" (UTC). */
export function windowMonths(now: Date): string[] {
  return Array.from({ length: WINDOW_MONTHS }, (_, i) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (WINDOW_MONTHS - 1 - i), 1)).toISOString().slice(0, 7));
}
export const monthEnd = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

export function invoiceStatus(total: number, paid: number): InvoiceStatus {
  if (total - paid <= 0.005) return "paid";
  return paid > 0.005 ? "partial" : "sent";
}
/** Effective tax percentage, kept inside the column's range. */
export const taxRate = (tax: number, net: number) => (tax > 0 && net > 0 ? Math.min(999.99, cents((tax / net) * 100)) : 0);

/** One expense per document: the total of its expense lines, filed under the largest line's category. */
export function expenseFromLines(lines: { category: string; amount: number }[]) {
  const amount = cents(lines.reduce((s, l) => s + l.amount, 0));
  if (amount <= 0) return null;
  return { amount, category: [...lines].sort((a, b) => b.amount - a.amount)[0].category.slice(0, 120) };
}
