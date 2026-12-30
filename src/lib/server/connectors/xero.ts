import "server-only";
import { api, ProviderError, type Identity } from "./types";
import { cents, expenseFromLines, invoiceStatus, monthEnd, num, taxRate, windowMonths, type AccountingPull, type AccountMap, type ExpenseInput, type InvoiceInput, type MonthlyTotals } from "./accounting";

const SERVICE = "Xero";
const BASE = "https://api.xero.com/api.xro/2.0";
const PAGE = 1000;
const DAY = 86400_000;

interface XeroLine { Description?: string; Quantity?: number; UnitAmount?: number; LineAmount?: number; TaxAmount?: number; AccountCode?: string }
export interface XeroDoc {
  InvoiceID?: string; BankTransactionID?: string; Type?: string; InvoiceNumber?: string; Reference?: string; Status?: string; LineAmountTypes?: string;
  Date?: string; DateString?: string; DueDate?: string; DueDateString?: string; Total?: number; TotalTax?: number; AmountDue?: number; CurrencyRate?: number;
  Contact?: { ContactID?: string; Name?: string; EmailAddress?: string }; LineItems?: XeroLine[];
}
interface XeroPayment { PaymentID: string; PaymentType?: string; Status?: string; Date?: string; Amount?: number; CurrencyRate?: number; Reference?: string; Invoice?: { InvoiceID?: string } }

