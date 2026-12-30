import "server-only";
import { createHash, createPublicKey, timingSafeEqual, verify, type JsonWebKey, type KeyObject } from "node:crypto";
import { ProviderError } from "./types";

/** Plaid: read-only balances and transactions. OwnerOS never asks for transfer, payment or full account-number access. */
const base = () => (process.env.PLAID_ENV === "production" ? "https://production.plaid.com" : "https://sandbox.plaid.com");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RECONNECT = ["ITEM_LOGIN_REQUIRED", "ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN", "ACCESS_NOT_GRANTED", "NO_ACCOUNTS", "USER_PERMISSION_REVOKED", "ITEM_LOCKED"];

export class PlaidError extends ProviderError {
  constructor(status: number, message: string, kind: ProviderError["kind"], public readonly code: string) { super(status, message, kind); }
}

export async function plaid<T>(path: string, body: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${base()}${path}`, {
        method: "POST", cache: "no-store", signal: AbortSignal.timeout(30_000), body: JSON.stringify(body),
        headers: { "Content-Type": "application/json", "PLAID-CLIENT-ID": process.env.PLAID_CLIENT_ID ?? "", "PLAID-SECRET": process.env.PLAID_SECRET ?? "" },
      });
    } catch {
      if (attempt < 2) { await sleep(500 * 2 ** attempt); continue; }
      throw new PlaidError(502, "Plaid couldn't be reached.", "outage", "NETWORK");
    }
    if (res.ok) return (await res.json()) as T;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(800 * 2 ** attempt); continue; }
    const e = (await res.json().catch(() => ({}))) as { error_code?: string; display_message?: string | null };
    const code = e.error_code ?? String(res.status);
    if (RECONNECT.includes(code)) throw new PlaidError(409, "Your bank needs you to sign in again. Reconnect it to keep syncing.", "auth", code);
    if (["INVALID_API_KEYS", "UNAUTHORIZED_ENVIRONMENT", "INVALID_PRODUCT", "PRODUCTS_NOT_SUPPORTED"].includes(code)) throw new PlaidError(502, `Plaid refused OwnerOS's own account settings (${code}). Check PLAID_CLIENT_ID, PLAID_SECRET and PLAID_ENV on the server.`, "other", code);
    if (res.status === 429) throw new PlaidError(429, "Plaid is rate limiting requests. OwnerOS will retry later.", "rate_limit", code);
    if (res.status >= 500 || /INSTITUTION_(DOWN|NOT_RESPONDING|NOT_AVAILABLE)/.test(code)) throw new PlaidError(502, "Your bank isn't responding right now. OwnerOS will retry later.", "outage", code);
    throw new PlaidError(502, e.display_message || `Plaid returned an error (${code}).`, "other", code);
  }
}

export interface BankAccountInput {
  external_id: string; institution_id: string | null; name: string; mask: string | null; type: string; subtype: string | null;
  currency: string | null; current_balance: number | null; available_balance: number | null;
}
export interface BankTransactionInput {
  external_id: string; account_external_id: string; date: string; name: string; amount: number; currency: string | null;
  category: string | null; pending: boolean; pending_id: string | null;
}
export interface BankPull { accounts: BankAccountInput[]; changed: BankTransactionInput[]; removed: string[]; cursor: string; ready: boolean }

interface PlaidTxn {
  transaction_id: string; account_id: string; date: string; name?: string; merchant_name?: string | null; amount: number;
  iso_currency_code: string | null; pending: boolean; pending_transaction_id: string | null; personal_finance_category?: { primary?: string } | null;
}
interface PlaidAccounts {
  item: { institution_id?: string | null };
  accounts: { account_id: string; name: string; mask: string | null; type: string; subtype: string | null; balances: { current: number | null; available: number | null; iso_currency_code: string | null } }[];
}

export async function plaidAccounts(token: string): Promise<BankAccountInput[]> {
  const r = await plaid<PlaidAccounts>("/accounts/get", { access_token: token });
  return r.accounts.map((a) => ({
    external_id: a.account_id, institution_id: r.item.institution_id ?? null, name: a.name, mask: a.mask, type: a.type, subtype: a.subtype,
    currency: a.balances.iso_currency_code, current_balance: a.balances.current, available_balance: a.balances.available,
  }));
}

