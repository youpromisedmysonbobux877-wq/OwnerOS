import { afterEach, describe, expect, it, vi } from "vitest";
import { mapQboExpense, mapQboInvoice, mapQboPayment, parseQboProfitAndLoss, pullQuickbooks } from "@/lib/server/connectors/quickbooks";
import { mapXeroInvoice, mapXeroBill, parseXeroBankSummary, parseXeroProfitAndLoss, pickXeroTenant, pullXero, xeroDate } from "@/lib/server/connectors/xero";

const NOW = new Date("2026-12-30T10:00:00Z");

function mockFetch(handler: (url: string, init?: RequestInit) => unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: decodeURIComponent(url).replace(/\+/g, " "), init });
    return new Response(JSON.stringify(handler(calls.at(-1)!.url, init) ?? {}), { status: 200 });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("QuickBooks mapping", () => {
  const inv = {
    Id: "12", DocNumber: "1037", TxnDate: "2026-11-01", DueDate: "2026-12-01", TotalAmt: 110, Balance: 60,
    CustomerRef: { value: "c9", name: "Acme" }, BillEmail: { Address: "ap@acme.com" }, TxnTaxDetail: { TotalTax: 10 },
    Line: [{ Amount: 100, Description: "Design", DetailType: "SalesItemLineDetail", SalesItemLineDetail: { Qty: 2, UnitPrice: 50 } }, { Amount: 100, DetailType: "SubTotalLineDetail" }],
  };
  it("maps a partly paid invoice with its tax", () => {
    expect(mapQboInvoice(inv)).toEqual({
      external_id: "inv:12", contact_id: "c9", number: "1037", issue_date: "2026-11-01", due_date: "2026-12-01", status: "partial",
      items: [{ description: "Design", quantity: 2, unit_price: 50 }], tax_rate: 10, total: 110, amount_paid: 50, notes: null,
    });
  });
  it("converts foreign currency invoices to the company's own currency", () => {
    const m = mapQboInvoice({ ...inv, ExchangeRate: 1.5 });
    expect(m).toMatchObject({ total: 165, amount_paid: 75 });
    expect(m.items[0].unit_price).toBe(75);
  });
  it("recognises voided invoices and never puts the due date before the issue date", () => {
    expect(mapQboInvoice({ ...inv, TotalAmt: 0, Balance: 0, PrivateNote: "Voided", DueDate: "2026-10-01" })).toMatchObject({ status: "void", due_date: "2026-11-01" });
  });
  it("splits one payment across the invoices it covers", () => {
    expect(mapQboPayment({ Id: "7", TxnDate: "2026-11-20", TotalAmt: 80, PaymentMethodRef: { name: "Check" }, Line: [
      { Amount: 50, LinkedTxn: [{ TxnId: "12", TxnType: "Invoice" }] }, { Amount: 30, LinkedTxn: [{ TxnId: "13", TxnType: "Invoice" }] }, { Amount: 5, LinkedTxn: [{ TxnId: "2", TxnType: "CreditMemo" }] },
    ] })).toEqual([
      { external_id: "pmt:7:12", invoice_external_id: "inv:12", amount: 50, paid_at: "2026-11-20", method: "Check" },
      { external_id: "pmt:7:13", invoice_external_id: "inv:13", amount: 30, paid_at: "2026-11-20", method: "Check" },
    ]);
  });
  it("counts only real expense lines, not loan payments or owner draws", () => {
    const accounts = new Map([["1", { name: "Software", type: "Expense" }], ["2", { name: "Bank loan", type: "Long Term Liability" }]]);
    const p = { Id: "5", TxnDate: "2026-12-02", EntityRef: { name: "Vendor" }, Line: [
      { Amount: 40, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: "1" } } },
      { Amount: 500, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: { value: "2" } } },
    ] };
    expect(mapQboExpense(p, "pur", accounts)).toMatchObject({ external_id: "pur:5", amount: 40, category: "Software", vendor: "Vendor" });
    expect(mapQboExpense({ ...p, Line: [p.Line[1]] }, "pur", accounts)).toBeNull();
    expect(mapQboExpense({ ...p, Credit: true }, "pur", accounts)).toBeNull(); // a card refund
  });
  it("reads monthly totals from Profit and Loss", () => {
    const col = (d: string) => ({ ColType: "Money", MetaData: [{ Name: "StartDate", Value: d }] });
    const sec = (group: string, ...v: string[]) => ({ group, Summary: { ColData: [{ value: group }, ...v.map((value) => ({ value }))] } });
    expect(parseQboProfitAndLoss({
      Columns: { Column: [{ ColType: "Account" }, col("2026-11-01"), col("2026-12-01"), { ColType: "Money", MetaData: [{ Name: "ColKey", Value: "total" }] }] },
      Rows: { Row: [sec("Income", "1000.00", "", "1000.00"), sec("COGS", "100", "10", "110"), sec("GrossProfit", "900", "", ""), sec("Expenses", "200", "50", "250"), sec("OtherIncome", "5", "", "5"), sec("NetIncome", "705", "-60", "")] },
    })).toEqual({ "2026-11": { revenue: 1005, expenses: 300 }, "2026-12": { revenue: 0, expenses: 60 } });
  });
});

