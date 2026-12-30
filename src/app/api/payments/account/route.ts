import { adminClient, errorResponse, HttpError, json, rateLimit, requireMember, type AuthContext } from "@/lib/server/auth";
import { missingEmailEnv } from "@/lib/server/email";
import { appOrigin } from "@/lib/server/oauth";
import { connectStripe, disconnectStripe, getAccount, missingPaymentEnv } from "@/lib/server/payments";

export const maxDuration = 60;

async function status(ctx: AuthContext) {
  const missing = missingPaymentEnv();
  const base = { missing, emailMissing: missingEmailEnv(), cronMissing: !process.env.CRON_SECRET };
  if (missing.length) return { ...base, account: null, reminders: { enabled: false, daysAfter: [1, 7, 14] } };
  const [a, { data: r }] = await Promise.all([getAccount(ctx.businessId), adminClient().from("invoice_reminder_settings").select("enabled, days_after").eq("business_id", ctx.businessId).maybeSingle()]);
  return {
    ...base,
    account: a && { status: a.status, livemode: a.livemode, keyHint: a.key_hint, instant: !!a.webhook_id, lastError: a.last_error, connectedAt: a.created_at },
    reminders: { enabled: r?.enabled ?? false, daysAfter: r?.days_after ?? [1, 7, 14] },
  };
}

const audit = (ctx: AuthContext, action: string, after?: object) =>
  adminClient().from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, actor_name: ctx.email ?? "", action, entity: "payment_account", after });

/** Online payment setup for the owner. The Stripe key goes in and never comes back out. */
export async function GET(req: Request) {
  try { return json(await status(await requireMember(req, null, ["owner"]))); } catch (e) { return errorResponse(e); }
}

export async function POST(req: Request) {
  try {
    const ctx = await requireMember(req, null, ["owner"]);
    rateLimit(`stripe:${ctx.userId}`, 20, 10 * 60_000);
    const missing = missingPaymentEnv();
    if (missing.length) return json({ error: "The server isn't ready for payments yet.", missing }, 412);
    const { apiKey } = (await req.json().catch(() => ({}))) as { apiKey?: unknown };
    if (typeof apiKey !== "string") throw new HttpError(400, "Paste your Stripe key.");
    await connectStripe(ctx.businessId, ctx.business.currency, apiKey, appOrigin(req));
    await audit(ctx, "connect", { provider: "stripe" });
    return json(await status(ctx));
  } catch (e) { return errorResponse(e); }
}

export async function DELETE(req: Request) {
  try {
    const ctx = await requireMember(req, null, ["owner"]);
    await disconnectStripe(ctx.businessId);
    await audit(ctx, "disconnect");
    return json(await status(ctx));
  } catch (e) { return errorResponse(e); }
}
