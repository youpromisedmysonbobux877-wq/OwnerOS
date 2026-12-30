import { requireMember, errorResponse, json, rateLimit } from "@/lib/server/auth";
import { createLinkToken } from "@/lib/server/bank";
import { appOrigin, missingEnv } from "@/lib/server/oauth";

/** Opens Plaid's bank sign-in. Owner only. Returns { linkToken }, or { missing } when credentials aren't set. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { integrationId?: string };
    const ctx = await requireMember(req, null, ["owner"]);
    rateLimit(`connect:${ctx.userId}`, 10, 60_000);
    const missing = missingEnv("plaid");
    if (missing.length) return json({ error: "Plaid isn't configured on the server yet.", missing }, 412);
    return json({ linkToken: await createLinkToken(ctx, appOrigin(req), body.integrationId) });
  } catch (e) {
    return errorResponse(e);
  }
}
