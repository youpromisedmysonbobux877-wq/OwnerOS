import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "./fake-db";
import { applyAccounting, applyBank, rebuildBankExpenses, removeSyncedBalances, removeSyncedData } from "@/lib/server/finance-sync";
import type { AccountingBatch } from "@/lib/server/connectors/accounting";
import type { BankPull } from "@/lib/server/connectors/plaid";
import type { IntegrationRow } from "@/lib/server/connectors/types";

const NOW = new Date("2026-12-30T10:00:00Z");
const books = { id: "qb", business_id: "b", provider: "quickbooks", sync_cursor: {} } as unknown as IntegrationRow;
const bank = { id: "pl", business_id: "b", provider: "plaid", sync_cursor: {}, import_expenses: true } as unknown as IntegrationRow;
const setup = (extra: Record<string, Record<string, unknown>[]> = {}) => {
  const db = new FakeDb({ businesses: [{ id: "b", currency: "USD" }], integrations: [{ ...books, status: "connected" }, { ...bank, status: "connected" }], ...extra });
  return { db, admin: db as unknown as SupabaseClient };
};
const invoice = { external_id: "inv:1", contact_id: "c1", number: "1001", issue_date: "2026-11-05", due_date: "2026-12-05", status: "sent" as const, items: [], tax_rate: 0, total: 100, amount_paid: 0, notes: null };
const expense = { external_id: "pur:1", date: "2026-11-06", vendor: "V", category: "Software", amount: 40, description: null };
const batch = (o: Partial<AccountingBatch> = {}): AccountingBatch => ({
  service: "QuickBooks", full: true, windowStart: "2025-01-01", currency: "USD", contacts: [{ external_id: "c1", name: "Acme Inc", email: "ap@acme.com" }],
  invoices: [invoice], payments: [], expenses: [expense], removed: { invoices: [], payments: [], paymentPrefixes: [], expenses: [] }, cash: 500, payable: 70, totals: {}, ...o,
});

