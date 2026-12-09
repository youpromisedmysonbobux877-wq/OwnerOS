import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { HttpError } from "./auth";

/** TOKEN_ENCRYPTION_KEY: 32 random bytes, base64 (generate with `openssl rand -base64 32`). */
function key(): Buffer {
  const raw = process.env.TOKEN_ENCRYPTION_KEY;
  if (!raw) throw new HttpError(503, "TOKEN_ENCRYPTION_KEY isn't configured on the server.");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new HttpError(503, "TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
  return k;
}

/** AES-256-GCM. Output: v1.<iv>.<tag>.<ciphertext>, all base64url. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

export function decryptSecret(blob: string): string {
  const [v, iv, tag, data] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Unrecognized secret format");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

/** Signed, expiring OAuth state. Bound to a nonce that also lives in an httpOnly cookie (CSRF protection). */
export interface OAuthState { b: string; u: string; p: string; n: string; exp: number; /** where to return: "hub" = Integrations page */ r?: "hub" }

/** HMAC for webhook client state / channel tokens, so only providers we subscribed can trigger a sync. */
export function signValue(value: string): string {
  return createHmac("sha256", key()).update(`hook.${value}`).digest("base64url");
}
export function verifySigned(value: string, mac: string | null | undefined): boolean {
  if (!mac) return false;
  const expected = Buffer.from(signValue(value));
  const given = Buffer.from(mac);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function signState(s: OAuthState): string {
  const body = Buffer.from(JSON.stringify(s)).toString("base64url");
  const mac = createHmac("sha256", key()).update(`state.${body}`).digest("base64url");
  return `${body}.${mac}`;
}

export function verifyState(token: string | null): OAuthState | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = createHmac("sha256", key()).update(`state.${body}`).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const s = JSON.parse(Buffer.from(body, "base64url").toString()) as OAuthState;
  return s.exp > Date.now() ? s : null;
}

export const randomToken = (n = 24) => randomBytes(n).toString("base64url");
