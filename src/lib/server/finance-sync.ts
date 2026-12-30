import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "../data/paged";
import { ProviderError, type IntegrationRow } from "./connectors/types";
import { cents, type AccountingBatch } from "./connectors/accounting";
import { bankExpenseCategory, isSpending, type BankPull } from "./connectors/plaid";

export const ACCOUNTING = ["quickbooks", "xero"];
export const FINANCE_PROVIDERS = [...ACCOUNTING, "plaid"];

type Row = Record<string, unknown>;
interface Counts { added: number; updated: number; removed: number }
type Synced = "invoices" | "payments" | "expenses" | "financial_records" | "accounting_contacts" | "bank_accounts" | "bank_transactions";

const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const check = <T extends { error: { message: string } | null }>(r: T, what: string): T => { if (r.error) throw new Error(`Couldn't store synced ${what}: ${r.error.message}`); return r; };

const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, canon(x)])) : v ?? null;
const same = (k: string, a: unknown, b: unknown) => k.endsWith("_at") && a && b ? new Date(String(a)).getTime() === new Date(String(b)).getTime() : JSON.stringify(canon(a)) === JSON.stringify(canon(b));

/** Adds new rows and rewrites changed ones, matched on the id they have at the source. Unchanged rows aren't touched. */
async function upsertChanged(admin: SupabaseClient, table: Synced, integ: IntegrationRow, rows: (Row & { external_id: string })[]): Promise<Counts> {
  const c = { added: 0, updated: 0, removed: 0 };
  for (const part of chunk([...new Map(rows.map((r) => [r.external_id, r])).values()], 200)) {
    const { data } = check(await admin.from(table).select("*").eq("integration_id", integ.id).in("external_id", part.map((r) => r.external_id)), table);
    const known = new Map((data as Row[] ?? []).map((r) => [r.external_id as string, r]));
    const write = part.filter((r) => { const k = known.get(r.external_id); return !k || Object.keys(r).some((f) => !same(f, r[f], k[f])); });
    if (!write.length) continue;
    check(await admin.from(table).upsert(write.map((r) => ({ business_id: integ.business_id, integration_id: integ.id, ...r })), { onConflict: "integration_id,external_id" }), table);
    const added = write.filter((r) => !known.has(r.external_id)).length;
    c.added += added; c.updated += write.length - added;
  }
  return c;
}

async function removeByExternalId(admin: SupabaseClient, table: Synced, integ: IntegrationRow, ids: string[]) {
  let n = 0;
  for (const part of chunk([...new Set(ids)], 200)) n += (check(await admin.from(table).delete().eq("integration_id", integ.id).in("external_id", part).select("id"), table).data as Row[] ?? []).length;
  return n;
}

const mine = <T,>(admin: SupabaseClient, table: Synced, integ: IntegrationRow, cols: string, since?: [string, string]) =>
  readAll<T>((a, b) => { const q = admin.from(table).select(cols).eq("integration_id", integ.id); return (since ? q.gte(since[0], since[1]) : q).order("id").range(a, b); });