describe("accounting sync", () => {
  it("stores invoices as connected data and links customers to existing clients instead of duplicating them", async () => {
    const { db, admin } = setup({ clients: [{ id: "cl", business_id: "b", name: "Acme inc.", company: null, email: null }] });
    const r = await applyAccounting(admin, books, batch(), NOW);
    expect(r).toMatchObject({ added: 2, updated: 0, removed: 0 });
    expect(db.tables.invoices[0]).toMatchObject({ source: "connected", integration_id: "qb", client_id: "cl", total: 100 });
    expect(db.tables.clients).toHaveLength(1);
  });
  it("creates a client once, and never brings back one the owner deleted", async () => {
    const { db, admin } = setup();
    await applyAccounting(admin, books, batch(), NOW);
    expect(db.tables.clients).toMatchObject([{ name: "Acme Inc", email: "ap@acme.com", status: "active" }]);
    db.tables.clients = []; db.tables.accounting_contacts[0].client_id = null;
    await applyAccounting(admin, books, batch({ invoices: [{ ...invoice, total: 120 }] }), NOW);
    expect(db.tables.clients).toHaveLength(0);
    expect(db.tables.invoices[0]).toMatchObject({ total: 120, client_id: null });
  });
  it("adds new clients in a single statement, so automations treat them as an import", async () => {
    const { db, admin } = setup();
    let inserts = 0;
    const from = db.from.bind(db);
    db.from = (t: string) => { const q = from(t); if (t === "clients") { const real = q.insert; q.insert = (v) => { inserts++; return real(v); }; } return q; };
    await applyAccounting(admin, books, batch({ contacts: [{ external_id: "c1", name: "A", email: null }, { external_id: "c2", name: "B", email: null }] }), NOW);
    expect(inserts).toBe(1);
    expect(db.tables.accounting_contacts.map((c) => c.client_id)).toEqual(db.tables.clients.map((c) => c.id));
  });
  it("running the same sync twice changes nothing", async () => {
    const { db, admin } = setup();
    await applyAccounting(admin, books, batch({ payments: [{ external_id: "pmt:1:1", invoice_external_id: "inv:1", amount: 10, paid_at: "2026-11-20", method: null }] }), NOW);
    const before = structuredClone(db.tables);
    const r = await applyAccounting(admin, books, batch({ payments: [{ external_id: "pmt:1:1", invoice_external_id: "inv:1", amount: 10, paid_at: "2026-11-20", method: null }] }), NOW);
    expect(r).toMatchObject({ added: 0, updated: 0, removed: 0 });
    expect(db.tables).toEqual(before);
  });
  it("keeps both invoices when a number is already used by one entered by hand", async () => {
    const { db, admin } = setup({ invoices: [{ id: "m", business_id: "b", number: "1001", integration_id: null, external_id: null }] });
    await applyAccounting(admin, books, batch(), NOW);
    expect(db.tables.invoices.map((i) => i.number)).toEqual(["1001", "1001 (QuickBooks)"]);
    const again = await applyAccounting(admin, books, batch(), NOW);
    expect(again.updated).toBe(0);
  });
  it("voids invoices and removes expenses deleted at the source, and re-splits edited payments", async () => {
    const { db, admin } = setup();
    const pay = (id: string) => ({ external_id: `pmt:9:${id}`, invoice_external_id: "inv:1", amount: 5, paid_at: "2026-11-20", method: null });
    await applyAccounting(admin, books, batch({ payments: [pay("1"), pay("2")] }), NOW);
    await applyAccounting(admin, books, batch({ full: false, invoices: [], expenses: [], payments: [pay("2")], removed: { invoices: ["inv:1"], payments: [], paymentPrefixes: ["pmt:9:"], expenses: ["pur:1"] } }), NOW);
    expect(db.tables.invoices[0].status).toBe("void");
    expect(db.tables.expenses).toHaveLength(0);
    expect(db.tables.payments.map((p) => p.external_id)).toEqual(["pmt:9:2"]);
  });
  it("a full read removes what no longer exists there, but leaves rows from before the window and from elsewhere", async () => {
    const { db, admin } = setup({ expenses: [
      { id: "old", business_id: "b", integration_id: "qb", external_id: "pur:old", date: "2024-01-01", amount: 1 },
      { id: "gone", business_id: "b", integration_id: "qb", external_id: "pur:gone", date: "2026-01-01", amount: 1 },
      { id: "mine", business_id: "b", integration_id: null, external_id: null, date: "2026-01-01", amount: 1 },
    ] });
    await applyAccounting(admin, books, batch(), NOW);
    expect(db.tables.expenses.map((e) => e.external_id)).toEqual(["pur:old", null, "pur:1"]);
  });
  it("adds the difference so monthly totals match the accounting service (payroll, journals, tax)", async () => {
    const { db, admin } = setup();
    await applyAccounting(admin, books, batch({ totals: { "2026-11": { revenue: 90, expenses: 1040 }, "2026-10": { revenue: 0, expenses: 0 } } }), NOW);
    const adj = () => db.tables.financial_records.filter((r) => String(r.external_id).startsWith("adj:")).map((r) => [r.external_id, r.amount]);
    expect(adj()).toEqual([["adj:revenue:2026-11", -10], ["adj:expense:2026-11", 1000]]);
    await applyAccounting(admin, books, batch({ totals: { "2026-11": { revenue: 100, expenses: 1040 } } }), NOW);
    expect(adj()).toEqual([["adj:expense:2026-11", 1000]]);
  });
  it("records cash and unpaid bills for the current month", async () => {
    const { db, admin } = setup();
    await applyAccounting(admin, books, batch(), NOW);
    expect(db.tables.financial_records).toMatchObject([{ kind: "cash_balance", period: "2026-12-01", amount: 500, external_id: "cash:books:2026-12" }, { kind: "accounts_payable", amount: 70, external_id: "ap:2026-12" }]);
  });
  it("refuses to mix currencies", async () => {
    const { db, admin } = setup();
    await expect(applyAccounting(admin, books, batch({ currency: "AUD" }), NOW)).rejects.toThrow(/AUD.*USD/);
    expect(db.tables.invoices ?? []).toHaveLength(0);
  });
  it("stops counting bank spending once the books are connected", async () => {
    const { db, admin } = setup({ expenses: [{ id: "x", business_id: "b", integration_id: "pl", external_id: "txn:1", date: "2026-11-06", amount: 40 }] });
    await applyAccounting(admin, books, batch(), NOW);
    expect(db.tables.integrations.find((i) => i.id === "pl")!.import_expenses).toBe(false);
    expect(db.tables.expenses.map((e) => e.external_id)).toEqual(["pur:1"]);
  });
});

const acct = (external_id: string, o = {}) => ({ external_id, institution_id: "ins", name: "Checking", mask: "1234", type: "depository", subtype: "checking", currency: "USD", current_balance: 1000, available_balance: 900, ...o });
const txn = (external_id: string, o = {}) => ({ external_id, account_external_id: "a1", date: "2026-12-10", name: "Figma", amount: 45, currency: "USD", category: "GENERAL_SERVICES", pending: false, pending_id: null as string | null, ...o });
const pull = (o: Partial<BankPull> = {}): BankPull => ({ accounts: [acct("a1")], changed: [], removed: [], cursor: "c", ready: true, ...o });

