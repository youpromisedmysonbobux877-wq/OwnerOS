import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isSpending, bankExpenseCategory, pullPlaid, verifyPlaidWebhook } from "@/lib/server/connectors/plaid";

beforeEach(() => { vi.stubEnv("PLAID_CLIENT_ID", "id"); vi.stubEnv("PLAID_SECRET", "sec"); vi.stubEnv("PLAID_ENV", "sandbox"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const t = (id: string, o = {}) => ({ transaction_id: id, account_id: "a", date: "2026-12-01", authorized_date: null, name: "RAW NAME", merchant_name: "Figma", amount: 10, iso_currency_code: "USD", pending: false, pending_transaction_id: null, personal_finance_category: { primary: "GENERAL_SERVICES" }, ...o });
function mock(handler: (path: string, body: Record<string, unknown>) => { status?: number; body: unknown }) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); calls.push({ url, body });
    const r = handler(new URL(url).pathname, body);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return calls;
}
const accounts = { item: { institution_id: "ins" }, accounts: [{ account_id: "a", name: "Checking", mask: "1", type: "depository", subtype: "checking", balances: { current: 5, available: 4, iso_currency_code: "USD" } }] };

describe("Plaid transactions", () => {
  it("reads every page from the saved position and prefers the merchant's name", async () => {
    const calls = mock((p, b) => p === "/accounts/get" ? { body: accounts } : { body: b.cursor === "c0"
      ? { added: [t("1")], modified: [], removed: [], next_cursor: "c1", has_more: true, transactions_update_status: "HISTORICAL_UPDATE_COMPLETE" }
      : { added: [], modified: [t("2", { merchant_name: null })], removed: [{ transaction_id: "3" }], next_cursor: "c2", has_more: false, transactions_update_status: "HISTORICAL_UPDATE_COMPLETE" } });
    const r = await pullPlaid("access", { cursor: "c0" });
    expect(r).toMatchObject({ cursor: "c2", ready: true, removed: ["3"], accounts: [{ external_id: "a", institution_id: "ins", current_balance: 5 }] });
    expect(r.changed.map((x) => [x.external_id, x.name])).toEqual([["1", "Figma"], ["2", "RAW NAME"]]);
    expect(calls[0].url).toContain("https://sandbox.plaid.com/");
  });
  it("starts the whole read again when data changes midway", async () => {
    let n = 0;
    mock((p) => p === "/accounts/get" ? { body: accounts } : ++n === 1 ? { body: { added: [t("1")], modified: [], removed: [], next_cursor: "x", has_more: true } }
      : n === 2 ? { status: 400, body: { error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" } }
      : { body: { added: [t("1")], modified: [], removed: [], next_cursor: "y", has_more: false } });
    const r = await pullPlaid("access", {});
    expect(r.changed).toHaveLength(1);
    expect(r.cursor).toBe("y");
  });
  it("asks for a reconnect when the bank wants a new sign-in", async () => {
    mock(() => ({ status: 400, body: { error_code: "ITEM_LOGIN_REQUIRED" } }));
    await expect(pullPlaid("access", {})).rejects.toMatchObject({ kind: "auth" });
  });
  it("says so while the bank is still preparing history", async () => {
    mock((p) => p === "/accounts/get" ? { body: accounts } : { body: { added: [], modified: [], removed: [], next_cursor: "", has_more: false, transactions_update_status: "NOT_READY" } });
    expect((await pullPlaid("access", {})).ready).toBe(false);
  });
});

describe("what counts as spending", () => {
  it("leaves out money moving between accounts", () => {
    const s = { amount: 10, pending: false, currency: "USD", category: "RENT_AND_UTILITIES", expense_override: null };
    expect(isSpending(s, "USD")).toBe(true);
    for (const category of ["TRANSFER_OUT", "LOAN_PAYMENTS", "INCOME", "TRANSFER_IN"]) expect(isSpending({ ...s, category }, "USD")).toBe(false);
    expect(isSpending({ ...s, category: "TRANSFER_OUT", expense_override: "include" }, "USD")).toBe(true);
    expect(isSpending({ ...s, expense_override: "exclude" }, "USD")).toBe(false);
    expect(isSpending({ ...s, amount: -10, expense_override: "include" }, "USD")).toBe(false);
  });
  it("files spending under OwnerOS categories", () => {
    expect(bankExpenseCategory("TRAVEL")).toBe("Travel");
    expect(bankExpenseCategory("SOMETHING_NEW")).toBe("Other");
  });
});

describe("Plaid webhooks", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const token = (body: string, o: { alg?: string; iat?: number; kid?: string } = {}) => {
    const head = `${b64({ alg: o.alg ?? "ES256", kid: o.kid ?? "k1" })}.${b64({ iat: o.iat ?? Math.floor(Date.now() / 1000), request_body_sha256: createHash("sha256").update(body).digest("hex") })}`;
    return `${head}.${sign("sha256", Buffer.from(head), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  };
  beforeEach(() => { mock(() => ({ body: { key: { ...publicKey.export({ format: "jwk" }), kid: "k1", expired_at: null } } })); });
  it("accepts a genuine message and refuses anything altered, old or unsigned", async () => {
    const body = '{"item_id":"i"}';
    expect(await verifyPlaidWebhook(body, token(body))).toBe(true);
    expect(await verifyPlaidWebhook(body + " ", token(body))).toBe(false);
    expect(await verifyPlaidWebhook(body, token(body, { iat: Math.floor(Date.now() / 1000) - 400 }))).toBe(false);
    expect(await verifyPlaidWebhook(body, token(body, { alg: "none" }))).toBe(false);
    expect(await verifyPlaidWebhook(body, token(body).slice(0, -4) + "AAAA")).toBe(false);
    expect(await verifyPlaidWebhook(body, null)).toBe(false);
  });
});
