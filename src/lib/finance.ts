import { format, startOfMonth, subMonths, parseISO, isBefore, startOfDay, differenceInCalendarDays, startOfQuarter, subQuarters, addMonths } from "date-fns";
import type { Expense, FinancialRecord, Invoice, Payment, Client, Product } from "./types";

export const monthKey = (date: string | Date) => format(typeof date === "string" ? parseISO(date) : date, "yyyy-MM");
export const monthLabel = (key: string) => format(parseISO(key + "-01"), "MMM yy");

export function invoiceBalance(inv: Invoice) {
  return Math.max(0, inv.total - (inv.amount_paid ?? 0));
}

export type InvoiceState = "draft" | "paid" | "overdue" | "open" | "partial" | "void";
export function invoiceState(inv: Invoice, today = new Date()): InvoiceState {
  if (inv.status === "void") return "void";
  if (inv.status === "draft") return "draft";
  if (invoiceBalance(inv) <= 0.005) return "paid";
  if (isBefore(parseISO(inv.due_date), startOfDay(today))) return "overdue";
  return inv.status === "partial" ? "partial" : "open";
}

export function daysOverdue(inv: Invoice, today = new Date()) {
  return Math.max(0, differenceInCalendarDays(today, parseISO(inv.due_date)));
}

/** Revenue is recognized on invoice issue date (accrual view) for non-draft, non-void invoices,
 *  plus any imported/connected revenue records. */
export function revenueByMonth(invoices: Invoice[], records: FinancialRecord[] = []) {
  const m = new Map<string, number>();
  for (const i of invoices) {
    if (i.status === "draft" || i.status === "void") continue;
    const k = monthKey(i.issue_date);
    m.set(k, (m.get(k) ?? 0) + i.total);
  }
  for (const r of records) if (r.kind === "revenue") m.set(monthKey(r.period), (m.get(monthKey(r.period)) ?? 0) + r.amount);
  return m;
}

export function expensesByMonth(expenses: Expense[], records: FinancialRecord[] = []) {
  const m = new Map<string, number>();
  for (const e of expenses) m.set(monthKey(e.date), (m.get(monthKey(e.date)) ?? 0) + e.amount);
  for (const r of records) if (r.kind === "expense") m.set(monthKey(r.period), (m.get(monthKey(r.period)) ?? 0) + r.amount);
  return m;
}

export function cashCollectedByMonth(payments: Payment[]) {
  const m = new Map<string, number>();
  for (const p of payments) m.set(monthKey(p.paid_at), (m.get(monthKey(p.paid_at)) ?? 0) + p.amount);
  return m;
}

export function lastMonths(n: number, today = new Date()) {
  return Array.from({ length: n }, (_, i) => monthKey(subMonths(startOfMonth(today), n - 1 - i)));
}

export interface MonthRow {
  key: string;
  label: string;
  revenue: number;
  expenses: number;
  profit: number;
  collected: number;
  cashOut: number;
  net: number;
}

export function monthlySeries(invoices: Invoice[], expenses: Expense[], payments: Payment[], records: FinancialRecord[], n = 12): MonthRow[] {
  const rev = revenueByMonth(invoices, records);
  const exp = expensesByMonth(expenses, records);
  const col = cashCollectedByMonth(payments);
  return lastMonths(n).map((key) => {
    const revenue = rev.get(key) ?? 0;
    const e = exp.get(key) ?? 0;
    const c = col.get(key) ?? 0;
    return { key, label: monthLabel(key), revenue, expenses: e, profit: revenue - e, collected: c, cashOut: e, net: c - e };
  });
}

