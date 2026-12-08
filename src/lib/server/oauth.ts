import "server-only";
import { INTEGRATIONS } from "../integrations";
import { HttpError, adminClient } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";

interface ProviderConfig {
  authorizeUrl: () => string;
  tokenUrl: () => string;
  clientId: () => string | undefined;
  clientSecret: () => string | undefined;
  /** "basic": client credentials in an Authorization header; "body": in the form body. */
  clientAuth: "basic" | "body";
  extraAuthParams?: Record<string, string>;
  scopeSeparator?: string;
}

const env = (k: string) => process.env[k] || undefined;
const msTenant = () => env("MICROSOFT_TENANT_ID") ?? "common";
const google = (): ProviderConfig => ({
  authorizeUrl: () => "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: () => "https://oauth2.googleapis.com/token",
  clientId: () => env("GOOGLE_CLIENT_ID"), clientSecret: () => env("GOOGLE_CLIENT_SECRET"), clientAuth: "body",
  extraAuthParams: { access_type: "offline", prompt: "consent", include_granted_scopes: "true" },
});
const microsoft = (): ProviderConfig => ({
  authorizeUrl: () => `https://login.microsoftonline.com/${msTenant()}/oauth2/v2.0/authorize`,
  tokenUrl: () => `https://login.microsoftonline.com/${msTenant()}/oauth2/v2.0/token`,
  clientId: () => env("MICROSOFT_CLIENT_ID"), clientSecret: () => env("MICROSOFT_CLIENT_SECRET"), clientAuth: "body",
});

export const PROVIDERS: Record<string, ProviderConfig> = {
  quickbooks: {
    authorizeUrl: () => "https://appcenter.intuit.com/connect/oauth2", tokenUrl: () => "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer",
    clientId: () => env("QUICKBOOKS_CLIENT_ID"), clientSecret: () => env("QUICKBOOKS_CLIENT_SECRET"), clientAuth: "basic",
  },
  xero: {
    authorizeUrl: () => "https://login.xero.com/identity/connect/authorize", tokenUrl: () => "https://identity.xero.com/connect/token",
    clientId: () => env("XERO_CLIENT_ID"), clientSecret: () => env("XERO_CLIENT_SECRET"), clientAuth: "basic",
  },
  stripe: {
    authorizeUrl: () => "https://connect.stripe.com/oauth/authorize", tokenUrl: () => "https://connect.stripe.com/oauth/token",
    clientId: () => env("STRIPE_CONNECT_CLIENT_ID"), clientSecret: () => env("STRIPE_SECRET_KEY"), clientAuth: "body",
  },
  gmail: google(),
  google_calendar: google(),
  outlook: microsoft(),
  microsoft_calendar: microsoft(),
  hubspot: {
    authorizeUrl: () => "https://app.hubspot.com/oauth/authorize", tokenUrl: () => "https://api.hubapi.com/oauth/v1/token",
    clientId: () => env("HUBSPOT_CLIENT_ID"), clientSecret: () => env("HUBSPOT_CLIENT_SECRET"), clientAuth: "body",
  },
};

export function integrationDef(id: string) {
  const def = INTEGRATIONS.find((d) => d.id === id);
  if (!def) throw new HttpError(404, "Unknown integration.");
  return def;
}

/** Environment variables this integration still needs, plus the shared ones every connection needs. */
export function missingEnv(id: string): string[] {
  const def = integrationDef(id);
  const needed = [...def.env.map((e) => e.name), "TOKEN_ENCRYPTION_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
  return [...new Set(needed)].filter((n) => !process.env[n]);
}

export function appOrigin(req: Request) {
  return (env("APP_URL") ?? env("NEXT_PUBLIC_APP_URL") ?? new URL(req.url).origin).replace(/\/$/, "");
}
export const redirectUri = (req: Request, id: string) => `${appOrigin(req)}/api/integrations/${id}/callback`;

export function authorizeUrl(req: Request, id: string, state: string) {
  const p = PROVIDERS[id];
  if (!p) throw new HttpError(400, "This integration doesn't use an OAuth redirect.");
  const def = integrationDef(id);
  const u = new URL(p.authorizeUrl());
  u.searchParams.set("client_id", p.clientId()!);
  u.searchParams.set("redirect_uri", redirectUri(req, id));
  u.searchParams.set("response_type", "code");
  u.searchParams.set("scope", def.scopes.join(p.scopeSeparator ?? " "));
  u.searchParams.set("state", state);
  for (const [k, v] of Object.entries(p.extraAuthParams ?? {})) u.searchParams.set(k, v);
  return u.toString();
}

export interface TokenSet { access_token: string; refresh_token?: string; expires_in?: number; [k: string]: unknown }

async function tokenRequest(id: string, params: Record<string, string>): Promise<TokenSet> {
  const p = PROVIDERS[id];
  const form = new URLSearchParams(params);
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (p.clientAuth === "basic") headers.Authorization = `Basic ${Buffer.from(`${p.clientId()}:${p.clientSecret()}`).toString("base64")}`;
  else { form.set("client_id", p.clientId()!); form.set("client_secret", p.clientSecret()!); }
  const res = await fetch(p.tokenUrl(), { method: "POST", headers, body: form, cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as TokenSet & { error?: string };
  if (!res.ok || !body.access_token) throw new HttpError(502, `The provider refused the token request${body.error ? ` (${body.error})` : ""}.`);
  return body;
}

export const exchangeCode = (req: Request, id: string, code: string) =>
  tokenRequest(id, { grant_type: "authorization_code", code, redirect_uri: redirectUri(req, id) });

/** Stores tokens encrypted. Only the service role can read integration_tokens (RLS has no policies for it). */
export async function saveTokens(integrationId: string, businessId: string, t: TokenSet) {
  const { error } = await adminClient().from("integration_tokens").upsert({
    integration_id: integrationId, business_id: businessId,
    access_token_encrypted: encryptSecret(t.access_token),
    refresh_token_encrypted: t.refresh_token ? encryptSecret(t.refresh_token) : null,
    expires_at: t.expires_in ? new Date(Date.now() + (t.expires_in - 60) * 1000).toISOString() : null,
    updated_at: new Date().toISOString(),
  });
  if (error) throw new HttpError(500, "Couldn't store the connection securely.");
}

/** Returns a valid access token for a connected provider, refreshing it when it has expired. Server only. */
export async function getAccessToken(businessId: string, provider: string): Promise<string> {
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("id, status").eq("business_id", businessId).eq("provider", provider).maybeSingle();
  if (!integ || integ.status !== "connected") throw new HttpError(409, "That account isn't connected.");
  const { data: tok } = await admin.from("integration_tokens").select("*").eq("integration_id", integ.id).maybeSingle();
  if (!tok) throw new HttpError(409, "That connection needs to be set up again.");
  if (!tok.expires_at || new Date(tok.expires_at).getTime() > Date.now()) return decryptSecret(tok.access_token_encrypted);
  if (!tok.refresh_token_encrypted) throw new HttpError(409, "That connection expired. Reconnect it in My Business.");
  const fresh = await tokenRequest(provider, { grant_type: "refresh_token", refresh_token: decryptSecret(tok.refresh_token_encrypted) });
  await saveTokens(integ.id, businessId, { ...fresh, refresh_token: fresh.refresh_token ?? decryptSecret(tok.refresh_token_encrypted) });
  return fresh.access_token;
}
