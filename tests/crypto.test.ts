import { beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, signState, signValue, verifySigned, verifyState } from "@/lib/server/crypto";

beforeAll(() => { process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString("base64"); });

describe("secret encryption", () => {
  it("round-trips and never stores the plain key", () => {
    const blob = encryptSecret("sk-ant-api03-secret");
    expect(blob.startsWith("v1.")).toBe(true);
    expect(blob).not.toContain("secret");
    expect(decryptSecret(blob)).toBe("sk-ant-api03-secret");
  });
  it("uses a fresh IV each time", () => {
    expect(encryptSecret("x")).not.toBe(encryptSecret("x"));
  });
  it("rejects tampered ciphertext", () => {
    const [v, iv, tag, data] = encryptSecret("hello").split(".");
    const flipped = Buffer.from(data, "base64url"); flipped[0] ^= 1;
    expect(() => decryptSecret([v, iv, tag, flipped.toString("base64url")].join("."))).toThrow();
  });
  it("refuses to run without a 32-byte key", () => {
    const keep = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.from("short").toString("base64");
    expect(() => encryptSecret("x")).toThrow(/32 bytes/);
    delete process.env.TOKEN_ENCRYPTION_KEY;
    expect(() => encryptSecret("x")).toThrow(/isn't configured/);
    process.env.TOKEN_ENCRYPTION_KEY = keep;
  });
});

describe("webhook signatures", () => {
  it("accepts only the matching value", () => {
    const mac = signValue("integration-1");
    expect(verifySigned("integration-1", mac)).toBe(true);
    expect(verifySigned("integration-2", mac)).toBe(false);
    expect(verifySigned("integration-1", null)).toBe(false);
    expect(verifySigned("integration-1", "short")).toBe(false);
  });
});

describe("OAuth state", () => {
  const s = { b: "biz", u: "user", p: "gmail", n: "nonce", exp: Date.now() + 60_000, r: "hub" as const };
  it("round-trips the return target", () => { expect(verifyState(signState(s))).toEqual(s); });
  it("rejects expired or tampered state", () => {
    expect(verifyState(signState({ ...s, exp: Date.now() - 1 }))).toBeNull();
    const [body, mac] = signState(s).split(".");
    const forged = Buffer.from(JSON.stringify({ ...s, b: "other" })).toString("base64url");
    expect(verifyState(`${forged}.${mac}`)).toBeNull();
    expect(verifyState(`${body}.`)).toBeNull();
  });
});
