import { adminClient, errorResponse, HttpError, json, requireMember } from "@/lib/server/auth";
import { missingEmailEnv } from "@/lib/server/email";
import { cleanSteps } from "@/lib/server/invoice-emails";

/** Turns automatic late-invoice reminders on or off and sets the schedule. Owner only: this emails clients. */
export async function PUT(req: Request) {
  try {
    const ctx = await requireMember(req, null, ["owner"]);
    const body = (await req.json().catch(() => ({}))) as { enabled?: unknown; daysAfter?: unknown };
    const enabled = body.enabled === true;
    const daysAfter = cleanSteps(body.daysAfter);
    const missing = [...missingEmailEnv(), ...(process.env.CRON_SECRET ? [] : ["CRON_SECRET"])];
    if (enabled && missing.length) return json({ error: "Email isn't set up on the server yet, so reminders can't be sent.", missing }, 412);
    const { error } = await adminClient().from("invoice_reminder_settings").upsert({ business_id: ctx.businessId, enabled, days_after: daysAfter, updated_at: new Date().toISOString() });
    if (error) throw new HttpError(500, "Couldn't save the reminder settings.");
    await adminClient().from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, actor_name: ctx.email ?? "", action: "update", entity: "invoice_reminders", after: { enabled, daysAfter } });
    return json({ enabled, daysAfter });
  } catch (e) { return errorResponse(e); }
}