/** Everything that changed since the saved position. Nothing is returned until all pages are read, so a half-read feed is never stored. */
export async function pullPlaid(token: string, saved: Record<string, unknown>): Promise<BankPull> {
  const start = typeof saved.cursor === "string" && saved.cursor ? saved.cursor : undefined;
  const accounts = await plaidAccounts(token);
  for (let attempt = 0; ; attempt++) {
    const changed = new Map<string, BankTransactionInput>();
    const removed = new Set<string>();
    let cursor = start, ready = true;
    try {
      for (;;) {
        const r = await plaid<{ added: PlaidTxn[]; modified: PlaidTxn[]; removed: { transaction_id: string }[]; next_cursor: string; has_more: boolean; transactions_update_status?: string }>(
          "/transactions/sync", { access_token: token, count: 500, ...(cursor ? { cursor } : {}) });
        for (const t of [...r.added, ...r.modified]) {
          removed.delete(t.transaction_id);
          changed.set(t.transaction_id, {
            external_id: t.transaction_id, account_external_id: t.account_id, date: t.date, name: (t.merchant_name || t.name || "Transaction").slice(0, 300), amount: t.amount,
            currency: t.iso_currency_code, category: t.personal_finance_category?.primary ?? null, pending: t.pending, pending_id: t.pending_transaction_id,
          });
        }
        for (const t of r.removed) { changed.delete(t.transaction_id); removed.add(t.transaction_id); }
        cursor = r.next_cursor || cursor;
        ready = r.transactions_update_status !== "NOT_READY";
        if (!r.has_more) return { accounts, changed: [...changed.values()], removed: [...removed], cursor: cursor ?? "", ready };
      }
    } catch (e) {
      if (e instanceof PlaidError && e.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < 3) continue;
      throw e;
    }
  }
}

/* ------------------------------ Spending rules ------------------------------ */

/** Money that only changes place (or pays down debt already counted as spending) isn't an expense. */
const NOT_SPENDING = ["INCOME", "TRANSFER_IN", "TRANSFER_OUT", "LOAN_PAYMENTS", "LOAN_DISBURSEMENTS"];

export function isSpending(t: { amount: number; pending: boolean; currency: string | null; category: string | null; expense_override?: string | null }, businessCurrency: string) {
  if (t.pending || t.amount <= 0 || (t.currency && t.currency !== businessCurrency)) return false;
  if (t.expense_override) return t.expense_override === "include";
  return !NOT_SPENDING.includes(t.category ?? "");
}

const CATEGORIES: Record<string, string> = {
  TRAVEL: "Travel", TRANSPORTATION: "Travel", FOOD_AND_DRINK: "Meals", RENT_AND_UTILITIES: "Utilities", GOVERNMENT_AND_NON_PROFIT: "Taxes & fees", BANK_FEES: "Taxes & fees",
};
export const bankExpenseCategory = (c: string | null) => CATEGORIES[c ?? ""] ?? "Other";

/* --------------------------------- Webhooks --------------------------------- */

const keys = new Map<string, KeyObject>();
async function webhookKey(kid: string) {
  const known = keys.get(kid);
  if (known) return known;
  const { key } = await plaid<{ key: JsonWebKey & { expired_at?: number | null } }>("/webhook_verification_key/get", { key_id: kid });
  if (key.expired_at) return null;
  const k = createPublicKey({ key: { kty: key.kty, crv: key.crv, x: key.x, y: key.y }, format: "jwk" });
  keys.set(kid, k);
  return k;
}

/** Checks Plaid's signature, that the message is under five minutes old, and that the body wasn't altered. */
export async function verifyPlaidWebhook(rawBody: string, jwt: string | null): Promise<boolean> {
  try {
    const [h, p, s] = (jwt ?? "").split(".");
    if (!h || !p || !s) return false;
    const head = JSON.parse(Buffer.from(h, "base64url").toString()) as { alg?: string; kid?: string };
    if (head.alg !== "ES256" || !head.kid || head.kid.length > 100) return false;
    const key = await webhookKey(head.kid);
    if (!key || !verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))) return false;
    const claims = JSON.parse(Buffer.from(p, "base64url").toString()) as { iat?: number; request_body_sha256?: string };
    if (!claims.iat || Math.abs(Date.now() / 1000 - claims.iat) > 300) return false;
    const want = Buffer.from(claims.request_body_sha256 ?? "", "utf8"), got = Buffer.from(createHash("sha256").update(rawBody).digest("hex"), "utf8");
    return want.length === got.length && timingSafeEqual(want, got);
  } catch {
    return false;
  }
}
