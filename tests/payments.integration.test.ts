/**
 * Online payments end to end against a real Postgres + PostgREST, with Stripe and Resend faked at the network edge.
 * Skipped unless TEST_POSTGREST_URL and TEST_JWT_SECRET are set. Setup: supabase/tests/payments_api_setup.sql.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const REST = process.env.TEST_POSTGREST_URL, SECRET = process.env.TEST_JWT_SECRET ?? "";
const APP = "https://app.example.test", SB = "https://db.example.test";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims: object) => { const h = `${b64({ alg: "HS256", typ: "JWT" })}.${b64(claims)}`; return `${h}.${createHmac("sha256", SECRET).update(h).digest("base64url")}`; };

interface FakeSession { id: string; status: string; payment_status: string; amount_total: number; currency: string; payment_intent: string | null; url: string; expires_at: number }
const sessions = new Map<string, FakeSession>();
const idempotent = new Map<string, string>();
const stripeCalls: string[] = [];
let emails: Record<string, unknown>[] = [];
let stripeDenies: string | null = null, emailFails = false;
const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const realFetch = globalThis.fetch;

async function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init.method ?? "GET";
  if (url.origin === SB && url.pathname === "/auth/v1/user") {
    const sub = JSON.parse(Buffer.from(new Headers(init.headers).get("authorization")!.split(".")[1], "base64url").toString()).sub;
    return reply({ id: sub, email: "owner@acme.test", aud: "authenticated" });
  }
  if (url.origin === SB) return realFetch(REST + url.pathname.replace("/rest/v1", "") + url.search, init);
  if (url.origin === "https://api.resend.com") {
    if (emailFails) return reply({ message: "Domain not verified" }, 403);
    emails.push(JSON.parse(init.body as string));
    return reply({ id: `em_${emails.length}` });
  }
  if (url.origin !== "https://api.stripe.com") throw new Error(`Unexpected request to ${url}`);
  stripeCalls.push(`${method} ${url.pathname}`);
  if (stripeDenies && url.pathname.includes(stripeDenies)) return reply({ error: { message: "This key lacks permission" } }, 403);
  const form = new URLSearchParams(String(init.body ?? ""));
  const m = url.pathname.match(/^\/v1\/checkout\/sessions(?:\/([^/]+))?(\/expire)?$/);
  if (m) {
    if (!m[1]) {
      const key = new Headers(init.headers).get("idempotency-key");
      if (key && idempotent.has(key)) return reply(sessions.get(idempotent.get(key)!));
      const s: FakeSession = { id: `cs_${randomUUID()}`, status: "open", payment_status: "unpaid", amount_total: Number(form.get("line_items[0][price_data][unit_amount]")), currency: form.get("line_items[0][price_data][currency]")!, payment_intent: null, url: `https://checkout.stripe.com/c/${sessions.size}`, expires_at: Number(form.get("expires_at") ?? 0) };
      sessions.set(s.id, s);
      if (key) idempotent.set(key, s.id);
      return reply(s);
    }
    const s = sessions.get(m[1]);
    if (!s) return reply({ error: { message: "No such session", code: "resource_missing" } }, 404);
    if (m[2]) { if (s.status !== "open") return reply({ error: { message: "Only open sessions can be expired" } }, 400); s.status = "expired"; }
    return reply(s);
  }
  if (url.pathname === "/v1/webhook_endpoints") return reply({ id: "we_1", secret: "whsec_test" });
  if (url.pathname.startsWith("/v1/webhook_endpoints/")) return reply({ deleted: true });
  throw new Error(`Unexpected Stripe call ${url.pathname}`);
}

describe.skipIf(!REST)("online payments", () => {
  type Mods = {
    pay: typeof import("@/lib/server/payments"); rem: typeof import("@/lib/server/reminders"); auth: typeof import("@/lib/server/auth");
    account: typeof import("@/app/api/payments/account/route"); reminders: typeof import("@/app/api/payments/reminders/route");
    hook: typeof import("@/app/api/payments/webhook/[accountId]/route"); send: typeof import("@/app/api/invoices/[id]/send/route"); online: typeof import("@/app/api/invoices/[id]/online/route");
  };
  let x: Mods, bid: string, client: string, noEmailClient: string;
  const owner = randomUUID(), manager = randomUUID();
  let n = 0;
  const db = () => x.auth.adminClient();
  const req = (method: string, body?: unknown, user = owner) => new Request(`${APP}/api/x`, { method, headers: { authorization: `Bearer ${jwt({ role: "authenticated", sub: user })}`, "x-business-id": bid, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const params = (id: string) => ({ params: Promise.resolve({ id }) });
  const ymd = (offset: number) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);
  const invoice = async (over: Record<string, unknown> = {}) => {
    const { data, error } = await db().from("invoices").insert({ business_id: bid, client_id: client, number: `INV-${++n}`, issue_date: ymd(-60), due_date: ymd(10), status: "sent", total: 100, items: [{ description: "Work", quantity: 1, unit_price: 100 }], ...over }).select("id").single();
    if (error) throw error;
    return data.id as string;
  };
  const get = async (id: string) => (await db().from("invoices").select("status, amount_paid").eq("id", id).single()).data!;
  const token = async (id: string) => (await x.pay.payUrl(id, APP))!.split("/pay/")[1];
  const lastSession = () => [...sessions.values()].at(-1)!;
  const finish = (s: FakeSession, paid = true) => { s.status = "complete"; s.payment_status = paid ? "paid" : "unpaid"; s.payment_intent = `pi_${s.id}`; };
  const event = async (type: string, object: unknown, secret = "whsec_test") => {
    const { data: a } = await db().from("payment_accounts").select("id").eq("business_id", bid).single();
    const body = JSON.stringify({ id: "evt", type, livemode: true, data: { object } }), t = Math.floor(Date.now() / 1000);
    return x.hook.POST(new Request(APP, { method: "POST", body, headers: { "stripe-signature": `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}` } }), { params: Promise.resolve({ accountId: a!.id }) });
  };

  beforeAll(async () => {
    Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: SB, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: jwt({ role: "anon" }), SUPABASE_SERVICE_ROLE_KEY: jwt({ role: "service_role" }), TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"), APP_URL: APP, RESEND_API_KEY: "re_x", EMAIL_FROM: "OwnerOS <billing@example.test>", CRON_SECRET: "c" });
    vi.stubGlobal("fetch", fakeFetch);
    x = {
      auth: await import("@/lib/server/auth"), pay: await import("@/lib/server/payments"), rem: await import("@/lib/server/reminders"),
      account: await import("@/app/api/payments/account/route"), reminders: await import("@/app/api/payments/reminders/route"),
      hook: await import("@/app/api/payments/webhook/[accountId]/route"), send: await import("@/app/api/invoices/[id]/send/route"), online: await import("@/app/api/invoices/[id]/online/route"),
    };
    await realFetch(`${REST}/rpc/test_users`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}` }, body: JSON.stringify({ a: owner, b: manager }) }).then(async (r) => { if (!r.ok) throw new Error(await r.text()); });
    const { data: b, error } = await x.auth.userClient(jwt({ role: "authenticated", sub: owner })).rpc("create_business", { p_business: { name: "Acme", currency: "USD" } });
    if (error) throw error;
    bid = b.id;
    await db().from("business_members").insert({ business_id: bid, user_id: manager, role: "manager" });
    client = (await db().from("clients").insert({ business_id: bid, name: "Dana", email: "dana@client.test" }).select("id").single()).data!.id;
    noEmailClient = (await db().from("clients").insert({ business_id: bid, name: "Nomail" }).select("id").single()).data!.id;
  });
  afterAll(() => vi.unstubAllGlobals());
  beforeEach(() => { emails = []; stripeDenies = null; emailFails = false; stripeCalls.length = 0; });

  it("has no pay link before Stripe is connected", async () => {
    expect(await x.pay.payUrl(await invoice(), APP)).toBeNull();
  });
  it("only lets the owner connect Stripe", async () => {
    expect((await x.account.POST(req("POST", { apiKey: "rk_live_abcdefghijklmnop1234" }, manager))).status).toBe(403);
  });
  it("doesn't save a key that Stripe refuses", async () => {
    for (const denied of ["/checkout/sessions", "/webhook_endpoints"]) {
      stripeDenies = denied;
      expect((await x.account.POST(req("POST", { apiKey: "rk_live_abcdefghijklmnop1234" }))).status).toBe(502);
      expect((await db().from("payment_accounts").select("id").eq("business_id", bid)).data).toHaveLength(0);
    }
  });
  it("connects after proving checkout works, and never returns or stores the plain key", async () => {
    const res = await x.account.POST(req("POST", { apiKey: "rk_live_abcdefghijklmnop1234" }));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(text).not.toContain("abcdefghijklmnop");
    expect(lastSession().status).toBe("expired"); // the trial checkout is closed again
    const { data } = await db().from("payment_account_secrets").select("*").eq("business_id", bid).single();
    expect(JSON.stringify(data)).not.toMatch(/abcdefghijklmnop|whsec_test/);
  });

  it("charges the current balance and records the payment once, however often it is reported", async () => {
    const id = await invoice({ amount_paid: 25, status: "partial" }), t = await token(id);
    const r = await x.pay.startCheckout(t, APP);
    expect(r).toEqual({ url: lastSession().url });
    expect(lastSession().amount_total).toBe(7500);
    finish(lastSession());
    await Promise.all([event("checkout.session.completed", lastSession()), x.pay.confirmReturn(t, lastSession().id), event("checkout.session.completed", lastSession())]);
    expect(await get(id)).toEqual({ status: "paid", amount_paid: 100 });
    expect((await db().from("payments").select("amount").eq("invoice_id", id)).data).toEqual([{ amount: 75 }]);
    expect((await x.pay.getPayView(t))!.state).toBe("paid");
    expect(await x.pay.startCheckout(t, APP)).toEqual({ state: "paid" });
  });
  it("two people clicking Pay at once get the same checkout", async () => {
    const t = await token(await invoice());
    const [a, b] = await Promise.all([x.pay.startCheckout(t, APP), x.pay.startCheckout(t, APP)]);
    expect(a).toEqual(b);
    expect(await x.pay.startCheckout(t, APP)).toEqual(a);
  });
  it("closes an old checkout when the balance has changed", async () => {
    const id = await invoice(), t = await token(id);
    await x.pay.startCheckout(t, APP);
    const old = lastSession();
    await db().from("invoices").update({ amount_paid: 40, status: "partial" }).eq("id", id);
    await x.pay.startCheckout(t, APP);
    expect(old.status).toBe("expired");
    expect(lastSession().amount_total).toBe(6000);
  });
  it("waits for a slow bank payment instead of charging twice, and allows a retry if it fails", async () => {
    const id = await invoice(), t = await token(id);
    await x.pay.startCheckout(t, APP);
    const s = lastSession();
    finish(s, false);
    await event("checkout.session.completed", s);
    expect(await x.pay.startCheckout(t, APP)).toEqual({ state: "processing" });
    expect((await get(id)).amount_paid).toBe(0);
    await event("checkout.session.async_payment_failed", s);
    expect(await x.pay.startCheckout(t, APP)).toEqual({ url: lastSession().url });
    expect(lastSession().id).not.toBe(s.id);
  });
  it("records a payment that Stripe confirmed but never told us about", async () => {
    const id = await invoice();
    await x.pay.startCheckout(await token(id), APP);
    finish(lastSession());
    await x.pay.reconcileCheckouts();
    expect((await get(id)).status).toBe("paid");
  });
  it("ignores forged events and checkouts that aren't ours", async () => {
    const id = await invoice();
    await x.pay.startCheckout(await token(id), APP);
    const s = lastSession();
    finish(s);
    expect((await event("checkout.session.completed", s, "whsec_wrong")).status).toBe(400);
    expect((await get(id)).amount_paid).toBe(0);
    expect((await event("checkout.session.completed", { ...s, id: "cs_someone_else" })).status).toBe(200);
  });
  it("doesn't confirm one invoice with another invoice's checkout", async () => {
    const a = await invoice(), b = await invoice();
    await x.pay.startCheckout(await token(a), APP);
    const s = lastSession();
    finish(s);
    await x.pay.confirmReturn(await token(b), s.id);
    expect((await get(a)).amount_paid).toBe(0);
  });
  it("tells the owner about a refund without changing the invoice", async () => {
    const id = await invoice(), t = await token(id);
    await x.pay.startCheckout(t, APP);
    const s = lastSession();
    finish(s);
    await event("checkout.session.completed", s);
    await event("charge.refunded", { payment_intent: s.payment_intent, amount_refunded: 5000, currency: "usd" });
    const { data } = await db().from("notifications").select("title, employee_id").eq("business_id", bid).eq("kind", "invoice_refund");
    expect(data).toHaveLength(1);
    expect(data![0].employee_id).toBeTruthy();
  });
  it("shows nothing for unknown links", async () => {
    expect(await x.pay.getPayView("0".repeat(64))).toBeNull();
    expect(await x.pay.getPayView("nope")).toBeNull();
  });

  it("emails an invoice with its pay link and marks a draft as sent", async () => {
    const id = await invoice({ status: "draft" });
    const res = await x.send.POST(req("POST", {}), params(id));
    expect(res.status).toBe(200);
    expect(emails[0]).toMatchObject({ to: ["dana@client.test"], reply_to: "owner@acme.test", from: '"Acme" <billing@example.test>' });
    expect(emails[0].text).toContain(`Pay now: ${APP}/pay/`);
    expect((await get(id)).status).toBe("sent");
    const online = await (await x.online.GET(req("GET"), params(id))).json();
    expect(online.emails[0]).toMatchObject({ kind: "invoice", status: "sent", to_email: "dana@client.test" });
    expect(online.url).toContain(`${APP}/pay/`);
  });
  it("keeps a draft a draft when the email can't be sent, and says why", async () => {
    emailFails = true;
    const id = await invoice({ status: "draft" });
    const res = await x.send.POST(req("POST", {}), params(id));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/Domain not verified/);
    expect((await get(id)).status).toBe("draft");
  });
  it("won't email clients without an address, or let a manager send", async () => {
    expect((await x.send.POST(req("POST", {}), params(await invoice({ client_id: noEmailClient })))).status).toBe(400);
    expect((await x.send.POST(req("POST", {}, manager), params(await invoice()))).status).toBe(403);
  });

  it("sends no reminders until the owner switches them on", async () => {
    await invoice({ due_date: ymd(-7) });
    await x.rem.runReminders(APP);
    expect(emails).toHaveLength(0);
  });
  it("reminds each late invoice once per step, and skips the ones it should", async () => {
    await db().from("invoices").delete().eq("business_id", bid);
    expect((await x.reminders.PUT(req("PUT", { enabled: true, daysAfter: [1, 7] }))).status).toBe(200);
    const late = await invoice({ due_date: ymd(-7) });
    await invoice({ due_date: ymd(-7), reminders_paused: true });
    await invoice({ due_date: ymd(-7), status: "draft" });
    await invoice({ due_date: ymd(-7), status: "paid", amount_paid: 100 });
    await invoice({ due_date: ymd(-7), source: "connected" });
    await invoice({ due_date: ymd(-7), client_id: noEmailClient });
    await invoice({ due_date: ymd(-50) });
    await invoice({ due_date: ymd(5) });
    await Promise.all([x.rem.runReminders(APP), x.rem.runReminders(APP)]);
    await x.rem.runReminders(APP);
    expect(emails.map((e) => e.subject)).toEqual([expect.stringContaining("7 days overdue")]);
    const { data } = await db().from("invoice_emails").select("step, status").eq("invoice_id", late);
    expect(data).toEqual([{ step: 7, status: "sent" }]);
  });
  it("retries a reminder that failed", async () => {
    await db().from("invoices").delete().eq("business_id", bid);
    await invoice({ due_date: ymd(-1) });
    emailFails = true;
    await x.rem.runReminders(APP);
    emailFails = false;
    await x.rem.runReminders(APP);
    expect(emails).toHaveLength(1);
  });
  it("doesn't chase someone whose payment just went through", async () => {
    await db().from("invoices").delete().eq("business_id", bid);
    const id = await invoice({ due_date: ymd(-1) });
    await x.pay.startCheckout(await token(id), APP);
    finish(lastSession());
    await x.rem.runReminders(APP);
    expect(emails).toHaveLength(0);
    expect((await get(id)).status).toBe("paid");
  });

  it("removes the webhook, the key and the pay links on disconnect", async () => {
    const id = await invoice(), t = await token(id);
    await x.pay.startCheckout(t, APP);
    const s = lastSession();
    expect((await x.account.DELETE(req("DELETE"))).status).toBe(200);
    expect(stripeCalls).toContain("DELETE /v1/webhook_endpoints/we_1");
    expect(s.status).toBe("expired");
    expect((await db().from("payment_account_secrets").select("*").eq("business_id", bid)).data).toHaveLength(0);
    expect((await x.pay.getPayView(t))!.state).toBe("unavailable");
  });
});
