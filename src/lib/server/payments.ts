import "server-only";
import type { InvoiceItem } from "../types";
import { exactMoney } from "../utils";
import { adminClient, HttpError } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";
import { checkStripeKey, fromMinor, stripe, StripeError, toMinor, verifyStripeEvent, STRIPE_VERSION, type CheckoutSession } from "./stripe";

/**
 * Online invoice payments. Each business connects its own Stripe account with a limited key, so clients pay the
 * business directly and OwnerOS never holds money. A payment is recorded only after Stripe confirms it, by webhook,
 * when the client returns to the pay page, or in the daily check; record_checkout_payment() makes that happen once.
 */
const EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.async_payment_failed", "checkout.session.expired", "charge.refunded"];
const TOKEN = /^[0-9a-f]{64}$/;
const HALF_HOUR = 30 * 60;
/** A bank payment that hasn't settled by now isn't going to; let the client try again. */
const PROCESSING_DAYS = 14;
const nowIso = () => new Date().toISOString();

interface Account { id: string; business_id: string; status: string; livemode: boolean; webhook_id: string | null }
interface Checkout { id: string; business_id: string; invoice_id: string; stripe_session_id: string; url: string | null; amount: number; currency: string; status: string; expires_at: string; updated_at: string }

export function missingPaymentEnv(): string[] {
  return ["TOKEN_ENCRYPTION_KEY", "SUPABASE_SERVICE_ROLE_KEY"].filter((n) => !process.env[n]);
}

/* Connecting ---------------------------------------------------------------- */

