import { requireMember, errorResponse, json, rateLimit } from "@/lib/server/auth";
import { assertOnlyAccounting, authorizeUrl, integrationDef, missingEnv, PROVIDERS } from "@/lib/server/oauth";
import { randomToken, signState } from "@/lib/server/crypto";

/** Starts an OAuth connection. Owner only. Returns { url } to redirect to, or { missing } when credentials aren't set. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    const def = integrationDef(provider);
    const ctx = await requireMember(req, null, ["owner"]);
    rateLimit(`connect:${ctx.userId}`, 10, 60_000);
    const missing = missingEnv(provider);
    if (missing.length) return json({ error: `${def.name} isn't configured on the server yet.`, missing }, 412);
    if (def.availability === "planned" || !PROVIDERS[provider]) return json({ error: provider === "plaid" ? "Banks connect through Plaid's own window. Reload the page and choose Connect again." : `${def.name} isn't available yet.` }, 501);
    await assertOnlyAccounting(ctx.businessId, provider);
    const opts = (await req.json().catch(() => ({}))) as { returnTo?: string };
    const nonce = randomToken();
    const state = signState({ b: ctx.businessId, u: ctx.userId, p: provider, n: nonce, exp: Date.now() + 10 * 60_000, ...(opts.returnTo === "hub" ? { r: "hub" as const } : {}) });
    const res = json({ url: authorizeUrl(req, provider, state) });
    res.headers.append("Set-Cookie", `owneros_oauth=${nonce}; Path=/api/integrations; HttpOnly; Secure; SameSite=Lax; Max-Age=600`);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
