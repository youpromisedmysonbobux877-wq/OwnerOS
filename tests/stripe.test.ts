import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StripeError, checkStripeKey, encodeForm, fromMinor, stripe, toMinor, verifyStripeEvent } from "@/lib/server/stripe";

describe("amounts", () => {
  it("converts to the smallest unit without float drift", () => {
    expect(toMinor(19.99, "USD")).toBe(1999);
    expect(toMinor(1.005 * 100, "usd")).toBe(10050);
    expect(fromMinor(1999, "usd")).toBe(19.99);
  });
  it("doesn't multiply currencies that have no cents", () => {
    expect(toMinor(5000, "JPY")).toBe(5000);
    expect(fromMinor(5000, "jpy")).toBe(5000);
  });
});

describe("checkStripeKey", () => {
  it("accepts limited live keys and test keys", () => {
    expect(checkStripeKey(" rk_live_abcdefghijklmnop1234 ")).toEqual({ key: "rk_live_abcdefghijklmnop1234", livemode: true, hint: "1234" });
    expect(checkStripeKey("sk_test_abcdefghijklmnop1234").livemode).toBe(false);
  });
  it("refuses full-access live keys, publishable keys and junk", () => {
    expect(() => checkStripeKey("sk_live_abcdefghijklmnop1234")).toThrow(/full access/);
    expect(() => checkStripeKey("pk_live_abcdefghijklmnop1234")).toThrow(/publishable/);
    expect(() => checkStripeKey("hello")).toThrow(/doesn't look like/);
  });
});

describe("encodeForm", () => {
  it("nests objects and arrays the way Stripe expects and drops undefined", () => {
    expect(decodeURIComponent(encodeForm({ mode: "payment", x: undefined, line_items: [{ quantity: 1, price_data: { currency: "usd" } }], enabled_events: ["a", "b"] }).toString()))
      .toBe("mode=payment&line_items[0][quantity]=1&line_items[0][price_data][currency]=usd&enabled_events[0]=a&enabled_events[1]=b");
  });
});

describe("verifyStripeEvent", () => {
  const secret = "whsec_x", body = '{"id":"evt_1","type":"checkout.session.completed"}', now = 1_800_000_000_000;
  const sig = (s: string, t = now / 1000) => createHmac("sha256", s).update(`${t}.${body}`).digest("hex");
  it("accepts a correctly signed event, including during secret rotation", () => {
    expect(verifyStripeEvent(body, `t=${now / 1000},v1=${sig("old")},v1=${sig(secret)}`, secret, now)?.id).toBe("evt_1");
  });
  it("rejects forged, altered, stale and missing signatures", () => {
    expect(verifyStripeEvent(body, `t=${now / 1000},v1=${sig("whsec_other")}`, secret, now)).toBeNull();
    expect(verifyStripeEvent(body + " ", `t=${now / 1000},v1=${sig(secret)}`, secret, now)).toBeNull();
    expect(verifyStripeEvent(body, `t=${now / 1000 - 600},v1=${sig(secret, now / 1000 - 600)}`, secret, now)).toBeNull();
    expect(verifyStripeEvent(body, null, secret, now)).toBeNull();
  });
});

describe("stripe()", () => {
  beforeEach(() => { vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "No such session", code: "resource_missing" } }), { status: 404 }))); });
  afterEach(() => vi.unstubAllGlobals());
  it("reports Stripe's own message, status and code", async () => {
    const e = await stripe("rk_test_x", "GET", "/v1/checkout/sessions/cs_1").catch((x: unknown) => x as StripeError) as StripeError;
    expect(e).toBeInstanceOf(StripeError);
    expect([e.message, e.stripeStatus, e.code]).toEqual(["No such session", 404, "resource_missing"]);
  });
});
