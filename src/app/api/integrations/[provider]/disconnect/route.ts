import { adminClient, requireMember, errorResponse, json } from "@/lib/server/auth";
import { integrationDef, revokeAtProvider } from "@/lib/server/oauth";
import { removeWebhook } from "@/lib/server/sync";

/**
 * Disconnects an integration: revokes access at the provider where it supports that, stops push notifications,
 * and deletes the stored tokens. Owner only. Imported data stays. With { integrationId } only that account is
 * disconnected; without it, every account of this service (the original behavior).
 */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    integrationDef(provider);
    const ctx = await requireMember(req, null, ["owner"]);
    const body = (await req.json().catch(() => ({}))) as { integrationId?: string };
    const admin = adminClient();
    let q = admin.from("integrations").select("id").eq("business_id", ctx.businessId).eq("provider", provider);
    if (body.integrationId) q = q.eq("id", body.integrationId);
    const { data: rows } = await q;
    let revoked = false;
    for (const integ of rows ?? []) {
      await removeWebhook(integ.id);
      revoked = (await revokeAtProvider(provider, integ.id)) || revoked;
      await admin.from("integration_tokens").delete().eq("integration_id", integ.id);
      await admin.from("integrations").update({ status: "disconnected", sync_status: "idle", sync_cursor: {}, webhook: {} }).eq("id", integ.id);
      await admin.from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, action: "disconnect", entity: "integration", entity_id: integ.id, before: { provider } });
    }
    return json({ ok: true, revoked });
  } catch (e) {
    return errorResponse(e);
  }
}
