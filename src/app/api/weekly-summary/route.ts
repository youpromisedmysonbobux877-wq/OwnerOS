import { requireMember, errorResponse, json, rateLimit, adminClient, HttpError } from "@/lib/server/auth";
import { emailConfigured } from "@/lib/server/email";
import { appOrigin } from "@/lib/server/oauth";
import { prepareWeekly, sendManual } from "@/lib/server/weekly-summary";
import { dayIn, validTimeZone } from "@/lib/weekly/schedule";

export const maxDuration = 60;

const fail = (e: unknown) => {
  const code = (e as { code?: string } | null)?.code;
  if (code === "42P01" || code === "PGRST205") return json({ error: "The weekly summary isn't set up in the database yet. Run migration 0006_weekly_summary.sql." }, 503);
  return errorResponse(e);
};

const ready = () => ({ email: emailConfigured(), schedule: Boolean(process.env.CRON_SECRET && process.env.SUPABASE_SERVICE_ROLE_KEY) });

/** This owner's setting, whether the site can send yet, and the last summary. */
export async function GET(req: Request) {
  try {
    const ctx = await requireMember(req, null, ["owner"]);
    const [settings, last] = await Promise.all([
      ctx.sb.from("weekly_summary_settings").select("enabled, weekday, timezone").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).maybeSingle(),
      ctx.sb.from("weekly_summaries").select("status, sent_at, created_at, error, kind").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (settings.error) throw settings.error;
    if (last.error) throw last.error;
    return json({ settings: settings.data, last: last.data, ready: ready(), to: ctx.email });
  } catch (e) { return fail(e); }
}

export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as { businessId?: string; enabled?: unknown; weekday?: unknown; timezone?: unknown };
    const ctx = await requireMember(req, body.businessId, ["owner"]);
    if (typeof body.enabled !== "boolean" || !Number.isInteger(body.weekday) || (body.weekday as number) < 0 || (body.weekday as number) > 6) throw new HttpError(400, "Choose a day of the week.");
    if (!validTimeZone(body.timezone)) throw new HttpError(400, "Unknown time zone.");
    const admin = adminClient();
    const { data: old, error: e1 } = await admin.from("weekly_summary_settings").select("enabled, weekday").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).maybeSingle();
    if (e1) throw e1;
    const now = new Date().toISOString();
    const restarted = !old || (body.enabled && !old.enabled) || old.weekday !== body.weekday;
    const { error } = await admin.from("weekly_summary_settings").upsert({
      business_id: ctx.businessId, user_id: ctx.userId, enabled: body.enabled, weekday: body.weekday, timezone: body.timezone, updated_at: now, ...(restarted ? { active_since: now } : {}),
    }, { onConflict: "business_id,user_id" });
    if (error) throw error;
    return json({ ok: true });
  } catch (e) { return fail(e); }
}

/** action "preview" returns the email without sending it; "send" emails it to the signed-in owner only. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { businessId?: string; action?: string; timezone?: unknown };
    const ctx = await requireMember(req, body.businessId, ["owner"]);
    const tz = validTimeZone(body.timezone) ? body.timezone : "UTC";
    rateLimit(`weekly:${ctx.userId}`, 6, 60_000);
    if (body.action === "preview") {
      const { subject, html } = await prepareWeekly(ctx, tz, appOrigin(req));
      return json({ subject, html });
    }
    if (body.action !== "send") throw new HttpError(400, "Unknown action.");
    if (!emailConfigured()) throw new HttpError(503, "Email sending isn't set up on this site yet.");
    const result = await sendManual(ctx, tz, appOrigin(req), dayIn(new Date(), tz)).catch((e) => {
      if (e instanceof HttpError || (e as { code?: string }).code) throw e;
      console.error("weekly summary send failed", e);
      throw new HttpError(502, "The summary couldn't be sent. Check the email settings and try again.");
    });
    if (result === "skipped") throw new HttpError(409, "There are no records to summarize yet. Add clients, invoices or tasks first.");
    return json({ ok: true, to: ctx.email });
  } catch (e) { return fail(e); }
}
