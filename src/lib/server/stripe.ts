import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./auth";

/** Minimal Stripe client for Checkout: plain HTTPS calls with the business's own key, on a pinned API version. */
export const STRIPE_VERSION = "2024-06-20";

export class StripeError extends HttpError {
  constructor(public stripeStatus: number, message: string, public code?: string) { super(502, message); }
}

/* Amounts ------------------------------------------------------------------ */
const NO_CENTS = new Set(["BIF", "CLP", "DJF", "GNF", "JPY", "KMF", "KRW", "MGA", "PYG", "RWF", "VND", "VUV", "XAF", "XOF", "XPF"]);
const unit = (currency: string) => (NO_CENTS.has(currency.trim().toUpperCase()) ? 1 : 100);
export const toMinor = (amount: number, currency: string) => Math.round(Number((amount * unit(currency)).toFixed(4)));
export const fromMinor = (minor: number, currency: string) => minor / unit(currency);

/* Keys ---------------------------------------------------------------------- */
export function checkStripeKey(input: string): { key: string; livemode: boolean; hint: string } {
  const key = input.trim();
  if (/^pk_/.test(key)) throw new HttpError(400, "That's a publishable key. OwnerOS needs a secret key with limited permissions (it starts with rk_).");
  if (/^sk_(live|org)_/.test(key)) throw new HttpError(400, "That key has full access to your Stripe account. Create one with only the two permissions listed here instead (it starts with rk_live_).");
  if (!/^(rk_live|rk_test|sk_test)_[A-Za-z0-9_]{16,}$/.test(key)) throw new HttpError(400, "That doesn't look like a Stripe secret key. It should start with rk_live_ or rk_test_.");
  return { key, livemode: key.startsWith("rk_live_"), hint: key.slice(-4) };
}

/* Requests ------------------------------------------------------------------ */
type FormValue = string | number | boolean | null | undefined | FormValue[] | { [k: string]: FormValue };

export function encodeForm(params: Record<string, FormValue>): URLSearchParams {
  const out = new URLSearchParams();
  const add = (k: string, v: FormValue) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => add(`${k}[${i}]`, x));
    else if (typeof v === "object") for (const [n, x] of Object.entries(v)) add(`${k}[${n}]`, x);
    else out.append(k, String(v));
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  return out;
}

export async function stripe<T>(key: string, method: "GET" | "POST" | "DELETE", path: string, params?: Record<string, FormValue>, idempotencyKey?: string): Promise<T> {
  const res = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`, "Stripe-Version": STRIPE_VERSION,
      ...(params ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: params ? encodeForm(params) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: string } };
  if (!res.ok) throw new StripeError(res.status, body.error?.message ?? "Stripe couldn't complete the request.", body.error?.code);
  return body;
}

export interface CheckoutSession {
  id: string;
  status: "open" | "complete" | "expired";
  payment_status: "paid" | "unpaid" | "no_payment_required";
  amount_total: number | null;
  currency: string | null;
  payment_intent: string | null;
  url: string | null;
  expires_at: number;
}

/* Webhooks ------------------------------------------------------------------ */
export interface StripeEvent { id: string; type: string; livemode: boolean; data: { object: Record<string, unknown> } }

/** Returns the event only if Stripe signed exactly these bytes within the last five minutes. */
export function verifyStripeEvent(payload: string, header: string | null, secret: string, now = Date.now()): StripeEvent | null {
  if (!header) return null;
  const parts = header.split(",").map((p) => p.trim().split("=", 2) as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return null;
  const expected = createHmac("sha256", secret).update(`${t}.${payload}`).digest();
  const ok = parts.some(([k, v]) => {
    if (k !== "v1" || !v) return false;
    const given = Buffer.from(v, "hex");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) return null;
  try { return JSON.parse(payload) as StripeEvent; } catch { return null; }
}