describe("bank sync", () => {
  it("records cash from bank accounts only, not credit cards or other currencies", async () => {
    const { db, admin } = setup();
    await applyBank(admin, bank, pull({ accounts: [acct("a1"), acct("cc", { type: "credit", current_balance: 300 }), acct("eur", { currency: "EUR" })] }), NOW);
    expect(db.tables.financial_records).toMatchObject([{ kind: "cash_balance", amount: 1000, external_id: "cash:bank:2026-12" }]);
  });
  it("turns settled spending into expenses, but not transfers, card payments, deposits or pending charges", async () => {
    const { db, admin } = setup();
    await applyBank(admin, bank, pull({ changed: [
      txn("t1"), txn("t2", { category: "TRANSFER_OUT" }), txn("t3", { category: "LOAN_PAYMENTS" }), txn("t4", { amount: -500, category: "INCOME" }), txn("t5", { pending: true }), txn("t6", { currency: "EUR" }),
    ] }), NOW);
    expect(db.tables.bank_transactions).toHaveLength(6);
    expect(db.tables.expenses).toMatchObject([{ external_id: "txn:t1", vendor: "Figma", amount: 45, source: "connected", integration_id: "pl" }]);
  });
  it("doesn't repeat an expense already entered by hand", async () => {
    const { db, admin } = setup({ expenses: [{ id: "m", business_id: "b", integration_id: null, date: "2026-12-09", amount: 45 }] });
    await applyBank(admin, bank, pull({ changed: [txn("t1"), txn("t2")] }), NOW);
    expect(db.tables.expenses).toHaveLength(2); // the manual one covers t1; t2 is a second, separate purchase
    await applyBank(admin, bank, pull({ changed: [txn("t1")] }), NOW);
    expect(db.tables.expenses).toHaveLength(2);
  });
  it("replaces a pending charge with the settled one and keeps the owner's choice", async () => {
    const { db, admin } = setup();
    await applyBank(admin, bank, pull({ changed: [txn("p1", { pending: true })] }), NOW);
    db.tables.bank_transactions[0].expense_override = "exclude";
    await applyBank(admin, bank, pull({ changed: [txn("t1", { pending_id: "p1" })], removed: ["p1"] }), NOW);
    expect(db.tables.bank_transactions).toMatchObject([{ external_id: "t1", expense_override: "exclude" }]);
    expect(db.tables.expenses ?? []).toHaveLength(0);
  });
  it("switching expense counting off and on removes and restores them, with the owner's choices", async () => {
    const { db, admin } = setup();
    await applyBank(admin, bank, pull({ changed: [txn("t1"), txn("t2", { category: "TRANSFER_OUT" })] }), NOW);
    db.tables.bank_transactions[1].expense_override = "include";
    await rebuildBankExpenses(admin, { ...bank, import_expenses: false });
    expect(db.tables.expenses).toHaveLength(0);
    await rebuildBankExpenses(admin, bank);
    expect(db.tables.expenses.map((e) => e.external_id).sort()).toEqual(["txn:t1", "txn:t2"]);
  });
  it("reconnecting the same bank keeps one copy of each account and transaction", async () => {
    const { db, admin } = setup();
    await applyBank(admin, bank, pull({ changed: [txn("t1"), txn("ancient", { date: "2024-01-01" })] }), NOW);
    await applyBank(admin, bank, pull({ accounts: [acct("new-a1")], changed: [txn("new-t1", { account_external_id: "new-a1" })] }), NOW);
    expect(db.tables.bank_accounts).toMatchObject([{ external_id: "new-a1" }]);
    expect(db.tables.bank_transactions.map((t) => t.external_id).sort()).toEqual(["ancient", "new-t1"]);
    expect(db.tables.expenses.map((e) => e.external_id).sort()).toEqual(["txn:ancient", "txn:new-t1"]);
  });
});

describe("disconnecting", () => {
  it("drops balances that would go stale, and everything only when asked", async () => {
    const { db, admin } = setup();
    await applyAccounting(admin, books, batch({ totals: { "2026-11": { revenue: 100, expenses: 50 } } }), NOW);
    await removeSyncedBalances(admin, "qb");
    expect(db.tables.financial_records.map((r) => r.kind)).toEqual(["expense"]);
    expect(db.tables.invoices).toHaveLength(1);
    await removeSyncedData(admin, "qb");
    expect([db.tables.invoices, db.tables.expenses, db.tables.financial_records].flat()).toHaveLength(0);
  });
});