describe("QuickBooks sync", () => {
  const base = (url: string) => {
    if (url.includes("from Preferences")) return { QueryResponse: { Preferences: [{ CurrencyPrefs: { HomeCurrency: { value: "USD" } } }] } };
    if (url.includes("from Account ")) return { QueryResponse: { Account: [{ Id: "1", Name: "Checking", AccountType: "Bank", CurrentBalance: 900, Active: true }, { Id: "2", Name: "Euro", AccountType: "Bank", CurrentBalance: 50, Active: true, CurrencyRef: { value: "EUR" } }] } };
    if (url.includes("from Bill where Balance")) return { QueryResponse: { Bill: [{ Id: "1", Balance: 70 }, { Id: "2", Balance: 30 }] } };
    return null;
  };
  it("first sync reads two years plus older unpaid invoices, and cash and payables", async () => {
    const calls = mockFetch((u) => base(u) ?? { QueryResponse: {} });
    const { batch, cursor } = await pullQuickbooks("tok", "realm1", {}, NOW);
    expect(batch).toMatchObject({ full: true, windowStart: "2025-01-01", currency: "USD", cash: 900, payable: 100 });
    expect(calls.some((c) => c.url.includes("from Invoice where TxnDate >= '2025-01-01'"))).toBe(true);
    expect(calls.some((c) => c.url.includes("from Invoice where Balance > '0'"))).toBe(true);
    expect(cursor.since).toBe("2026-12-30T09:55:00.000Z");
  });
  it("later syncs ask only for changes, including deletions", async () => {
    const calls = mockFetch((u) => base(u) ?? (u.includes("/cdc?") ? { CDCResponse: [{ QueryResponse: [
      { Invoice: [{ Id: "3", status: "Deleted" }, { Id: "4", TxnDate: "2026-12-01", TotalAmt: 10, Balance: 10, Line: [] }] }, { Payment: [{ Id: "8", status: "Deleted" }] }, { Purchase: [{ Id: "9", status: "Deleted" }] },
    ] }] } : {}));
    const { batch } = await pullQuickbooks("tok", "realm1", { since: "2026-12-29T10:00:00.000Z", pl: { "2026-11": { revenue: 1, expenses: 1 } } }, NOW);
    expect(batch.full).toBe(false);
    expect(batch.invoices.map((i) => i.external_id)).toEqual(["inv:4"]);
    expect(batch.removed).toEqual({ invoices: ["inv:3"], payments: [], paymentPrefixes: ["pmt:8:"], expenses: ["pur:9"] });
    expect(calls.some((c) => c.url.includes("from Invoice"))).toBe(false);
  });
  it("starts over when the last sync is older than QuickBooks keeps changes for", async () => {
    const calls = mockFetch((u) => base(u) ?? { QueryResponse: {} });
    expect((await pullQuickbooks("tok", "r", { since: "2026-11-01T00:00:00.000Z" }, NOW)).batch.full).toBe(true);
    expect(calls.some((c) => c.url.includes("/cdc?"))).toBe(false);
  });
  it("reads every page of a long list", async () => {
    mockFetch((u) => base(u) ?? (u.includes("from Purchase") && u.includes("STARTPOSITION 1 ")
      ? { QueryResponse: { Purchase: Array.from({ length: 1000 }, (_, i) => ({ Id: `${i}`, TxnDate: "2026-01-01", Line: [{ Amount: 1, DetailType: "ItemBasedExpenseLineDetail", ItemBasedExpenseLineDetail: {} }] })) } }
      : u.includes("from Purchase") ? { QueryResponse: { Purchase: [{ Id: "last", TxnDate: "2026-01-01", Line: [{ Amount: 1, DetailType: "ItemBasedExpenseLineDetail", ItemBasedExpenseLineDetail: {} }] }] } } : { QueryResponse: {} }));
    expect((await pullQuickbooks("tok", "r", {}, NOW)).batch.expenses).toHaveLength(1001);
  });
});