export async function getAccount(businessId: string): Promise<(Account & { key_hint: string | null; last_error: string | null; created_at: string }) | null> {
  const { data, error } = await adminClient().from("payment_accounts").select("*").eq("business_id", businessId).maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

async function accountKey(accountId: string): Promise<string> {
  const { data } = await adminClient().from("payment_account_secrets").select("api_key_encrypted").eq("account_id", accountId).maybeSingle();
  if (!data) throw new HttpError(409, "Stripe isn't connected.");
  return decryptSecret(data.api_key_encrypted);
}

function permissionHint(e: unknown, permission: string): never {
  if (e instanceof StripeError && e.stripeStatus === 401) throw new HttpError(502, "Stripe didn't accept that key. Copy it again, or create a new one.");
  if (e instanceof StripeError && e.stripeStatus === 403) throw new HttpError(502, `That key is missing a permission. In Stripe, edit the key and set ${permission} to Write.`);
  if (e instanceof StripeError) throw new HttpError(502, `Stripe said: ${e.message}`);
  throw e;
}

/** Saves a Stripe key only after proving it can create a checkout (opened and closed right away; nothing is charged). */
export async function connectStripe(businessId: string, currency: string, rawKey: string, origin: string) {
  const { key, livemode, hint } = checkStripeKey(rawKey);
  try {
    const trial = await stripe<CheckoutSession>(key, "POST", "/v1/checkout/sessions", {
      mode: "payment", success_url: origin, cancel_url: origin,
      line_items: [{ quantity: 1, price_data: { currency: currency.trim().toLowerCase(), unit_amount: toMinor(100, currency), product_data: { name: "OwnerOS connection check (not charged)" } } }],
    });
    await stripe(key, "POST", `/v1/checkout/sessions/${trial.id}/expire`);
  } catch (e) { permissionHint(e, "Checkout Sessions"); }

  const existing = await getAccount(businessId);
  const accountId = existing?.id ?? crypto.randomUUID();
  let hook: { id: string; secret: string } | null = null;
  // Stripe only delivers to public HTTPS addresses. Without one, the return page and daily check confirm payments.
  if (origin.startsWith("https://")) {
    try {
      hook = await stripe(key, "POST", "/v1/webhook_endpoints", { url: `${origin}/api/payments/webhook/${accountId}`, enabled_events: EVENTS, api_version: STRIPE_VERSION, description: "OwnerOS invoice payments" });
    } catch (e) { permissionHint(e, "Webhook Endpoints"); }
  }
  if (existing) await releaseStripe(existing);

  const admin = adminClient();
  const { error } = await admin.from("payment_accounts").upsert({ id: accountId, business_id: businessId, status: "connected", livemode, key_hint: hint, webhook_id: hook?.id ?? null, last_error: null, updated_at: nowIso() });
  const { error: secretError } = error ? { error } : await admin.from("payment_account_secrets").upsert({ account_id: accountId, business_id: businessId, api_key_encrypted: encryptSecret(key), webhook_secret_encrypted: hook ? encryptSecret(hook.secret) : null });
  if (secretError) {
    if (hook) await stripe(key, "DELETE", `/v1/webhook_endpoints/${hook.id}`).catch(() => undefined);
    throw new HttpError(500, "Couldn't store the connection securely.");
  }
}

/** Closes open checkouts and removes our webhook at Stripe. Best effort: the key may already be revoked. */
async function releaseStripe(account: Account) {
  const key = await accountKey(account.id).catch(() => null);
  if (!key) return;
  for (const c of await openCheckouts({ businessId: account.business_id })) {
    if (c.status === "open") await closeCheckout(key, c).catch(() => undefined);
  }
  if (account.webhook_id) await stripe(key, "DELETE", `/v1/webhook_endpoints/${account.webhook_id}`).catch(() => undefined);
}

export async function disconnectStripe(businessId: string) {
  const account = await getAccount(businessId);
  if (!account) return;
  await releaseStripe(account);
  const { error } = await adminClient().from("payment_accounts").delete().eq("id", account.id);
  if (error) throw new HttpError(500, "Couldn't disconnect. Try again.");
}

/** A revoked key hides every Pay button until the owner reconnects, instead of failing in front of clients. */
async function noteKeyFailure(accountId: string, e: unknown) {
  if (e instanceof StripeError && (e.stripeStatus === 401 || e.stripeStatus === 403)) {
    await adminClient().from("payment_accounts").update({ status: "error", last_error: "Stripe no longer accepts the saved key. Connect again with a new one.", updated_at: nowIso() }).eq("id", accountId);
  }
}

/* Confirming ---------------------------------------------------------------- */

/** Brings one checkout in line with what Stripe reports. Returns its status afterwards. */
async function applySession(row: Checkout, s: CheckoutSession): Promise<string> {
  const admin = adminClient();
  if (s.payment_status === "paid") {
    const { error } = await admin.rpc("record_checkout_payment", { p_session: s.id, p_amount: fromMinor(s.amount_total ?? 0, s.currency ?? row.currency), p_payment_intent: s.payment_intent });
    if (error) throw new Error(`Couldn't record a confirmed payment: ${error.message}`);
    return "paid";
  }
  const next = s.status === "complete" ? "processing" : s.status === "expired" ? "expired" : "open";
  // Only an open checkout moves here, so a failed bank payment (still "complete, unpaid" at Stripe) stays failed.
  if (row.status !== "open" || next === "open") return row.status;
  await admin.from("invoice_checkouts").update({ status: next, updated_at: nowIso() }).eq("id", row.id).eq("status", "open");
  return next;
}

async function syncCheckout(key: string, row: Checkout): Promise<string> {
  try {
    return await applySession(row, await stripe<CheckoutSession>(key, "GET", `/v1/checkout/sessions/${row.stripe_session_id}`));
  } catch (e) {
    // The checkout belongs to a Stripe account that was replaced since.
    if (e instanceof StripeError && e.code === "resource_missing") {
      await adminClient().from("invoice_checkouts").update({ status: "expired", updated_at: nowIso() }).eq("id", row.id).in("status", ["open", "processing"]);
      return "expired";
    }
    throw e;
  }
}

async function closeCheckout(key: string, row: Checkout): Promise<string> {
  try {
    return await applySession(row, await stripe<CheckoutSession>(key, "POST", `/v1/checkout/sessions/${row.stripe_session_id}/expire`));
  } catch (e) {
    if (e instanceof StripeError && (e.stripeStatus === 400 || e.stripeStatus === 404)) return syncCheckout(key, row); // it finished in the meantime
    throw e;
  }
}

async function openCheckouts(by: { businessId?: string; invoiceId?: string }): Promise<Checkout[]> {
  const since = new Date(Date.now() - PROCESSING_DAYS * 86400_000).toISOString();
  let q = adminClient().from("invoice_checkouts").select("*").or(`status.eq.open,and(status.eq.processing,updated_at.gt.${since})`).order("created_at");
  if (by.businessId) q = q.eq("business_id", by.businessId);
  if (by.invoiceId) q = q.eq("invoice_id", by.invoiceId);
  const { data, error } = await q.limit(1000);
  if (error) throw new Error(error.message);
  return data as Checkout[];
}

/** Daily safety net: asks Stripe about every unfinished checkout, in case a webhook never arrived. */
export async function reconcileCheckouts(deadline = Date.now() + 25_000) {
  const keys = new Map<string, { id: string; key: string } | null>();
  let checked = 0;
  for (const row of await openCheckouts({})) {
    if (Date.now() > deadline) break;
    if (!keys.has(row.business_id)) {
      const a = await getAccount(row.business_id);
      keys.set(row.business_id, a?.status === "connected" ? { id: a.id, key: await accountKey(a.id) } : null);
    }
    const k = keys.get(row.business_id);
    if (!k) continue;
    try { await syncCheckout(k.key, row); checked++; } catch (e) { await noteKeyFailure(k.id, e); console.error("checkout check failed", row.id, (e as Error).message); }
  }
  return checked;
}

export async function handleWebhook(accountId: string, payload: string, signature: string | null) {
  const admin = adminClient();
  if (!/^[0-9a-f-]{36}$/i.test(accountId)) throw new HttpError(404, "Not found.");
  const { data: secret } = await admin.from("payment_account_secrets").select("business_id, webhook_secret_encrypted").eq("account_id", accountId).maybeSingle();
  if (!secret?.webhook_secret_encrypted) throw new HttpError(404, "Not found.");
  const event = verifyStripeEvent(payload, signature, decryptSecret(secret.webhook_secret_encrypted));
  if (!event) throw new HttpError(400, "Invalid signature.");

  if (event.type === "charge.refunded") return noteRefund(secret.business_id, event.data.object as { payment_intent?: string; amount_refunded?: number; currency?: string });
  if (!event.type.startsWith("checkout.session.")) return;
  const s = event.data.object as unknown as CheckoutSession;
  const { data: row } = await admin.from("invoice_checkouts").select("*").eq("stripe_session_id", s.id).eq("business_id", secret.business_id).maybeSingle();
  if (!row) return; // a checkout this business runs outside OwnerOS
  if (event.type === "checkout.session.async_payment_failed") {
    await admin.from("invoice_checkouts").update({ status: "failed", updated_at: nowIso() }).eq("id", row.id).in("status", ["open", "processing"]);
    return;
  }
  await applySession(row, s);
}

async function noteRefund(businessId: string, charge: { payment_intent?: string; amount_refunded?: number; currency?: string }) {
  if (!charge.payment_intent) return;
  const admin = adminClient();
  const { data: row } = await admin.from("invoice_checkouts").select("invoice_id, invoices(number)").eq("business_id", businessId).eq("payment_intent", charge.payment_intent).eq("status", "paid").maybeSingle();
  if (!row) return;
  const { data: biz } = await admin.from("businesses").select("owner_id").eq("id", businessId).single();
  const { data: owner } = await admin.from("business_members").select("employee_id").eq("business_id", businessId).eq("user_id", biz?.owner_id).maybeSingle();
  if (!owner?.employee_id) return; // without it the note would land in the feed managers can read
  const cur = (charge.currency ?? "usd").toUpperCase();
  await admin.from("notifications").insert({
    business_id: businessId, employee_id: owner.employee_id, kind: "invoice_refund",
    title: `${(row.invoices as unknown as { number: string }).number} was refunded in Stripe`,
    body: `${exactMoney(fromMinor(charge.amount_refunded ?? 0, cur), cur)} refunded so far. The invoice still counts the payment, so adjust your records if needed.`,
    link: `/financials?tab=invoices&invoice=${row.invoice_id}`,
  });
}

/* Pay page ------------------------------------------------------------------ */

/** Full address of an invoice's pay page, or null when it can't be paid online (see invoice_pay_path in migration 0004). */
export async function payUrl(invoiceId: string, origin: string): Promise<string | null> {
  const { data, error } = await adminClient().rpc("invoice_pay_path", { p_invoice: invoiceId });
  if (error) throw new Error(error.message);
  return data ? `${origin}${data}` : null;
}

interface LinkedInvoice {
  id: string; business_id: string; number: string; issue_date: string; due_date: string; status: string; items: InvoiceItem[];
  tax_rate: number; total: number; amount_paid: number; businesses: { name: string; logo_url: string | null; currency: string };
}
async function invoiceByToken(token: string): Promise<LinkedInvoice | null> {
  if (!TOKEN.test(token)) return null;
  const { data, error } = await adminClient().from("invoice_pay_links")
    .select("invoices(id, business_id, number, issue_date, due_date, status, items, tax_rate, total, amount_paid, businesses(name, logo_url, currency))").eq("token", token).maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.invoices as unknown as LinkedInvoice | undefined) ?? null;
}