export function xeroDate(iso?: string, wrapped?: string): string | null {
  if (iso) return iso.slice(0, 10);
  const ms = /\/Date\((-?\d+)/.exec(wrapped ?? "")?.[1];
  return ms ? new Date(Number(ms)).toISOString().slice(0, 10) : null;
}
const rateOf = (d: { CurrencyRate?: number }) => 1 / (d.CurrencyRate || 1); // Xero quotes foreign units per unit of the organisation's currency
const netLine = (l: XeroLine, types?: string) => num(l.LineAmount) - (types === "Inclusive" ? num(l.TaxAmount) : 0);

export function mapXeroInvoice(d: XeroDoc): InvoiceInput {
  const rate = rateOf(d);
  const total = Math.max(0, cents(num(d.Total) * rate));
  const paid = Math.min(total, Math.max(0, cents((num(d.Total) - num(d.AmountDue)) * rate)));
  const issue = xeroDate(d.DateString, d.Date) ?? new Date().toISOString().slice(0, 10);
  const due = xeroDate(d.DueDateString, d.DueDate);
  const status = d.Status === "VOIDED" || d.Status === "DELETED" ? "void" : d.Status === "DRAFT" || d.Status === "SUBMITTED" ? "draft" : invoiceStatus(total, paid);
  return {
    external_id: `inv:${d.InvoiceID}`, contact_id: d.Contact?.ContactID ?? null, number: d.InvoiceNumber || `XERO-${(d.InvoiceID ?? "").slice(0, 8)}`,
    issue_date: issue, due_date: due && due > issue ? due : issue, status,
    items: (d.LineItems ?? []).filter((l) => num(l.LineAmount) !== 0).map((l) => { const quantity = l.Quantity || 1; return { description: (l.Description ?? "Item").slice(0, 500), quantity, unit_price: cents((netLine(l, d.LineAmountTypes) / quantity) * rate) }; }),
    tax_rate: taxRate(num(d.TotalTax), num(d.Total) - num(d.TotalTax)), total, amount_paid: status === "void" || status === "draft" ? 0 : paid, notes: null,
  };
}

function toExpense(d: XeroDoc, external_id: string, accounts: AccountMap): ExpenseInput | null {
  const date = xeroDate(d.DateString, d.Date);
  const lines = (d.LineItems ?? []).flatMap((l) => { const a = accounts.get(l.AccountCode ?? ""); return a?.type === "EXPENSE" ? [{ category: a.name, amount: netLine(l, d.LineAmountTypes) * rateOf(d) }] : []; });
  const e = expenseFromLines(lines);
  if (!e || !date) return null;
  return { external_id, date, vendor: d.Contact?.Name ?? null, ...e, description: ((d.LineItems ?? []).map((l) => l.Description).find(Boolean) ?? d.Reference)?.slice(0, 500) ?? null };
}
/** An approved bill's expense lines. Drafts, voided bills and lines posted to loans or assets don't count. */
export const mapXeroBill = (d: XeroDoc, accounts: AccountMap) => (d.Status === "AUTHORISED" || d.Status === "PAID" ? toExpense(d, `bill:${d.InvoiceID}`, accounts) : null);
export const mapXeroSpend = (d: XeroDoc, accounts: AccountMap) => (d.Type === "SPEND" && d.Status === "AUTHORISED" ? toExpense(d, `spend:${d.BankTransactionID}`, accounts) : null);

interface XeroRow { RowType: string; Title?: string; Cells?: { Value?: string }[]; Rows?: XeroRow[] }
interface XeroReport { Reports?: { Rows?: XeroRow[] }[] }
export function parseXeroProfitAndLoss(r: XeroReport): { revenue: number; expenses: number } {
  let revenue = 0, expenses = 0;
  for (const s of r.Reports?.[0]?.Rows ?? []) {
    const total = s.Rows?.find((x) => x.RowType === "SummaryRow");
    if (s.RowType !== "Section" || !s.Title || !total) continue;
    const v = num(total.Cells?.[1]?.Value);
    if (/\bless\b|cost|expense/i.test(s.Title)) expenses += v; else revenue += v;
  }
  return { revenue: cents(revenue), expenses: cents(expenses) };
}
export function parseXeroBankSummary(r: XeroReport): number | null {
  const rows = r.Reports?.[0]?.Rows ?? [];
  const i = rows.find((x) => x.RowType === "Header")?.Cells?.findIndex((c) => /closing/i.test(c.Value ?? "")) ?? -1;
  const accounts = rows.filter((x) => x.RowType === "Section").flatMap((x) => x.Rows ?? []).filter((x) => x.RowType === "Row");
  return i < 0 || !accounts.length ? null : cents(accounts.reduce((s, x) => s + num(x.Cells?.[i]?.Value), 0));
}

export interface XeroTenant { id: string; tenantId: string; tenantName?: string; tenantType?: string; authEventId?: string; updatedDateUtc?: string }
export const xeroConnections = (token: string) => api<XeroTenant[]>("https://api.xero.com/connections", token, {}, SERVICE);
/** One Xero sign-in can reach several organisations; the one approved in this sign-in is the one being connected. */
export function pickXeroTenant(all: XeroTenant[], token: string): XeroTenant | null {
  const orgs = all.filter((t) => !t.tenantType || t.tenantType === "ORGANISATION").sort((a, b) => (b.updatedDateUtc ?? "").localeCompare(a.updatedDateUtc ?? ""));
  let event: string | undefined;
  try { event = (JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { authentication_event_id?: string }).authentication_event_id; } catch { /* not a readable token: use the latest */ }
  return orgs.find((t) => event && t.authEventId === event) ?? orgs[0] ?? null;
}
export async function xeroIdentity(token: string): Promise<Identity> {
  const t = pickXeroTenant(await xeroConnections(token), token);
  if (!t) throw new ProviderError(400, "No Xero organisation was approved. Try again and choose one.", "other");
  return { key: t.tenantId, email: null, label: t.tenantName ?? "Xero organisation" };
}

export async function pullXero(token: string, tenant: string, cursor: Record<string, unknown>, now = new Date()): Promise<AccountingPull> {
  const get = <T,>(path: string, headers: Record<string, string> = {}) => api<T>(`${BASE}/${path}`, token, { headers: { "Xero-Tenant-Id": tenant, ...headers } }, SERVICE);
  const pages = async <T,>(resource: string, where: string | null, modifiedSince?: string): Promise<T[]> => {
    const all: T[] = [];
    for (let page = 1; ; page++) {
      const q = new URLSearchParams({ page: String(page), pageSize: String(PAGE), ...(where ? { where } : {}) });
      const rows = (await get<Record<string, T[]>>(`${resource}?${q}`, modifiedSince ? { "If-Modified-Since": modifiedSince } : {}))[resource] ?? [];
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
  };

  const months = windowMonths(now);
  const windowStart = `${months[0]}-01`;
  const [y, m] = months[0].split("-").map(Number);
  const since = typeof cursor.since === "string" ? cursor.since : null;
  const full = !since;
  const modified = since ? since.slice(0, 19) : undefined;
  const inWindow = full ? `Date>=DateTime(${y},${m},1)` : null;
  const today = now.toISOString().slice(0, 10);

  // Xero allows five calls at a time per organisation.
  const [org, chart, bank] = await Promise.all([
    get<{ Organisations?: { BaseCurrency?: string }[] }>("Organisation"),
    get<{ Accounts?: { Code?: string; Name?: string; Class?: string }[] }>("Accounts"),
    get<XeroReport>(`Reports/BankSummary?fromDate=${today}&toDate=${today}`),
  ]);
  const accounts: AccountMap = new Map((chart.Accounts ?? []).filter((a) => a.Code).map((a) => [a.Code!, { name: a.Name ?? "Other", type: a.Class ?? "" }]));
  const [changed, payments, spends, openBills] = await Promise.all([
    pages<XeroDoc>("Invoices", inWindow, modified),
    pages<XeroPayment>("Payments", inWindow, modified),
    pages<XeroDoc>("BankTransactions", inWindow, modified),
    pages<XeroDoc>("Invoices", 'Type=="ACCPAY" AND Status=="AUTHORISED"'),
  ]);
  const older = full ? await pages<XeroDoc>("Invoices", 'Type=="ACCREC" AND Status=="AUTHORISED"') : [];
  const docs = [...new Map([...older, ...changed].map((d) => [d.InvoiceID, d])).values()];
  const sales = docs.filter((d) => d.Type === "ACCREC");
  const live = sales.filter((d) => d.Status !== "DELETED");
  const expenses = [
    ...docs.filter((d) => d.Type === "ACCPAY").map((d) => ({ id: `bill:${d.InvoiceID}`, e: mapXeroBill(d, accounts) })),
    ...spends.filter((d) => d.Type === "SPEND").map((d) => ({ id: `spend:${d.BankTransactionID}`, e: mapXeroSpend(d, accounts) })),
  ];

  // Monthly totals cost one call each, so only recent months, months that changed, and (weekly) everything are re-read.
  const known = (cursor.pl ?? {}) as MonthlyTotals;
  const plFullAt = typeof cursor.plFullAt === "string" ? cursor.plFullAt : null;
  const weekly = !plFullAt || now.getTime() - new Date(plFullAt).getTime() > 7 * DAY;
  const touched = new Set([...docs, ...spends].map((d) => xeroDate(d.DateString, d.Date)?.slice(0, 7)));
  const totals: MonthlyTotals = {};
  const refresh = months.filter((mo, i) => { const again = weekly || i >= months.length - 3 || touched.has(mo) || !known[mo]; if (!again) totals[mo] = known[mo]; return again; });
  for (let i = 0; i < refresh.length; i += 4) {
    await Promise.all(refresh.slice(i, i + 4).map(async (mo) => { totals[mo] = parseXeroProfitAndLoss(await get<XeroReport>(`Reports/ProfitAndLoss?fromDate=${mo}-01&toDate=${monthEnd(mo)}&standardLayout=true`)); }));
  }

  return {
    batch: {
      service: SERVICE, full, windowStart, currency: org.Organisations?.[0]?.BaseCurrency ?? null,
      contacts: [...new Map(live.filter((d) => d.Contact?.ContactID).map((d) => [d.Contact!.ContactID!, { external_id: d.Contact!.ContactID!, name: d.Contact!.Name ?? "Customer", email: d.Contact!.EmailAddress || null }])).values()],
      invoices: live.map(mapXeroInvoice),
      payments: payments.filter((p) => p.PaymentType === "ACCRECPAYMENT" && p.Status !== "DELETED" && p.Invoice?.InvoiceID && num(p.Amount) > 0).map((p) => ({
        external_id: `pmt:${p.PaymentID}`, invoice_external_id: `inv:${p.Invoice!.InvoiceID}`, amount: cents(num(p.Amount) * rateOf(p)), paid_at: xeroDate(undefined, p.Date) ?? p.Date?.slice(0, 10) ?? today, method: null,
      })),
      expenses: expenses.flatMap((x) => (x.e ? [x.e] : [])),
      removed: {
        invoices: sales.filter((d) => d.Status === "DELETED").map((d) => `inv:${d.InvoiceID}`),
        payments: payments.filter((p) => p.Status === "DELETED").map((p) => `pmt:${p.PaymentID}`),
        paymentPrefixes: [], expenses: expenses.filter((x) => !x.e).map((x) => x.id),
      },
      cash: parseXeroBankSummary(bank),
      payable: cents(openBills.reduce((s, b) => s + num(b.AmountDue) * rateOf(b), 0)),
      totals,
    },
    cursor: { since: new Date(now.getTime() - 5 * 60_000).toISOString(), pl: totals, plFullAt: weekly ? now.toISOString() : plFullAt },
  };
}