async function businessCurrency(admin: SupabaseClient, businessId: string) {
  const { data } = await admin.from("businesses").select("currency").eq("id", businessId).maybeSingle();
  return ((data as { currency?: string } | null)?.currency ?? "USD").trim();
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Finds the OwnerOS client for each customer: an earlier link, then email, then name. Otherwise adds the client. */
async function linkContacts(admin: SupabaseClient, integ: IntegrationRow, contacts: AccountingBatch["contacts"]) {
  const links = new Map((await mine<{ external_id: string; client_id: string | null }>(admin, "accounting_contacts", integ, "external_id, client_id")).map((c) => [c.external_id, c.client_id]));
  const fresh = contacts.filter((c) => !links.has(c.external_id));
  if (!fresh.length) return links;
  const clients = await readAll<{ id: string; name: string; company: string | null; email: string | null }>((a, b) => admin.from("clients").select("id, name, company, email").eq("business_id", integ.business_id).order("id").range(a, b));
  const find = (c: { name: string; email: string | null }) => clients.find((x) => c.email && x.email?.toLowerCase() === c.email.toLowerCase()) ?? clients.find((x) => norm(c.name) && (norm(x.company) === norm(c.name) || norm(x.name) === norm(c.name)));
  // New clients go in as one statement, so automations see an import rather than a string of new clients.
  const missing = [...new Map(fresh.filter((c) => !find(c)).map((c) => [norm(c.name) || c.external_id, c])).values()];
  for (const part of chunk(missing, 500)) {
    const { data } = check(await admin.from("clients").insert(part.map((c) => ({ business_id: integ.business_id, name: c.name.slice(0, 200), email: c.email, status: "active" }))).select("id, name, email"), "clients");
    for (const r of data as { id: string; name: string; email: string | null }[]) clients.push({ ...r, company: null });
  }
  const rows = fresh.map((c) => ({ external_id: c.external_id, name: c.name, email: c.email, client_id: find({ ...c, name: c.name.slice(0, 200) })?.id ?? null }));
  await upsertChanged(admin, "accounting_contacts", integ, rows);
  for (const r of rows) links.set(r.external_id, r.client_id);
  return links;
}

/** Invoice numbers are unique per business. A number already used elsewhere keeps both invoices and says where this one is from. */
async function numberInvoices(admin: SupabaseClient, integ: IntegrationRow, batch: AccountingBatch) {
  const used = new Map<string, string>();
  const wanted = [...new Set(batch.invoices.flatMap((i) => [i.number, `${i.number} (${batch.service})`]))];
  for (const part of chunk(wanted, 200)) {
    const { data } = check(await admin.from("invoices").select("number, integration_id, external_id").eq("business_id", integ.business_id).in("number", part), "invoices");
    for (const r of data as Row[] ?? []) used.set(r.number as string, r.integration_id === integ.id ? (r.external_id as string) : "");
  }
  return new Map(batch.invoices.map((i) => {
    const options = [i.number, `${i.number} (${batch.service})`, `${i.number} (${batch.service} ${i.external_id.split(":")[1]})`];
    // An invoice that already has one of these numbers keeps it, so repeat syncs don't rename it.
    const number = options.find((n) => used.get(n) === i.external_id) ?? options.find((n) => !used.has(n)) ?? options[2];
    used.set(number, i.external_id);
    return [i.external_id, number];
  }));
}

const balanceRow = (kind: "cash_balance" | "accounts_payable", amount: number, prefix: string, category: string, now: Date) => {
  const month = now.toISOString().slice(0, 7);
  return { external_id: `${prefix}:${month}`, period: `${month}-01`, kind, amount, category, source: "connected" };
};

export async function applyAccounting(admin: SupabaseClient, integ: IntegrationRow, batch: AccountingBatch, now = new Date()): Promise<Counts> {
  const currency = await businessCurrency(admin, integ.business_id);
  if (batch.currency && batch.currency !== currency) {
    throw new ProviderError(409, `${batch.service} keeps its books in ${batch.currency}, but this business is set to ${currency}. Change the currency in My Business to ${batch.currency}, then sync again.`, "other");
  }
  const total: Counts = { added: 0, updated: 0, removed: 0 };
  const add = (c: Counts) => { total.added += c.added; total.updated += c.updated; total.removed += c.removed; };

  const clients = await linkContacts(admin, integ, batch.contacts);
  const numbers = await numberInvoices(admin, integ, batch);
  add(await upsertChanged(admin, "invoices", integ, batch.invoices.map(({ contact_id, ...i }) => ({ ...i, number: numbers.get(i.external_id)!, client_id: contact_id ? clients.get(contact_id) ?? null : null, source: "connected" }))));
  add(await upsertChanged(admin, "expenses", integ, batch.expenses.map((e) => ({ ...e, source: "connected" }))));

  // Payments point at invoices by their OwnerOS id. Payments for invoices older than the window have nothing to attach to.
  const invoiceIds = new Map<string, string>();
  for (const part of chunk([...new Set(batch.payments.map((p) => p.invoice_external_id))], 200)) {
    const { data } = check(await admin.from("invoices").select("id, external_id").eq("integration_id", integ.id).in("external_id", part), "payments");
    for (const r of data as { id: string; external_id: string }[] ?? []) invoiceIds.set(r.external_id, r.id);
  }
  const payments = batch.payments.filter((p) => invoiceIds.has(p.invoice_external_id));
  add(await upsertChanged(admin, "payments", integ, payments.map(({ invoice_external_id, ...p }) => ({ ...p, invoice_id: invoiceIds.get(invoice_external_id)! }))));

  // What's gone at the source. A deleted invoice is voided rather than erased, so its history stays readable.
  const goneInvoices = [...batch.removed.invoices], gonePayments = [...batch.removed.payments], goneExpenses = [...batch.removed.expenses];
  const paid = new Set(payments.map((p) => p.external_id));
  for (const prefix of batch.removed.paymentPrefixes) {
    const { data } = await admin.from("payments").select("external_id").eq("integration_id", integ.id).like("external_id", `${prefix}%`);
    gonePayments.push(...((data as { external_id: string }[] | null) ?? []).map((r) => r.external_id).filter((id) => !paid.has(id)));
  }
  if (batch.full) {
    const missing = async (table: Synced, dateCol: string, seen: Set<string>) => (await mine<{ external_id: string }>(admin, table, integ, "external_id", [dateCol, batch.windowStart])).map((r) => r.external_id).filter((id) => !seen.has(id));
    goneInvoices.push(...await missing("invoices", "issue_date", new Set(batch.invoices.map((i) => i.external_id))));
    gonePayments.push(...await missing("payments", "paid_at", paid));
    goneExpenses.push(...await missing("expenses", "date", new Set(batch.expenses.map((e) => e.external_id))));
  }
  for (const part of chunk([...new Set(goneInvoices)], 200)) total.removed += (check(await admin.from("invoices").update({ status: "void" }).eq("integration_id", integ.id).neq("status", "void").in("external_id", part).select("id"), "invoices").data as Row[] ?? []).length;
  total.removed += await removeByExternalId(admin, "payments", integ, gonePayments);
  total.removed += await removeByExternalId(admin, "expenses", integ, goneExpenses);

  await upsertChanged(admin, "financial_records", integ, [
    ...(batch.cash == null ? [] : [balanceRow("cash_balance", batch.cash, "cash:books", `${batch.service} bank accounts`, now)]),
    balanceRow("accounts_payable", batch.payable, "ap", `Unpaid bills in ${batch.service}`, now),
  ]);
  await matchTotals(admin, integ, batch);
  await stopBankSpending(admin, integ.business_id);
  return total;
}

/**
 * Invoices and bills don't show everything in the books: payroll, journal entries, credits, sales tax. The difference between
 * the service's own Profit and Loss and the documents stored here is kept as one record a month, so totals agree with the books.
 */
async function matchTotals(admin: SupabaseClient, integ: IntegrationRow, batch: AccountingBatch) {
  const months = Object.keys(batch.totals);
  if (!months.length) return;
  const sums = new Map<string, number>();
  const bump = (kind: string, date: string, amount: number) => { const k = `${kind}:${date.slice(0, 7)}`; sums.set(k, (sums.get(k) ?? 0) + Number(amount)); };
  for (const i of await mine<{ issue_date: string; total: number; status: string }>(admin, "invoices", integ, "id, issue_date, total, status", ["issue_date", batch.windowStart])) if (i.status !== "draft" && i.status !== "void") bump("revenue", i.issue_date, i.total);
  for (const e of await mine<{ date: string; amount: number }>(admin, "expenses", integ, "id, date, amount", ["date", batch.windowStart])) bump("expense", e.date, e.amount);
  const rows: (Row & { external_id: string })[] = [], none: string[] = [];
  for (const m of months.sort()) for (const kind of ["revenue", "expense"] as const) {
    const amount = cents((kind === "revenue" ? batch.totals[m].revenue : batch.totals[m].expenses) - (sums.get(`${kind}:${m}`) ?? 0));
    const external_id = `adj:${kind}:${m}`;
    if (Math.abs(amount) < 0.01) none.push(external_id);
    else rows.push({ external_id, period: `${m}-01`, kind, amount, category: `Other activity in ${batch.service}`, source: "connected" });
  }
  await upsertChanged(admin, "financial_records", integ, rows);
  await removeByExternalId(admin, "financial_records", integ, none);
}

/** Bank spending and the books record the same purchases, so only one of them may count. */
async function stopBankSpending(admin: SupabaseClient, businessId: string) {
  const { data } = await admin.from("integrations").select("*").eq("business_id", businessId).eq("provider", "plaid").eq("import_expenses", true);
  for (const b of (data as IntegrationRow[] | null) ?? []) {
    check(await admin.from("integrations").update({ import_expenses: false }).eq("id", b.id), "settings");
    await rebuildBankExpenses(admin, { ...b, import_expenses: false });
  }
}

/* ----------------------------------- Bank ----------------------------------- */

interface TxnRow { id: string; external_id: string; date: string; name: string; amount: number; currency: string | null; category: string | null; pending: boolean; expense_override: string | null }
const DAY = 86400_000;

export async function applyBank(admin: SupabaseClient, integ: IntegrationRow, pull: BankPull, now = new Date()): Promise<Counts> {
  const currency = await businessCurrency(admin, integ.business_id);
  const known = await mine<{ id: string; external_id: string; institution_id: string | null; name: string; mask: string | null }>(admin, "bank_accounts", integ, "id, external_id, institution_id, name, mask");
  // Linking a bank again gives the same accounts and transactions new ids. Recognise the account and replace its recent history instead of doubling it.
  for (const a of pull.accounts) {
    if (known.some((k) => k.external_id === a.external_id)) continue;
    const old = known.find((k) => k.institution_id === a.institution_id && k.mask === a.mask && k.name === a.name && !pull.accounts.some((p) => p.external_id === k.external_id));
    if (!old) continue;
    const since = new Date(now.getTime() - 730 * DAY).toISOString().slice(0, 10);
    const stale = await readAll<{ external_id: string }>((x, y) => admin.from("bank_transactions").select("external_id").eq("account_id", old.id).gte("date", since).order("id").range(x, y));
    await removeByExternalId(admin, "expenses", integ, stale.map((t) => `txn:${t.external_id}`));
    await removeByExternalId(admin, "bank_transactions", integ, stale.map((t) => t.external_id));
    check(await admin.from("bank_accounts").update({ external_id: a.external_id }).eq("id", old.id), "bank accounts");
    old.external_id = a.external_id;
  }
  await upsertChanged(admin, "bank_accounts", integ, pull.accounts.map((a) => ({ ...a, balance_at: now.toISOString() })));
  const accountIds = new Map((await mine<{ id: string; external_id: string }>(admin, "bank_accounts", integ, "id, external_id")).map((a) => [a.external_id, a.id]));

  // A settled charge replaces its pending version; the owner's choice on the pending one carries over.
  const overrides = new Map<string, string>();
  for (const part of chunk(pull.changed.flatMap((t) => (t.pending_id ? [t.pending_id] : [])), 200)) {
    const { data } = await admin.from("bank_transactions").select("external_id, expense_override").eq("integration_id", integ.id).in("external_id", part);
    for (const r of (data as TxnRow[] | null) ?? []) if (r.expense_override) overrides.set(r.external_id, r.expense_override);
  }
  const rows = pull.changed.filter((t) => accountIds.has(t.account_external_id)).map(({ account_external_id, pending_id, ...t }) => ({ ...t, amount: cents(t.amount), account_id: accountIds.get(account_external_id)!, carried: pending_id ? overrides.get(pending_id) : undefined }));
  const c = await upsertChanged(admin, "bank_transactions", integ, rows.filter((r) => !r.carried).map((r) => { const { carried, ...row } = r; void carried; return row; }));
  const withChoice = await upsertChanged(admin, "bank_transactions", integ, rows.filter((r) => r.carried).map(({ carried, ...r }) => ({ ...r, expense_override: carried })));
  const removed = await removeByExternalId(admin, "bank_transactions", integ, pull.removed);
  await removeByExternalId(admin, "expenses", integ, pull.removed.map((id) => `txn:${id}`));

  const cash = pull.accounts.filter((a) => a.type === "depository" && a.current_balance != null && (!a.currency || a.currency === currency));
  if (cash.length) await upsertChanged(admin, "financial_records", integ, [balanceRow("cash_balance", cents(cash.reduce((s, a) => s + a.current_balance!, 0)), "cash:bank", "Bank balance", now)]);

  if (integ.import_expenses) {
    const stored: TxnRow[] = [];
    for (const part of chunk(pull.changed.map((t) => t.external_id), 200)) stored.push(...((check(await admin.from("bank_transactions").select("*").eq("integration_id", integ.id).in("external_id", part), "transactions").data as TxnRow[] | null) ?? []));
    await writeBankExpenses(admin, integ, stored, currency);
  }
  return { added: c.added + withChoice.added, updated: c.updated + withChoice.updated, removed };
}

async function writeBankExpenses(admin: SupabaseClient, integ: IntegrationRow, txns: TxnRow[], currency: string) {
  if (!txns.length) return;
  const have = new Set((await mine<{ external_id: string }>(admin, "expenses", integ, "id, external_id")).map((e) => e.external_id));
  const earliest = new Date(Math.min(...txns.map((t) => new Date(t.date).getTime())) - 3 * DAY).toISOString().slice(0, 10);
  const byHand = await readAll<{ id: string; date: string; amount: number }>((a, b) => admin.from("expenses").select("id, date, amount").eq("business_id", integ.business_id).is("integration_id", null).gte("date", earliest).order("id").range(a, b));
  const claimed = new Set<string>();
  const rows: (Row & { external_id: string })[] = [], drop: string[] = [];
  for (const t of txns) {
    const external_id = `txn:${t.external_id}`;
    if (!isSpending({ ...t, amount: Number(t.amount) }, currency)) { drop.push(external_id); continue; }
    if (!have.has(external_id) && t.expense_override !== "include") {
      const twin = byHand.find((m) => !claimed.has(m.id) && Math.abs(Number(m.amount) - Number(t.amount)) < 0.005 && Math.abs(new Date(m.date).getTime() - new Date(t.date).getTime()) <= 3 * DAY);
      if (twin) { claimed.add(twin.id); continue; }
    }
    rows.push({ external_id, date: t.date, vendor: t.name, category: bankExpenseCategory(t.category), amount: Number(t.amount), description: null, source: "connected" });
  }
  await upsertChanged(admin, "expenses", integ, rows);
  await removeByExternalId(admin, "expenses", integ, drop);
}

/** Brings expenses in line with the account's setting and the owner's choices. */
export async function rebuildBankExpenses(admin: SupabaseClient, integ: IntegrationRow, onlyTransactionId?: string) {
  if (!integ.import_expenses) { check(await admin.from("expenses").delete().eq("integration_id", integ.id), "expenses"); return; }
  const currency = await businessCurrency(admin, integ.business_id);
  const txns = await readAll<TxnRow>((a, b) => { const q = admin.from("bank_transactions").select("*").eq("integration_id", integ.id); return (onlyTransactionId ? q.eq("id", onlyTransactionId) : q).order("id").range(a, b); });
  await writeBankExpenses(admin, integ, txns, currency);
}

/* ------------------------------- Disconnecting ------------------------------- */

/** Balances are only true while an account is connected, so they go when it's disconnected. */
export async function removeSyncedBalances(admin: SupabaseClient, integrationId: string) {
  check(await admin.from("financial_records").delete().eq("integration_id", integrationId).in("kind", ["cash_balance", "accounts_payable"]), "balances");
}

/** Removes everything this account brought in. Clients it added stay, since other records may use them by now. */
export async function removeSyncedData(admin: SupabaseClient, integrationId: string) {
  for (const t of ["payments", "invoices", "expenses", "financial_records", "bank_transactions", "bank_accounts", "accounting_contacts"] as const) {
    check(await admin.from(t).delete().eq("integration_id", integrationId), t);
  }
}
