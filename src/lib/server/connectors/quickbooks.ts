import "server-only";
import { api, ProviderError, type Identity } from "./types";
import { cents, expenseFromLines, invoiceStatus, num, taxRate, windowMonths, type AccountingPull, type AccountMap, type ExpenseInput, type InvoiceInput, type MonthlyTotals, type PaymentInput } from "./accounting";

const SERVICE = "QuickBooks";
const PAGE = 1000;
/** QuickBooks keeps deletions in its change feed for 30 days. Past that, only a full read is reliable. */
const CHANGES_KEPT_MS = 29 * 86400_000;

const host = () => (process.env.QUICKBOOKS_ENVIRONMENT === "production" ? "https://quickbooks.api.intuit.com" : "https://sandbox-quickbooks.api.intuit.com");
const companyUrl = (realm: string, path: string, params: Record<string, string> = {}) =>
  `${host()}/v3/company/${encodeURIComponent(realm)}/${path}?${new URLSearchParams({ ...params, minorversion: "75" }).toString().replace(/\+/g, "%20")}`;

interface Ref { value?: string; name?: string }
interface QboLine {
  Amount?: number; Description?: string; DetailType?: string; LinkedTxn?: { TxnId: string; TxnType: string }[];
  SalesItemLineDetail?: { Qty?: number; UnitPrice?: number; ItemRef?: Ref };
  AccountBasedExpenseLineDetail?: { AccountRef?: Ref };
  ItemBasedExpenseLineDetail?: { ItemRef?: Ref };
}
export interface QboDoc {
  Id: string; status?: string; DocNumber?: string; TxnDate?: string; DueDate?: string; TotalAmt?: number; Balance?: number; ExchangeRate?: number;
  CustomerRef?: Ref; VendorRef?: Ref; EntityRef?: Ref; PaymentMethodRef?: Ref; BillEmail?: { Address?: string }; PrivateNote?: string; Credit?: boolean;
  TxnTaxDetail?: { TotalTax?: number }; Line?: QboLine[];
}

export function mapQboInvoice(d: QboDoc, kind: "inv" | "sr" = "inv"): InvoiceInput {
  const rate = d.ExchangeRate || 1;
  const total = Math.max(0, cents(num(d.TotalAmt) * rate));
  const paid = kind === "sr" ? total : Math.min(total, Math.max(0, cents((num(d.TotalAmt) - num(d.Balance)) * rate)));
  const tax = num(d.TxnTaxDetail?.TotalTax);
  const issue = d.TxnDate ?? new Date().toISOString().slice(0, 10);
  const items = (d.Line ?? []).filter((l) => l.DetailType !== "SubTotalLineDetail" && l.DetailType !== "DescriptionOnly" && num(l.Amount) !== 0).map((l) => {
    const s = l.SalesItemLineDetail;
    const discount = l.DetailType === "DiscountLineDetail";
    const quantity = s?.Qty && s.UnitPrice != null ? s.Qty : 1;
    const unit = s?.Qty && s.UnitPrice != null ? s.UnitPrice : discount ? -num(l.Amount) : num(l.Amount);
    return { description: (l.Description ?? s?.ItemRef?.name ?? (discount ? "Discount" : "Item")).slice(0, 500), quantity, unit_price: cents(unit * rate) };
  });
  const voided = total === 0 && /\bvoided\b/i.test(d.PrivateNote ?? "");
  return {
    external_id: `${kind}:${d.Id}`, contact_id: d.CustomerRef?.value ?? null, number: d.DocNumber || (kind === "sr" ? `Receipt ${d.Id}` : `QB-${d.Id}`),
    issue_date: issue, due_date: d.DueDate && d.DueDate > issue ? d.DueDate : issue,
    status: voided ? "void" : invoiceStatus(total, paid), items, tax_rate: taxRate(tax, num(d.TotalAmt) - tax), total, amount_paid: paid,
    notes: kind === "sr" ? "Sales receipt from QuickBooks" : null,
  };
}

export function mapQboPayment(d: QboDoc): PaymentInput[] {
  const byInvoice = new Map<string, number>();
  for (const l of d.Line ?? []) for (const t of l.LinkedTxn ?? []) if (t.TxnType === "Invoice") byInvoice.set(t.TxnId, (byInvoice.get(t.TxnId) ?? 0) + num(l.Amount) * (d.ExchangeRate || 1));
  return [...byInvoice].map(([id, amount]) => ({ external_id: `pmt:${d.Id}:${id}`, invoice_external_id: `inv:${id}`, amount: cents(amount), paid_at: d.TxnDate!, method: d.PaymentMethodRef?.name ?? null })).filter((p) => p.amount > 0);
}

