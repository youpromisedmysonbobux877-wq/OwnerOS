import { after } from "next/server";
import { adminClient, HttpError } from "@/lib/server/auth";
import { appOrigin, assertOnlyAccounting, exchangeCode, integrationDef, saveTokens } from "@/lib/server/oauth";
import { verifyState } from "@/lib/server/crypto";
import { CONNECTORS, runSync } from "@/lib/server/sync";

export const maxDuration = 60;

/** OAuth redirect target. Verifies the signed state and the CSRF cookie, then stores the tokens encrypted. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const url = new URL(req.url);
  const state = (() => { try { return verifyState(url.searchParams.get("state")); } catch { return null; } })();
  const back = (q: string) => {
    const target = state?.r === "hub" ? `${appOrigin(req)}/integrations?tab=connected&${q}` : `${appOrigin(req)}/business?tab=connections&${q}`;
    const out = new Response(null, { status: 303, headers: { Location: target } });
    out.headers.append("Set-Cookie", "owneros_oauth=; Path=/api/integrations; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    return out;
  };
  try {
    const def = integrationDef(provider);
    if (url.searchParams.get("error")) return back(`error=${encodeURIComponent(`${def.name} connection was cancelled.`)}`);
    const cookie = req.headers.get("cookie")?.match(/(?:^|;\s*)owneros_oauth=([^;]+)/)?.[1];
    if (!state || state.p !== provider || !cookie || cookie !== state.n) throw new HttpError(400, "This connection link expired. Start again.");
    const code = url.searchParams.get("code");
    if (!code) throw new HttpError(400, "The provider didn't return an authorization code.");

    const admin = adminClient();
    const { data: member } = await admin.from("business_members").select("role").eq("business_id", state.b).eq("user_id", state.u).maybeSingle();
    if (member?.role !== "owner") throw new HttpError(403, "Only the owner can connect accounts.");

    const tokens = await exchangeCode(req, provider, code);
    // Which account was connected, so a second Gmail or Drive account becomes its own connection instead of replacing the first.
    const connector = CONNECTORS[provider];
    const realm = url.searchParams.get("realmId");
    const identity = connector ? await connector.identity(tokens.access_token, { realmId: realm }).catch((e) => { if (e instanceof HttpError && e.status === 400) throw e; return null; }) : null;
    if (connector && !identity) throw new HttpError(502, `Connected, but ${def.name} didn't say which account it was. Try again.`);
    const accountKey = identity?.key ?? realm ?? (tokens.stripe_user_id as string | undefined) ?? "";
    await assertOnlyAccounting(state.b, provider, accountKey);
    const label = identity?.label ?? (realm && `Company ${realm}`) ?? (tokens.stripe_user_id as string | undefined) ?? null;
    const grantedScopes = typeof tokens.scope === "string" ? tokens.scope.split(/[ ,]+/).filter(Boolean) : def.scopes;

    const { data: integ, error } = await admin.from("integrations")
      .upsert({
        business_id: state.b, provider, status: "connected", scopes: grantedScopes, account_label: label, account_key: accountKey,
        account_email: identity?.email ?? null, connected_by: state.u, last_error: null, last_error_at: null, sync_status: "idle", updated_at: new Date().toISOString(),
      }, { onConflict: "business_id,provider,account_key" })
      .select("id").single();
    if (error || !integ) throw new HttpError(500, "Couldn't save the connection.");
    await saveTokens(integ.id, state.b, tokens);
    await admin.from("audit_logs").insert({ business_id: state.b, actor_id: state.u, action: "connect", entity: "integration", entity_id: integ.id, after: { provider, account: label, scopes: grantedScopes } });
    // Initial sync runs after the redirect so the person isn't kept waiting.
    if (connector) { const origin = appOrigin(req); after(() => runSync(integ.id, "initial", origin).then(() => undefined)); }
    return back(`connected=${provider}`);
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : "Something went wrong while connecting.";
    if (!(e instanceof HttpError)) console.error(e);
    return back(`error=${encodeURIComponent(msg)}`);
  }
}