describe("Xero mapping", () => {
  const inv = { InvoiceID: "i1", Type: "ACCREC", InvoiceNumber: "INV-1", DateString: "2026-11-01T00:00:00", DueDateString: "2026-12-01T00:00:00", Status: "AUTHORISED", LineAmountTypes: "Inclusive", Total: 110, TotalTax: 10, AmountDue: 110, Contact: { ContactID: "c1", Name: "Acme" }, LineItems: [{ Description: "Work", Quantity: 1, UnitAmount: 110, LineAmount: 110, TaxAmount: 10 }] };
  it("maps invoices, removing tax that is already inside line prices", () => {
    expect(mapXeroInvoice(inv)).toMatchObject({ external_id: "inv:i1", number: "INV-1", status: "sent", total: 110, amount_paid: 0, tax_rate: 10, items: [{ description: "Work", quantity: 1, unit_price: 100 }] });
    expect(mapXeroInvoice({ ...inv, Status: "PAID", AmountDue: 0 })).toMatchObject({ status: "paid", amount_paid: 110 });
    expect(mapXeroInvoice({ ...inv, Status: "SUBMITTED" }).status).toBe("draft");
    expect(mapXeroInvoice({ ...inv, Status: "VOIDED" }).status).toBe("void");
  });
  it("divides by Xero's rate to get the organisation's own currency", () => {
    expect(mapXeroInvoice({ ...inv, CurrencyRate: 2 })).toMatchObject({ total: 55 });
  });
  it("counts only approved bills, and only their expense lines", () => {
    const accounts = new Map([["400", { name: "Advertising", type: "EXPENSE" }], ["800", { name: "Loan", type: "LIABILITY" }]]);
    const bill = { ...inv, Type: "ACCPAY", LineAmountTypes: "Exclusive", LineItems: [{ AccountCode: "400", LineAmount: 80, TaxAmount: 8 }, { AccountCode: "800", LineAmount: 20 }] };
    expect(mapXeroBill(bill, accounts)).toMatchObject({ external_id: "bill:i1", amount: 80, category: "Advertising", vendor: "Acme" });
    expect(mapXeroBill({ ...bill, Status: "DRAFT" }, accounts)).toBeNull();
  });
  it("reads both of Xero's date formats", () => {
    expect(xeroDate("2026-02-15T00:00:00", undefined)).toBe("2026-02-15");
    expect(xeroDate(undefined, "/Date(1518652800000+0000)/")).toBe("2018-02-15");
  });
  it("reads Profit and Loss and Bank Summary reports", () => {
    const cells = (...v: string[]) => v.map((Value) => ({ Value }));
    const section = (Title: string, total: string) => ({ RowType: "Section", Title, Rows: [{ RowType: "Row", Cells: cells("x", total) }, { RowType: "SummaryRow", Cells: cells(`Total ${Title}`, total) }] });
    expect(parseXeroProfitAndLoss({ Reports: [{ Rows: [{ RowType: "Header", Cells: cells("", "30 Nov 26") }, section("Income", "1000.00"), section("Less Cost of Sales", "200"), { RowType: "Section", Title: "", Rows: [{ RowType: "Row", Cells: cells("Gross Profit", "800") }] }, section("Plus Other Income", "10"), section("Less Operating Expenses", "300")] }] })).toEqual({ revenue: 1010, expenses: 500 });
    expect(parseXeroBankSummary({ Reports: [{ Rows: [{ RowType: "Header", Cells: cells("Bank Accounts", "Opening Balance", "Cash Received", "Cash Spent", "Closing Balance") }, { RowType: "Section", Rows: [{ RowType: "Row", Cells: cells("A", "0", "0", "0", "150.5") }, { RowType: "Row", Cells: cells("B", "0", "0", "0", "-50") }, { RowType: "SummaryRow", Cells: cells("Total", "0", "0", "0", "100.5") }] }] }] })).toBe(100.5);
    expect(parseXeroBankSummary({ Reports: [{ Rows: [] }] })).toBeNull();
  });
  it("picks the organisation that was just authorised", () => {
    const t = (tenantId: string, authEventId: string, updatedDateUtc: string) => ({ id: `conn-${tenantId}`, tenantId, tenantName: tenantId, tenantType: "ORGANISATION", authEventId, updatedDateUtc });
    const jwt = `x.${Buffer.from(JSON.stringify({ authentication_event_id: "e1" })).toString("base64url")}.y`;
    const list = [t("old", "e0", "2026-12-30T00:00:00"), t("new", "e1", "2026-01-01T00:00:00")];
    expect(pickXeroTenant(list, jwt)?.tenantId).toBe("new");
    expect(pickXeroTenant(list, "opaque")?.tenantId).toBe("old");
    expect(pickXeroTenant([], jwt)).toBeNull();
  });
});