const EXPENSE_TYPES = ["Expense", "Other Expense", "Cost of Goods Sold"];

/** A purchase or bill as one expense. Null when it isn't spending (loan payments, transfers, owner draws, refunds). */
export function mapQboExpense(d: QboDoc, kind: "pur" | "bill", accounts: AccountMap): ExpenseInput | null {
  if (d.Credit) return null;
  const rate = d.ExchangeRate || 1;
  const lines = (d.Line ?? []).flatMap((l) => {
    if (l.DetailType === "ItemBasedExpenseLineDetail") return [{ category: "Cost of goods", amount: num(l.Amount) * rate }];
    const a = accounts.get(l.AccountBasedExpenseLineDetail?.AccountRef?.value ?? "");
    return a && EXPENSE_TYPES.includes(a.type) ? [{ category: a.name, amount: num(l.Amount) * rate }] : [];
  });
  const e = expenseFromLines(lines);
  if (!e || !d.TxnDate) return null;
  const description = (d.Line ?? []).map((l) => l.Description).find(Boolean) ?? d.PrivateNote ?? null;
  return { external_id: `${kind}:${d.Id}`, date: d.TxnDate, vendor: d.VendorRef?.name ?? d.EntityRef?.name ?? null, ...e, description: description?.slice(0, 500) ?? null };
}

interface QboReport {
  Columns?: { Column?: { ColType?: string; MetaData?: { Name: string; Value: string }[] }[] };
  Rows?: { Row?: { group?: string; Summary?: { ColData?: { value?: string }[] } }[] };
}
export function parseQboProfitAndLoss(r: QboReport): MonthlyTotals {
  const out: MonthlyTotals = {};
  (r.Columns?.Column ?? []).forEach((c, i) => {
    const start = c.MetaData?.find((m) => m.Name === "StartDate")?.Value;
    if (!start || c.MetaData?.some((m) => m.Name === "ColKey" && /^total$/i.test(m.Value))) return;
    const of = (...groups: string[]) => (r.Rows?.Row ?? []).filter((x) => groups.includes(x.group ?? "")).reduce((s, x) => s + num(x.Summary?.ColData?.[i]?.value), 0);
    out[start.slice(0, 7)] = { revenue: cents(of("Income", "OtherIncome")), expenses: cents(of("COGS", "Expenses", "OtherExpenses")) };
  });
  return out;
}

export async function quickbooksIdentity(token: string, realm: string | null | undefined): Promise<Identity> {
  if (!realm) throw new ProviderError(400, "QuickBooks didn't say which company was connected.", "other");
  const r = await api<{ CompanyInfo?: { CompanyName?: string; Email?: { Address?: string } } }>(companyUrl(realm, `companyinfo/${encodeURIComponent(realm)}`), token, {}, SERVICE);
  return { key: realm, email: r.CompanyInfo?.Email?.Address ?? null, label: r.CompanyInfo?.CompanyName ?? `Company ${realm}` };
}

