import { requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";
import { runSync, syncStale } from "@/lib/server/sync";

export const maxDuration = 60;

/**
 * Manual sync of one account ({ integrationId }), or "catch up" for accounts that haven't synced in 15 minutes ({ stale: true }),
 * which the Integrations page calls when it opens. Owners, and managers for accounts shared with them.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { businessId?: string; integrationId?: string; stale?: boolean };
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    rateLimit(`sync:${ctx.userId}`, 12, 60_000);
    const origin = appOrigin(req);
    if (body.integrationId) {
      const { data: integ } = await ctx.sb.from("integrations").select("id, connected_by, share_with_managers").eq("id", body.integrationId).eq("business_id", ctx.businessId).maybeSingle();
      if (!integ || (ctx.role !== "owner" && integ.connected_by !== ctx.userId && !integ.share_with_managers)) throw new HttpError(404, "Connection not found.");
      return json(await runSync(integ.id, "manual", origin));
    }
    if (body.stale) return json({ outcomes: await syncStale(ctx.businessId, 15 * 60_000, 40_000, origin) });
    throw new HttpError(400, "Nothing to sync.");
  } catch (e) {
    return errorResponse(e);
  }
}