export type PayState = "payable" | "processing" | "paid" | "cancelled" | "unavailable";
export interface PayView { state: PayState; testMode: boolean; invoice: Omit<LinkedInvoice, "businesses" | "id" | "business_id">; business: LinkedInvoice["businesses"] }

export async function getPayView(token: string): Promise<PayView | null> {
  const inv = await invoiceByToken(token);
  if (!inv) return null;
  const { id, business_id, businesses: business, ...invoice } = inv;
  const [{ data: payable }, account, open] = await Promise.all([adminClient().rpc("invoice_payable_online", { p_invoice: id }), getAccount(business_id), openCheckouts({ invoiceId: id })]);
  const state: PayState = inv.status === "void" ? "cancelled"
    : inv.status !== "draft" && inv.total - inv.amount_paid <= 0.005 ? "paid"
    : open.some((c) => c.status === "processing") ? "processing"
    : payable ? "payable" : "unavailable";
  return { state, testMode: !!account && !account.livemode, invoice, business };
}

/** The client came back from Stripe: confirm right away instead of waiting for the webhook. */
export async function confirmReturn(token: string, sessionId: string) {
  const inv = await invoiceByToken(token);
  if (!inv) return;
  const row = (await openCheckouts({ invoiceId: inv.id })).find((c) => c.stripe_session_id === sessionId);
  const account = row && (await getAccount(inv.business_id));
  if (row && account) await syncCheckout(await accountKey(account.id), row);
}

