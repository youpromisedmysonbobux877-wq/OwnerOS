import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { InsightInputTables } from "../ai/types";
import type { AiRecommendation, Business } from "../types";
import { DEFAULT_SETTINGS } from "../data/seed";
import { renderWeeklyEmail } from "../weekly/email";
import { dueDay, weekBefore } from "../weekly/schedule";
import { buildWeeklySummary } from "../weekly/summary";
import { HttpError, adminClient, type AuthContext } from "./auth";
import { sendEmail } from "./email";
import { writeWeeklyText } from "./weekly-ai";

export interface WeeklySettingsRow { id: string; business_id: string; user_id: string; enabled: boolean; weekday: number; timezone: string; active_since: string }

/* ---------------------------------------------------------------------------
 * Data
 * ------------------------------------------------------------------------- */

const PAGE = 1000;
const MAX_ROWS = 50_000;

// supabase-js infers a new builder type per column list, so filters are typed by the few methods used here.
interface Query { eq(c: string, v: unknown): Query; not(c: string, op: string, v: unknown): Query; or(f: string): Query; order(c: string): Query; range(a: number, b: number): PromiseLike<{ data: unknown[] | null; error: { message: string } | null }> }
type Filter = (q: Query) => Query;

/** Every matching row, page by page. Throws on any error: a partial read would understate what clients owe. */
async function readAll(sb: SupabaseClient, businessId: string, table: string, columns = "*", filter: Filter = (q) => q) {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter((sb.from(table).select(columns) as unknown as Query).eq("business_id", businessId)).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`Couldn't read ${table}: ${error.message}`);
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
    if (rows.length >= MAX_ROWS) throw new Error(`Too many ${table} records to summarize.`);
  }
}

/** Reads only what the summary uses. Mail from accounts with AI access switched off is left out. */
async function loadWeeklyData(sb: SupabaseClient, businessId: string): Promise<InsightInputTables & { recommendations: AiRecommendation[] }> {
  const read = (table: string, columns?: string, filter?: Filter) => readAll(sb, businessId, table, columns, filter);
  const [clients, invoices, payments, expenses, records, deals, tasks, assignments, employees, goals, milestones, documents, timeEntries, timesheets, emails, projects, recommendations, muted] = await Promise.all([
    read("clients"), read("invoices"), read("payments"), read("expenses"), read("financial_records"), read("deals"), read("tasks"), read("task_assignments"),
    read("employees", "id,full_name"), read("goals"), read("milestones"), read("documents", "id,name,category,expires_at", (q) => q.not("expires_at", "is", null)),
    read("time_entries", "*", (q) => q.or("flagged.eq.true,clock_out.is.null")), read("timesheets", "*", (q) => q.eq("status", "submitted")),
    read("emails", "id,from_name,subject,action_required,unread,important,integration_id", (q) => q.eq("action_required", true).eq("unread", true)),
    read("projects"), read("ai_recommendations", "id,key,status"), read("integrations", "id", (q) => q.eq("ai_access", false)),
  ]);
  const off = new Set((muted as { id: string }[]).map((m) => m.id));
  return {
    clients, invoices, payments, expenses, records, deals, tasks, assignments, employees, goals, milestones, documents, timeEntries, timesheets, projects, recommendations,
    emails: (emails as { integration_id: string | null }[]).filter((e) => !e.integration_id || !off.has(e.integration_id)),
    interactions: [], events: [], // not used by the summary
  } as unknown as InsightInputTables & { recommendations: AiRecommendation[] };
}

/** Computes the week and renders the email. `ctx.sb` decides what can be read. */
export async function prepareWeekly(ctx: AuthContext, timezone: string, origin: string, day?: string) {
  const data = await loadWeeklyData(ctx.sb, ctx.businessId);
  const summary = buildWeeklySummary(data, {
    settings: { ...DEFAULT_SETTINGS, ...(ctx.business.settings ?? {}) }, currency: ctx.business.currency?.trim() || "USD", business: ctx.business.name, timezone, day,
  });
  const text = await writeWeeklyText(ctx, summary);
  return { summary, provider: text.provider, ...renderWeeklyEmail(summary, text, origin) };
}

/* ---------------------------------------------------------------------------
 * Sending
 * ------------------------------------------------------------------------- */

async function setRun(admin: SupabaseClient, id: string, patch: Record<string, unknown>) {
  const { error } = await admin.from("weekly_summaries").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(`Couldn't update the summary record: ${error.message}`);
}