export function pctChange(cur: number, prev: number) {
  if (!prev) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

/**
 * The current cash or payables figure. Connected accounts are added together, each at its latest value; banks win over the
 * books, which show the same money. Figures entered by hand are used when nothing connected is as recent.
 */
export function latestBalance(records: FinancialRecord[], kind: "cash_balance" | "accounts_payable"): { amount: number; from: "bank" | "books" | "recorded" } | null {
  const rows = records.filter((r) => r.kind === kind).sort((a, b) => b.period.localeCompare(a.period));
  const hand = rows.find((r) => !r.integration_id);
  let synced = rows.filter((r) => r.integration_id);
  const banks = synced.filter((r) => r.external_id?.startsWith("cash:bank"));
  if (banks.length) synced = banks;
  if (!synced.length || (hand && hand.period > synced[0].period)) return hand ? { amount: hand.amount, from: "recorded" } : null;
  const latest = new Map<string, number>();
  for (const r of synced) if (!latest.has(r.integration_id!)) latest.set(r.integration_id!, r.amount);
  return { amount: [...latest.values()].reduce((s, n) => s + n, 0), from: banks.length ? "bank" : "books" };
}

export interface FinanceSummary {
  hasData: boolean;
  totalRevenue12: number;
  totalExpenses12: number;
  netIncome12: number;
  margin12: number | null;
  mtdRevenue: number;
  mtdExpenses: number;
  lastMonthRevenue: number;
  lastMonthExpenses: number;
  prevMonthRevenue: number;
  monthRevenueChange: number | null;
  monthExpenseChange: number | null;
  monthProfit: number;
  monthMargin: number | null;
  qtdRevenue: number;
  lastQuarterRevenue: number;
  quarterChange: number | null;
  qtdProfit: number;
  lastQuarterProfit: number;
  quarterProfitChange: number | null;
  receivable: number;
  overdueAmount: number;
  overdueCount: number;
  openCount: number;
  payable: number | null;
  cashBalance: number | null;
  cashBalanceSource: string | null;
  cashBalanceFrom: "bank" | "books" | "recorded" | null;
  mrr: number;
  yesterdayRevenue: number;
  series: MonthRow[];
}

export function financeSummary(
  invoices: Invoice[],
  expenses: Expense[],
  payments: Payment[],
  records: FinancialRecord[],
  today = new Date(),
): FinanceSummary {
  const series = monthlySeries(invoices, expenses, payments, records, 12);
  const cur = series[series.length - 1];
  const last = series[series.length - 2];
  const prev = series[series.length - 3];
  const qStart = startOfQuarter(today);
  const lqStart = subQuarters(qStart, 1);
  const inRange = (k: string, a: Date, b: Date) => {
    const d = parseISO(k + "-01");
    return d >= a && d < b;
  };
  const sumRange = (a: Date, b: Date, f: (r: MonthRow) => number) => series.filter((r) => inRange(r.key, a, b)).reduce((s, r) => s + f(r), 0);
  const qtdRevenue = sumRange(qStart, addMonths(qStart, 3), (r) => r.revenue);
  const lastQuarterRevenue = sumRange(lqStart, qStart, (r) => r.revenue);
  const qtdProfit = sumRange(qStart, addMonths(qStart, 3), (r) => r.profit);
  const lastQuarterProfit = sumRange(lqStart, qStart, (r) => r.profit);

  const open = invoices.filter((i) => ["open", "overdue", "partial"].includes(invoiceState(i, today)));
  const overdue = open.filter((i) => invoiceState(i, today) === "overdue");
  const cash = latestBalance(records, "cash_balance");
  const ap = latestBalance(records, "accounts_payable");
  const tot12r = series.reduce((s, r) => s + r.revenue, 0);
  const tot12e = series.reduce((s, r) => s + r.expenses, 0);
  // MRR: recurring invoice lines issued last full month for subscription-like lines
  const mrr = invoices
    .filter((i) => monthKey(i.issue_date) === last?.key && i.status !== "void" && i.status !== "draft")
    .flatMap((i) => i.items)
    .filter((it) => /retainer|subscription|monthly/i.test(it.description))
    .reduce((s, it) => s + it.quantity * it.unit_price, 0);
  const yKey = format(new Date(today.getTime() - 86400000), "yyyy-MM-dd");
  const yesterdayRevenue = payments.filter((p) => p.paid_at.slice(0, 10) === yKey).reduce((s, p) => s + p.amount, 0);

  return {
    hasData: invoices.length + expenses.length + records.length > 0,
    totalRevenue12: tot12r,
    totalExpenses12: tot12e,
    netIncome12: tot12r - tot12e,
    margin12: tot12r ? ((tot12r - tot12e) / tot12r) * 100 : null,
    mtdRevenue: cur?.revenue ?? 0,
    mtdExpenses: cur?.expenses ?? 0,
    lastMonthRevenue: last?.revenue ?? 0,
    lastMonthExpenses: last?.expenses ?? 0,
    prevMonthRevenue: prev?.revenue ?? 0,
    monthRevenueChange: pctChange(last?.revenue ?? 0, prev?.revenue ?? 0),
    monthExpenseChange: pctChange(last?.expenses ?? 0, prev?.expenses ?? 0),
    monthProfit: (last?.revenue ?? 0) - (last?.expenses ?? 0),
    monthMargin: last?.revenue ? ((last.revenue - last.expenses) / last.revenue) * 100 : null,
    qtdRevenue,
    lastQuarterRevenue,
    quarterChange: pctChange(qtdRevenue, lastQuarterRevenue),
    qtdProfit,
    lastQuarterProfit,
    quarterProfitChange: pctChange(qtdProfit, lastQuarterProfit),
    receivable: open.reduce((s, i) => s + invoiceBalance(i), 0),
    overdueAmount: overdue.reduce((s, i) => s + invoiceBalance(i), 0),
    overdueCount: overdue.length,
    openCount: open.length,
    payable: ap ? ap.amount : null,
    cashBalance: cash ? cash.amount : null,
    cashBalanceSource: cash ? (cash.from === "recorded" ? "manual" : "connected") : null,
    cashBalanceFrom: cash?.from ?? null,
    mrr,
    yesterdayRevenue,
    series,
  };
}

export function revenueByClient(invoices: Invoice[], clients: Client[], months = 12) {
  const since = monthKey(subMonths(new Date(), months - 1));
  const m = new Map<string, number>();
  for (const i of invoices) {
    if (i.status === "void" || i.status === "draft" || monthKey(i.issue_date) < since) continue;
    const k = i.client_id ?? "none";
    m.set(k, (m.get(k) ?? 0) + i.total);
  }
  return [...m.entries()]
    .map(([id, value]) => ({ id, name: clients.find((c) => c.id === id)?.company ?? clients.find((c) => c.id === id)?.name ?? "No client", value }))
    .sort((a, b) => b.value - a.value);
}

export function revenueByProduct(invoices: Invoice[], products: Product[], months = 12) {
  const since = monthKey(subMonths(new Date(), months - 1));
  const m = new Map<string, number>();
  for (const i of invoices) {
    if (i.status === "void" || i.status === "draft" || monthKey(i.issue_date) < since) continue;
    for (const it of i.items) {
      const k = it.product_id ?? "other";
      m.set(k, (m.get(k) ?? 0) + it.quantity * it.unit_price);
    }
  }
  return [...m.entries()]
    .map(([id, value]) => ({ id, name: products.find((p) => p.id === id)?.name ?? "Other", value }))
    .sort((a, b) => b.value - a.value);
}

export function expenseCategories(expenses: Expense[], months = 12) {
  const since = monthKey(subMonths(new Date(), months - 1));
  const m = new Map<string, number>();
  for (const e of expenses) {
    if (monthKey(e.date) < since) continue;
    m.set(e.category, (m.get(e.category) ?? 0) + e.amount);
  }
  return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}

/** Flags categories whose last full month exceeds their trailing 3-month average by threshold %. */
export function expenseAnomalies(expenses: Expense[], thresholdPct = 20, today = new Date()) {
  const keys = lastMonths(5, today); // [m-4..m0]
  const lastFull = keys[3];
  const trailing = keys.slice(0, 3);
  const byCat = new Map<string, Map<string, number>>();
  for (const e of expenses) {
    const k = monthKey(e.date);
    if (!keys.includes(k)) continue;
    const c = byCat.get(e.category) ?? new Map();
    c.set(k, (c.get(k) ?? 0) + e.amount);
    byCat.set(e.category, c);
  }
  const out: { category: string; month: string; amount: number; average: number; changePct: number }[] = [];
  for (const [cat, m] of byCat) {
    const avg = trailing.reduce((s, k) => s + (m.get(k) ?? 0), 0) / 3;
    const amt = m.get(lastFull) ?? 0;
    if (avg > 500 && amt - avg > 750 && amt > avg * (1 + thresholdPct / 100)) out.push({ category: cat, month: lastFull, amount: amt, average: avg, changePct: ((amt - avg) / avg) * 100 });
  }
  return out.sort((a, b) => b.amount - b.average - (a.amount - a.average));
}

export interface ForecastAssumptions {
  revenueGrowthPct: number; // monthly
  expenseGrowthPct: number; // monthly
  months: number;
  collectionRatePct: number;
}

/** Simple, transparent projection: last-3-month averages compounded by assumed monthly growth.
 *  Scenarios shift the growth assumption up/down. This is an estimate, never a guarantee. */
export function forecast(series: MonthRow[], a: ForecastAssumptions, startingCash: number | null) {
  const full = series.slice(0, -1); // exclude partial current month
  const recent = full.slice(-3);
  const baseRev = recent.reduce((s, r) => s + r.revenue, 0) / Math.max(1, recent.length);
  const baseExp = recent.reduce((s, r) => s + r.expenses, 0) / Math.max(1, recent.length);
  const scen = {
    conservative: a.revenueGrowthPct - 2,
    expected: a.revenueGrowthPct,
    best: a.revenueGrowthPct + 2,
  };
  const start = startOfMonth(new Date());
  const rows = Array.from({ length: a.months }, (_, i) => {
    const key = monthKey(addMonths(start, i)); // current (partial) month onward
    const exp = baseExp * Math.pow(1 + a.expenseGrowthPct / 100, i + 1);
    const row: Record<string, number | string> = { key, label: monthLabel(key), expenses: exp };
    for (const [name, g] of Object.entries(scen)) {
      const rev = baseRev * Math.pow(1 + g / 100, i + 1);
      row[`${name}Revenue`] = rev;
      row[`${name}Profit`] = rev - exp;
    }
    return row;
  });
  let cash = startingCash ?? 0;
  const withCash = rows.map((r) => {
    cash += (r.expectedRevenue as number) * (a.collectionRatePct / 100) - (r.expenses as number);
    return { ...r, expectedCash: cash };
  }) as unknown as ({ key: string; label: string; expectedCash: number; expenses: number } & Record<string, number>)[];
  const totals = Object.fromEntries(
    Object.keys(scen).map((name) => [
      name,
      {
        revenue: rows.reduce((s, r) => s + (r[`${name}Revenue`] as number), 0),
        profit: rows.reduce((s, r) => s + (r[`${name}Profit`] as number), 0),
      },
    ]),
  ) as Record<"conservative" | "expected" | "best", { revenue: number; profit: number }>;
  return { rows: withCash, totals, baseRev, baseExp, basedOnMonths: recent.map((r) => r.label) };
}
