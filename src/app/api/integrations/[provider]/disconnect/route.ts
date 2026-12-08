import { adminClient, requireMember, errorResponse, json } from "@/lib/server/auth";
import { integrationDef } from "@/lib/server/oauth";

/** Disconnects an integration and deletes its stored tokens. Owner only. Imported data stays. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider } = await params;
    integrationDef(provider);
    const ctx = await requireMember(req, null, ["owner"]);
    const admin = adminClient();
    const { data: integ } = await admin.from("integrations").select("id").eq("business_id", ctx.businessId).eq("provider", provider).maybeSingle();
    if (!integ) return json({ ok: true });
    await admin.from("integration_tokens").delete().eq("integration_id", integ.id);
    await admin.from("integrations").update({ status: "disconnected" }).eq("id", integ.id);
    await admin.from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, action: "disconnect", entity: "integration", entity_id: integ.id, before: { provider } });
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