/** Prepares and sends one summary for a run row that is already claimed. The recipient is always the account's own confirmed address. */
async function deliver(admin: SupabaseClient, runId: string, ctx: AuthContext, timezone: string, origin: string, day?: string): Promise<"sent" | "skipped"> {
  let handedOver = false;
  try {
    const { data: u, error } = await admin.auth.admin.getUserById(ctx.userId);
    if (error || !u.user?.email || !u.user.email_confirmed_at) throw new HttpError(400, "Your account has no confirmed email address.");
    const mail = await prepareWeekly(ctx, timezone, origin, day);
    if (!mail.summary.hasData) {
      await setRun(admin, runId, { status: "skipped", error: "No records in OwnerOS yet." });
      return "skipped";
    }
    await setRun(admin, runId, { status: "sending", written_by: mail.provider });
    handedOver = true;
    const { id } = await sendEmail({ to: u.user.email, subject: mail.subject, html: mail.html, text: mail.text, idempotencyKey: `weekly-summary/${runId}/${new Date().toISOString().slice(0, 10)}` });
    await setRun(admin, runId, { status: "sent", provider_message_id: id, sent_at: new Date().toISOString(), error: null });
    return "sent";
  } catch (e) {
    const message = (e instanceof Error ? e.message : "Unknown error").slice(0, 300);
    // A refusal (HttpError) is safe to retry. After a timeout the email may have gone out, so it stays "sending" and isn't repeated.
    const unknown = handedOver && !(e instanceof HttpError);
    await setRun(admin, runId, { status: unknown ? "sending" : "failed", error: message }).catch(() => console.error("weekly summary", runId, message));
    throw e;
  }
}

/** "Send me one now". Limited per day so it can't be used to flood an inbox. */
export async function sendManual(ctx: AuthContext, timezone: string, origin: string, day: string) {
  const admin = adminClient();
  const { count, error: e1 } = await admin.from("weekly_summaries").select("id", { count: "exact", head: true })
    .eq("user_id", ctx.userId).eq("kind", "manual").gte("created_at", new Date(Date.now() - 86_400_000).toISOString());
  if (e1) throw e1;
  if ((count ?? 0) >= 5) throw new HttpError(429, "You've sent yourself 5 summaries in the last day. Try again tomorrow.");
  const p = weekBefore(day);
  const { data, error } = await admin.from("weekly_summaries").insert({ business_id: ctx.businessId, user_id: ctx.userId, kind: "manual", period_start: p.start, period_end: p.end }).select("id").single();
  if (error) throw error;
  return deliver(admin, data.id, ctx, timezone, origin, day);
}

const MAX_ATTEMPTS = 3;
const STALE_MS = 15 * 60_000;

/** Takes ownership of this person's summary for the week, or returns null when it's done, in progress or out of retries. */
async function claim(admin: SupabaseClient, s: WeeklySettingsRow, day: string): Promise<string | null> {
  const p = weekBefore(day);
  const { data, error } = await admin.from("weekly_summaries").insert({ business_id: s.business_id, user_id: s.user_id, kind: "scheduled", period_start: p.start, period_end: p.end }).select("id").maybeSingle();
  if (data) return data.id;
  if (error?.code !== "23505") throw error ?? new Error("Couldn't record the summary.");
  const { data: row } = await admin.from("weekly_summaries").select("id, status, attempts, updated_at").eq("business_id", s.business_id).eq("user_id", s.user_id).eq("kind", "scheduled").eq("period_end", p.end).maybeSingle();
  if (!row || row.attempts >= MAX_ATTEMPTS) return null;
  const stale = row.status === "preparing" && Date.now() - new Date(row.updated_at).getTime() > STALE_MS;
  if (row.status !== "failed" && !stale) return null;
  // Matching on attempts makes this a compare-and-set: two overlapping runs can't both win.
  const { data: won } = await admin.from("weekly_summaries").update({ status: "preparing", attempts: row.attempts + 1, updated_at: new Date().toISOString() })
    .eq("id", row.id).eq("status", row.status).eq("attempts", row.attempts).select("id").maybeSingle();
  return won?.id ?? null;
}

/** Daily check: sends every summary due today, plus ones that failed in the last two days. */
export async function runWeeklySummaries(origin: string, budgetMs = 35_000) {
  const admin = adminClient();
  const deadline = Date.now() + budgetMs;
  const rows = [] as WeeklySettingsRow[];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin.from("weekly_summary_settings").select("*").eq("enabled", true).order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as WeeklySettingsRow[]));
    if ((data ?? []).length < PAGE) break;
  }
  const queue = rows.flatMap((s) => { const day = dueDay(s); return day ? [{ s, day }] : []; });
  const totals = { due: queue.length, sent: 0, skipped: 0, failed: 0, left: 0 };

  const one = async ({ s, day }: (typeof queue)[number]) => {
    try {
      // Ownership is checked again at send time: someone removed from the business gets nothing.
      const { data: m, error } = await admin.from("business_members").select("role, employee_id, businesses(*)").eq("business_id", s.business_id).eq("user_id", s.user_id).maybeSingle();
      if (error) throw error;
      if (m?.role !== "owner") { totals.skipped++; return; }
      const id = await claim(admin, s, day);
      if (!id) { totals.skipped++; return; }
      // No browser session here, so reads use the server's client. Every query filters by this business (and user) itself.
      const ctx: AuthContext = { userId: s.user_id, email: null, token: "", sb: admin, businessId: s.business_id, role: "owner", business: m.businesses as unknown as Business, employeeId: m.employee_id ?? null };
      totals[await deliver(admin, id, ctx, s.timezone, origin, day)]++;
    } catch (e) {
      totals.failed++;
      console.error("weekly summary failed", s.id, e instanceof Error ? e.message : e);
    }
  };
  // A few at a time. Anything not reached before the deadline is picked up by the next daily check.
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      if (Date.now() > deadline) { totals.left++; continue; }
      await one(next);
    }
  }));
  return totals;
}