export async function pullQuickbooks(token: string, realm: string, cursor: Record<string, unknown>, now = new Date()): Promise<AccountingPull> {
  const query = async <T,>(entity: string, where = ""): Promise<T[]> => {
    const all: T[] = [];
    for (let start = 1; ; start += PAGE) {
      const r = await api<{ QueryResponse?: Record<string, T[]> }>(companyUrl(realm, "query", { query: `select * from ${entity} ${where}${where ? " " : ""}ORDERBY Id STARTPOSITION ${start} MAXRESULTS ${PAGE}` }), token, {}, SERVICE);
      const rows = r.QueryResponse?.[entity] ?? [];
      all.push(...rows);
      if (rows.length < PAGE) return all;
    }
  };

  const months = windowMonths(now);
  const windowStart = `${months[0]}-01`;
  const since = typeof cursor.since === "string" ? cursor.since : null;

  const [prefs, accountRows, openBills, report] = await Promise.all([
    api<{ QueryResponse?: { Preferences?: { CurrencyPrefs?: { HomeCurrency?: Ref } }[] } }>(companyUrl(realm, "query", { query: "select * from Preferences" }), token, {}, SERVICE),
    query<{ Id: string; Name: string; AccountType: string; CurrentBalance?: number; Active?: boolean; CurrencyRef?: Ref }>("Account", "where Active IN (true, false)"),
    query<QboDoc>("Bill", "where Balance > '0'"),
    api<QboReport>(companyUrl(realm, "reports/ProfitAndLoss", { start_date: windowStart, end_date: now.toISOString().slice(0, 10), summarize_column_by: "Month", accounting_method: "Accrual" }), token, {}, SERVICE),
  ]);
  const currency = prefs.QueryResponse?.Preferences?.[0]?.CurrencyPrefs?.HomeCurrency?.value ?? null;
  const accounts: AccountMap = new Map(accountRows.map((a) => [a.Id, { name: a.Name, type: a.AccountType }]));
  const banks = accountRows.filter((a) => a.AccountType === "Bank" && a.Active !== false && (!a.CurrencyRef?.value || !currency || a.CurrencyRef.value === currency));

  type Docs = Record<"Invoice" | "SalesReceipt" | "Payment" | "Purchase" | "Bill", QboDoc[]>;
  let docs: Docs | null = null;
  if (since && now.getTime() - new Date(since).getTime() < CHANGES_KEPT_MS) {
    const r = await api<{ CDCResponse?: { QueryResponse?: Record<string, unknown>[] }[] }>(companyUrl(realm, "cdc", { entities: "Invoice,SalesReceipt,Payment,Purchase,Bill", changedSince: since }), token, {}, SERVICE);
    const got: Docs = { Invoice: [], SalesReceipt: [], Payment: [], Purchase: [], Bill: [] };
    for (const part of r.CDCResponse?.[0]?.QueryResponse ?? []) for (const k of Object.keys(got) as (keyof Docs)[]) if (Array.isArray(part[k])) got[k].push(...(part[k] as QboDoc[]));
    // The change feed stops at 1,000 objects without saying so; a feed that full may be incomplete.
    if (Object.values(got).reduce((s, a) => s + a.length, 0) < PAGE) docs = got;
  }
  const full = !docs;
  if (!docs) {
    const w = `where TxnDate >= '${windowStart}'`;
    const [Invoice, open, SalesReceipt, Payment, Purchase, Bill] = await Promise.all([
      query<QboDoc>("Invoice", w), query<QboDoc>("Invoice", "where Balance > '0'"), query<QboDoc>("SalesReceipt", w), query<QboDoc>("Payment", w), query<QboDoc>("Purchase", w), query<QboDoc>("Bill", w),
    ]);
    docs = { Invoice: [...new Map([...Invoice, ...open].map((d) => [d.Id, d])).values()], SalesReceipt, Payment, Purchase, Bill };
  }

  const gone = (d: QboDoc) => d.status === "Deleted";
  const kept = (a: QboDoc[]) => a.filter((d) => !gone(d));
  const sales = kept(docs.SalesReceipt);
  const receipts = sales.map((d) => mapQboInvoice(d, "sr"));
  const expenseDocs = [...docs.Purchase.map((d) => ({ d, k: "pur" as const })), ...docs.Bill.map((d) => ({ d, k: "bill" as const }))];
  const mapped = expenseDocs.map(({ d, k }) => ({ id: `${k}:${d.Id}`, e: gone(d) ? null : mapQboExpense(d, k, accounts) }));
  const contacts = new Map([...kept(docs.Invoice), ...sales].filter((d) => d.CustomerRef?.value).map((d) => [d.CustomerRef!.value!, { external_id: d.CustomerRef!.value!, name: d.CustomerRef!.name ?? "Customer", email: d.BillEmail?.Address ?? null }]));

  return {
    batch: {
      service: SERVICE, full, windowStart, currency, contacts: [...contacts.values()],
      invoices: [...kept(docs.Invoice).map((d) => mapQboInvoice(d)), ...receipts],
      payments: [
        ...kept(docs.Payment).flatMap(mapQboPayment),
        ...receipts.filter((r) => r.total > 0 && r.status === "paid").map((r) => ({ external_id: `pmt:${r.external_id}`, invoice_external_id: r.external_id, amount: r.total, paid_at: r.issue_date, method: "Sales receipt" })),
      ],
      expenses: mapped.flatMap((m) => (m.e ? [m.e] : [])),
      removed: {
        invoices: [...docs.Invoice.filter(gone).map((d) => `inv:${d.Id}`), ...docs.SalesReceipt.filter(gone).map((d) => `sr:${d.Id}`)],
        payments: docs.SalesReceipt.filter(gone).map((d) => `pmt:sr:${d.Id}`),
        // An edited payment may no longer cover the same invoices, so every changed payment's old rows are re-checked.
        paymentPrefixes: full ? [] : docs.Payment.map((d) => `pmt:${d.Id}:`),
        expenses: mapped.filter((m) => !m.e).map((m) => m.id),
      },
      cash: banks.length ? cents(banks.reduce((s, a) => s + num(a.CurrentBalance), 0)) : null,
      payable: cents(openBills.reduce((s, b) => s + num(b.Balance) * (b.ExchangeRate || 1), 0)),
      totals: parseQboProfitAndLoss(report),
    },
    // Five minutes of overlap: re-reading a change is harmless, missing one isn't.
    cursor: { since: new Date(now.getTime() - 5 * 60_000).toISOString() },
  };
}
