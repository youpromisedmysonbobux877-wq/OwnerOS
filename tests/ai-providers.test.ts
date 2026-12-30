import { describe, expect, it } from "vitest";
import { APICallError, RetryError } from "ai";
import { AI_PROVIDERS, estimateCost, limitCost, shareDefaults, SHARE_AREAS } from "@/lib/ai/providers";
import { checkKeyFormat, describeProviderError } from "@/lib/server/ai-providers";
import { HttpError } from "@/lib/server/auth";

const apiErr = (statusCode: number) => new APICallError({ message: "x", url: "https://p", requestBodyValues: {}, statusCode });

describe("provider catalog", () => {
  it("covers ChatGPT, Claude and Grok, each with a default model it lists", () => {
    expect(AI_PROVIDERS.map((p) => p.id)).toEqual(["openai", "anthropic", "xai"]);
    for (const p of AI_PROVIDERS) expect(p.models.some((m) => m.id === p.defaultModel)).toBe(true);
  });
  it("is explicit that a consumer subscription doesn't include API access", () => {
    for (const p of AI_PROVIDERS) expect(p.billingNote).toMatch(/API|subscription/i);
  });
  it("shares only non-sensitive areas by default", () => {
    const d = shareDefaults();
    for (const a of SHARE_AREAS) expect(d[a.id]).toBe(!a.sensitive);
  });
  it("estimates cost from per-million prices", () => {
    const p = AI_PROVIDERS[1]; const m = p.models.find((x) => x.id === p.defaultModel)!;
    expect(estimateCost(p.id, m.id, 1_000_000, 0)).toBeCloseTo(m.price!.input);
    expect(estimateCost(p.id, "unknown-model", 10, 10)).toBeNull();
    // Unpriced models still count towards a spending limit, at the highest listed price.
    expect(limitCost(p.id, 1_000_000, 0)).toBe(Math.max(...p.models.map((x) => x.price!.input)));
  });
});

describe("key format checks", () => {
  it("accepts each provider's key shape and rejects the others", () => {
    const tail = "A1b2C3d4E5f6G7h8I9j0_k";
    expect(checkKeyFormat("openai", ` sk-proj-${tail} `)).toBe(`sk-proj-${tail}`);
    expect(checkKeyFormat("anthropic", `sk-ant-api03-${tail}`)).toBe(`sk-ant-api03-${tail}`);
    expect(checkKeyFormat("xai", `xai-${tail}`)).toBe(`xai-${tail}`);
    expect(() => checkKeyFormat("xai", `sk-ant-api03-${tail}`)).toThrow(HttpError);
    expect(() => checkKeyFormat("anthropic", "sk-ant-short")).toThrow(HttpError);
    expect(() => checkKeyFormat("openai", "my password")).toThrow(/exactly/);
  });
});

describe("provider error messages", () => {
  it("flags revoked keys so the connection can be marked invalid", () => {
    expect(describeProviderError(apiErr(401), "openai")).toMatchObject({ invalidKey: true, status: 400 });
    expect(describeProviderError(new RetryError({ message: "r", reason: "maxRetriesExceeded", errors: [apiErr(401)] }), "xai").invalidKey).toBe(true);
  });
  it("keeps the key when only a model or feature is forbidden", () => {
    expect(describeProviderError(apiErr(403), "openai")).toMatchObject({ status: 403, invalidKey: false });
  });
  it("explains rate limits, missing models and outages without marking the key invalid", () => {
    expect(describeProviderError(apiErr(429), "anthropic")).toMatchObject({ status: 429, invalidKey: false });
    expect(describeProviderError(apiErr(404), "anthropic").message).toMatch(/model/);
    expect(describeProviderError(apiErr(503), "openai").status).toBe(502);
    expect(describeProviderError(new HttpError(402, "limit"), "openai")).toMatchObject({ status: 402, message: "limit" });
  });
});
