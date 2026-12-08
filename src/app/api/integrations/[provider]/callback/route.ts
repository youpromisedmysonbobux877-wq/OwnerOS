import { adminClient, HttpError } from "@/lib/server/auth";
import { appOrigin, exchangeCode, integrationDef, saveTokens } from "@/lib/server/oauth";
import { verifyState } from "@/lib/server/crypto";

/** OAuth redirect target. Verifies the signed state and the CSRF cookie, then stores the tokens encrypted. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const url = new URL(req.url);
  const back = (q: string) => {
    const r = Response.redirect(`${appOrigin(req)}/business?tab=connections&${q}`, 303);
    const out = new Response(null, { status: 303, headers: r.headers });
    out.headers.append("Set-Cookie", "owneros_oauth=; Path=/api/integrations; HttpOnly; Secure; SameSite=Lax; Max-Age=0");
    return out;
  };
  try {
    const def = integrationDef(provider);
    if (url.searchParams.get("error")) return back(`error=${encodeURIComponent(`${def.name} connection was cancelled.`)}`);
    const state = verifyState(url.searchParams.get("state"));
    const cookie = req.headers.get("cookie")?.match(/(?:^|;\s*)owneros_oauth=([^;]+)/)?.[1];
    if (!state || state.p !== provider || !cookie || cookie !== state.n) throw new HttpError(400, "This connection link expired. Start again.");
    const code = url.searchParams.get("code");
    if (!code) throw new HttpError(400, "The provider didn't return an authorization code.");

    const admin = adminClient();
    const { data: member } = await admin.from("business_members").select("role").eq("business_id", state.b).eq("user_id", state.u).maybeSingle();
    if (member?.role !== "owner") throw new HttpError(403, "Only the owner can connect accounts.");

    const tokens = await exchangeCode(req, provider, code);
    const label = (url.searchParams.get("realmId") && `Company ${url.searchParams.get("realmId")}`) || (tokens.stripe_user_id as string | undefined) || null;
    const { data: integ, error } = await admin.from("integrations")
      .upsert({ business_id: state.b, provider, status: "connected", scopes: def.scopes, account_label: label }, { onConflict: "business_id,provider" })
      .select("id").single();
    if (error || !integ) throw new HttpError(500, "Couldn't save the connection.");
    await saveTokens(integ.id, state.b, tokens);
    await admin.from("audit_logs").insert({ business_id: state.b, actor_id: state.u, action: "connect", entity: "integration", entity_id: integ.id, after: { provider, scopes: def.scopes } });
    return back(`connected=${provider}`);
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : "Something went wrong while connecting.";
    if (!(e instanceof HttpError)) console.error(e);
    return back(`error=${encodeURIComponent(msg)}`);
  }
}
