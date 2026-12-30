import "server-only";
import { INTEGRATIONS } from "../integrations";
import { HttpError, adminClient } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";
import { plaid } from "./connectors/plaid";
import { xeroConnections } from "./connectors/xero";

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
  google_drive: google(),
  google_docs: google(),
  google_sheets: google(),
  outlook: microsoft(),
  microsoft_calendar: microsoft(),
  onedrive: microsoft(),
  excel: microsoft(),
  teams: microsoft(),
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

/** Returns a valid access token for a connected provider, refreshing it when it has expired. Server only.
 *  With several accounts of the same service, uses the first one connected (mail drafts pass the exact account). */
export async function getAccessToken(businessId: string, provider: string): Promise<string> {
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("id, status").eq("business_id", businessId).eq("provider", provider).eq("status", "connected").order("created_at").limit(1).maybeSingle();
  if (!integ) throw new HttpError(409, "That account isn't connected.");
  return getAccessTokenFor(integ.id);
}

/** Thrown when a provider no longer accepts the stored grant: the person must reconnect. */
export class ReconnectRequired extends HttpError {
  constructor(message = "This connection expired or was revoked. Reconnect it in Integrations.") { super(409, message); }
}

/** Valid access token for one specific connected account. Marks the account "expired" if the refresh grant is dead. */
export async function getAccessTokenFor(integrationId: string): Promise<string> {
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("id, business_id, provider, status").eq("id", integrationId).maybeSingle();
  if (!integ || integ.status !== "connected") throw new ReconnectRequired("That account isn't connected.");
  const { data: tok } = await admin.from("integration_tokens").select("*").eq("integration_id", integ.id).maybeSingle();
  if (!tok) throw new ReconnectRequired("That connection needs to be set up again.");
  if (!tok.expires_at || new Date(tok.expires_at).getTime() > Date.now()) return decryptSecret(tok.access_token_encrypted);
  if (!tok.refresh_token_encrypted) {
    await markExpired(integ.id, "The access token expired and the provider didn't issue a refresh token.");
    throw new ReconnectRequired();
  }
  let fresh: TokenSet;
  try {
    fresh = await tokenRequest(integ.provider, { grant_type: "refresh_token", refresh_token: decryptSecret(tok.refresh_token_encrypted) });
  } catch (e) {
    // The app's own credentials are wrong or expired: nobody's access was revoked, so accounts stay connected and recover once it's fixed.
    if (e instanceof HttpError && /unauthorized_client|invalid_client/.test(e.message)) {
      console.error(`${integ.provider}: the provider rejected the server's client ID or secret`);
      throw new HttpError(502, "The provider rejected OwnerOS's own app credentials. The client ID or secret on the server needs updating; this account doesn't need to reconnect.");
    }
    if (e instanceof HttpError && /invalid_grant/.test(e.message)) {
      await markExpired(integ.id, "Access was revoked or expired at the provider.");
      throw new ReconnectRequired();
    }
    throw e;
  }
  await saveTokens(integ.id, integ.business_id, { ...fresh, refresh_token: fresh.refresh_token ?? decryptSecret(tok.refresh_token_encrypted) });
  return fresh.access_token;
}

export async function markExpired(integrationId: string, reason: string) {
  await adminClient().from("integrations").update({ status: "expired", last_error: reason, last_error_at: new Date().toISOString(), sync_status: "error" }).eq("id", integrationId);
}

/** The stored token whatever the connection's state, for repairing an expired bank connection. Server only. */
export async function storedAccessToken(integrationId: string): Promise<string | null> {
  const { data: tok } = await adminClient().from("integration_tokens").select("access_token_encrypted").eq("integration_id", integrationId).maybeSingle();
  return tok ? decryptSecret(tok.access_token_encrypted) : null;
}

/**
 * Two sets of books would count every invoice and expense twice, so a business connects one accounting company at a time.
 * Reconnecting the same company is always fine.
 */
export async function assertOnlyAccounting(businessId: string, provider: string, accountKey?: string) {
  if (!["quickbooks", "xero"].includes(provider)) return;
  const { data } = await adminClient().from("integrations").select("provider, account_key, account_label").eq("business_id", businessId).in("provider", ["quickbooks", "xero"]).in("status", ["connected", "expired"]);
  const other = (data ?? []).find((i) => i.provider !== provider || (accountKey !== undefined && i.account_key !== accountKey));
  if (other) throw new HttpError(409, `${other.account_label ?? integrationDef(other.provider).name} is already connected in ${integrationDef(other.provider).name}. Disconnect it and remove its data first, so nothing is counted twice.`);
}

const isGoogle = (provider: string) => !!PROVIDERS[provider]?.tokenUrl().includes("googleapis.com");

/** Google revokes the person's whole grant for the app, not one token, so another service using the same account would stop working too. */
async function sharesGoogleGrant(integrationId: string) {
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("account_key").eq("id", integrationId).maybeSingle();
  if (!integ?.account_key) return false;
  const { data } = await admin.from("integrations").select("id").eq("account_key", integ.account_key).eq("status", "connected").in("provider", Object.keys(PROVIDERS).filter(isGoogle)).neq("id", integrationId).limit(1);
  return !!data?.length;
}

/** Best-effort token revocation at the provider when someone disconnects. */
export async function revokeAtProvider(provider: string, integrationId: string): Promise<boolean> {
  const { data: tok } = await adminClient().from("integration_tokens").select("*").eq("integration_id", integrationId).maybeSingle();
  if (!tok) return false;
  const token = decryptSecret(tok.refresh_token_encrypted ?? tok.access_token_encrypted);
  try {
    if (provider === "plaid") { await plaid("/item/remove", { access_token: token }); return true; }
    if (provider === "xero") {
      // Remove only this organisation: revoking the whole grant would also cut off other organisations from the same sign-in.
      const { data: integ } = await adminClient().from("integrations").select("account_key").eq("id", integrationId).maybeSingle();
      const access = await getAccessTokenFor(integrationId);
      const conn = (await xeroConnections(access)).find((c) => c.tenantId === integ?.account_key);
      if (!conn) return false;
      const res = await fetch(`https://api.xero.com/connections/${encodeURIComponent(conn.id)}`, { method: "DELETE", headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(8000) });
      return res.ok;
    }
    if (isGoogle(provider)) {
      if (await sharesGoogleGrant(integrationId)) return false; // the stored token is still deleted
      const res = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000) });
      return res.ok;
    }
    if (provider === "quickbooks") {
      const p = PROVIDERS.quickbooks;
      const res = await fetch("https://developer.api.intuit.com/v2/oauth2/tokens/revoke", { method: "POST", headers: { Authorization: `Basic ${Buffer.from(`${p.clientId()}:${p.clientSecret()}`).toString("base64")}`, "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify({ token }), signal: AbortSignal.timeout(8000) });
      return res.ok;
    }
  } catch {
    /* revocation is best-effort; the stored token is deleted either way */
  }
  return false; // Microsoft has no per-token revoke for delegated access: remove the app at myapps.microsoft.com
}