describe("Xero sync", () => {
  const handler = (u: string) => {
    if (u.endsWith("/Organisation")) return { Organisations: [{ BaseCurrency: "USD" }] };
    if (u.endsWith("/Accounts")) return { Accounts: [{ Code: "400", Name: "Ads", Class: "EXPENSE" }] };
    if (u.includes("Type==\"ACCPAY\"")) return { Invoices: [{ InvoiceID: "b", AmountDue: 40 }] };
    return {};
  };
  it("sends the organisation id and fetches two years of monthly totals first", async () => {
    const calls = mockFetch(handler);
    const { batch, cursor } = await pullXero("tok", "tenant1", {}, NOW);
    expect(calls.every((c) => (c.init?.headers as Record<string, string>)["Xero-Tenant-Id"] === "tenant1")).toBe(true);
    expect(calls.filter((c) => c.url.includes("ProfitAndLoss"))).toHaveLength(24);
    expect(batch).toMatchObject({ full: true, currency: "USD", payable: 40 });
    expect(Object.keys(cursor.pl as object)).toHaveLength(24);
  });
  it("later syncs send If-Modified-Since and refresh only recent months and months that changed", async () => {
    const calls = mockFetch((u) => u.includes("/Invoices?") && !u.includes("where") ? { Invoices: [
      { InvoiceID: "a", Type: "ACCREC", Status: "AUTHORISED", DateString: "2026-03-05T00:00:00", Total: 5, AmountDue: 5 }, { InvoiceID: "z", Type: "ACCREC", Status: "DELETED" }] }
      : u.includes("/Payments?") ? { Payments: [{ PaymentID: "p", Status: "DELETED", PaymentType: "ACCRECPAYMENT" }] } : handler(u));
    const pl = Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`, { revenue: 0, expenses: 0 }]));
    const { batch } = await pullXero("tok", "t", { since: "2026-12-29T10:00:00.000Z", pl, plFullAt: "2026-12-28T00:00:00.000Z" }, NOW);
    expect(calls.find((c) => c.url.includes("/Payments?"))!.init!.headers).toMatchObject({ "If-Modified-Since": "2026-12-29T10:00:00" });
    expect(calls.filter((c) => c.url.includes("ProfitAndLoss")).map((c) => /fromDate=([\d-]+)/.exec(c.url)![1]).sort()).toEqual(["2026-03-01", "2026-10-01", "2026-11-01", "2026-12-01"]);
    expect(batch.removed).toMatchObject({ invoices: ["inv:z"], payments: ["pmt:p"] });
  });
});