/** Opens Stripe Checkout for the current balance, reusing or closing earlier checkouts so nobody pays twice. */
export async function startCheckout(token: string, origin: string): Promise<{ url: string } | { state: PayState }> {
  const inv = await invoiceByToken(token);
  if (!inv) throw new HttpError(404, "This payment link isn't valid.");
  const account = await getAccount(inv.business_id);
  if (!account || account.status !== "connected") return { state: "unavailable" };
  const key = await accountKey(account.id);
  try {
    const amount = Math.round((inv.total - inv.amount_paid) * 100) / 100;
    const currency = inv.businesses.currency.trim().toUpperCase();
    for (const c of await openCheckouts({ invoiceId: inv.id })) {
      const status = await syncCheckout(key, c);
      if (status === "processing") return { state: "processing" };
      if (status === "paid") return startCheckout(token, origin); // the balance just changed: look again
      if (status !== "open") continue;
      if (c.amount === amount && c.currency.trim() === currency && c.url && new Date(c.expires_at).getTime() - Date.now() > 5 * 60_000) return { url: c.url };
      if ((await closeCheckout(key, c)) !== "expired") return startCheckout(token, origin);
    }
    const view = await getPayView(token);
    if (view?.state !== "payable") return { state: view?.state ?? "unavailable" };

    const admin = adminClient();
    const { count } = await admin.from("invoice_checkouts").select("id", { count: "exact", head: true }).eq("invoice_id", inv.id).not("status", "in", "(open)");
    // Same inputs within the same half hour give the same key, so two simultaneous clicks share one checkout.
    const slot = Math.floor(Date.now() / 1000 / HALF_HOUR);
    const minor = toMinor(amount, currency);
    const about = { invoice_id: inv.id, invoice_number: inv.number };
    const s = await stripe<CheckoutSession>(key, "POST", "/v1/checkout/sessions", {
      mode: "payment", client_reference_id: inv.id, metadata: about,
      payment_intent_data: { description: `Invoice ${inv.number}`, metadata: about },
      line_items: [{ quantity: 1, price_data: { currency: currency.toLowerCase(), unit_amount: minor, product_data: { name: `Invoice ${inv.number}` } } }],
      success_url: `${origin}/pay/${token}?session_id={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/pay/${token}`,
      expires_at: (slot + 3) * HALF_HOUR,
    }, `owneros-${inv.id}-${minor}-${currency}-${count ?? 0}-${slot}`);
    // Saved before anyone is sent to Stripe: a payment we couldn't match must never be possible.
    const { error } = await admin.from("invoice_checkouts").upsert({
      business_id: inv.business_id, invoice_id: inv.id, stripe_session_id: s.id, url: s.url, amount, currency, livemode: account.livemode, expires_at: new Date(s.expires_at * 1000).toISOString(),
    }, { onConflict: "stripe_session_id", ignoreDuplicates: true });
    if (error || !s.url) {
      await stripe(key, "POST", `/v1/checkout/sessions/${s.id}/expire`).catch(() => undefined);
      throw new Error(`Couldn't save the checkout: ${error?.message ?? "no URL"}`);
    }
    return { url: s.url };
  } catch (e) {
    await noteKeyFailure(account.id, e);
    throw e;
  }
}
