import "server-only";
import { adminClient, HttpError } from "./auth";
import { emailConfigured, sendEmail } from "./email";
import { dueStep, invoiceEmail, oldestReminderAge, reminderEmail, type InvoiceForEmail } from "./invoice-emails";
import { payUrl, reconcileCheckouts } from "./payments";

const DAY = 86400_000;
const MAX_ATTEMPTS = 3;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const nowIso = () => new Date().toISOString();

interface InvoiceRow extends InvoiceForEmail { id: string; business_id: string; status: string; clients: { name: string; email: string | null } | null }
const INVOICE = "id, business_id, number, total, amount_paid, due_date, notes, items, status, clients(name, email)";

async function finish(id: string, patch: Record<string, unknown>) {
  await adminClient().from("invoice_emails").update({ ...patch, updated_at: nowIso() }).eq("id", id);
}

/** Emails one invoice to its client because the owner asked to. A draft becomes "sent" only if the email goes out. */
export async function sendInvoice(businessId: string, invoiceId: string, business: { name: string; currency: string }, replyTo: string | null, origin: string) {
  const admin = adminClient();
  const { data } = await admin.from("invoices").select(INVOICE).eq("business_id", businessId).eq("id", invoiceId).maybeSingle();
  const inv = data as unknown as InvoiceRow | null;
  if (!inv) throw new HttpError(404, "Invoice not found.");
  if (inv.status === "void" || (inv.status !== "draft" && inv.total - inv.amount_paid <= 0.005)) throw new HttpError(409, "Only invoices with a balance can be emailed.");
  const to = inv.clients?.email?.trim() ?? "";
  if (!EMAIL.test(to)) throw new HttpError(400, inv.clients ? `Add an email address for ${inv.clients.name} first.` : "Choose a client for this invoice first.");

  const { data: log, error } = await admin.from("invoice_emails").insert({ business_id: businessId, invoice_id: inv.id, kind: "invoice", to_email: to }).select("id").single();
  if (error) throw new HttpError(500, "Couldn't start sending.");
  const wasDraft = inv.status === "draft";
  if (wasDraft) await admin.from("invoices").update({ status: "sent" }).eq("id", inv.id); // the pay link only exists for sent invoices
  try {
    const url = await payUrl(inv.id, origin);
    const mail = invoiceEmail({ invoice: inv, businessName: business.name, currency: business.currency, clientName: inv.clients!.name, payUrl: url });
    // The same invoice within one minute is a double click, not a second request.
    const { id } = await sendEmail({ ...mail, to, fromName: business.name, replyTo: replyTo ?? undefined, idempotencyKey: `invoice-${inv.id}-${Math.floor(Date.now() / 60_000)}` });
    await finish(log.id, { status: "sent", provider_id: id, sent_at: nowIso() });
    return { to, payLink: !!url };
  } catch (e) {
    if (wasDraft) await admin.from("invoices").update({ status: "draft" }).eq("id", inv.id).eq("status", "sent");
    await finish(log.id, { status: "failed", error: (e as Error).message.slice(0, 500) });
    throw e;
  }
}

/** Reserves a reminder so overlapping runs can't both send it. Returns the log id, or null if it's taken or done. */
async function claim(inv: InvoiceRow, step: number, to: string): Promise<string | null> {
  const admin = adminClient();
  const { data, error } = await admin.from("invoice_emails").insert({ business_id: inv.business_id, invoice_id: inv.id, kind: "reminder", step, to_email: to }).select("id").single();
  if (data) return data.id;
  if (error?.code !== "23505") throw new Error(error?.message);
  const { data: prev } = await admin.from("invoice_emails").select("id, status, attempts, updated_at").eq("invoice_id", inv.id).eq("kind", "reminder").eq("step", step).single();
  const stuck = prev?.status === "sending" && Date.now() - new Date(prev.updated_at).getTime() > 3600_000;
  if (!prev || prev.attempts >= MAX_ATTEMPTS || !(prev.status === "failed" || stuck)) return null;
  const { data: again } = await admin.from("invoice_emails").update({ status: "sending", attempts: prev.attempts + 1, to_email: to, error: null, updated_at: nowIso() }).eq("id", prev.id).eq("attempts", prev.attempts).select("id");
  return again?.[0]?.id ?? null;
}

/** Daily job: confirm outstanding payments first, then remind clients of businesses that switched reminders on. */
export async function runReminders(origin: string, budgetMs = 50_000) {
  const deadline = Date.now() + budgetMs;
  const checked = await reconcileCheckouts(Date.now() + budgetMs / 2);
  const result = { checked, sent: 0, failed: 0 };
  if (!emailConfigured()) return result;
  const admin = adminClient();
  const { data: settings, error } = await admin.from("invoice_reminder_settings").select("business_id, days_after, businesses(name, currency, owner_id)").eq("enabled", true);
  if (error) throw new Error(error.message);

  const today = Date.parse(nowIso().slice(0, 10));
  const ymd = (daysAgo: number) => new Date(today - daysAgo * DAY).toISOString().slice(0, 10);
  for (const s of settings) {
    const biz = s.businesses as unknown as { name: string; currency: string; owner_id: string };
    const steps = s.days_after as number[];
    const { data: owner } = await admin.from("profiles").select("email").eq("id", biz.owner_id).maybeSingle();
    const { data: invoices, error: invErr } = await admin.from("invoices").select(INVOICE).eq("business_id", s.business_id).in("status", ["sent", "partial"]).neq("source", "connected").eq("reminders_paused", false)
      .lte("due_date", ymd(steps[0])).gte("due_date", ymd(oldestReminderAge(steps))).order("due_date").limit(1000);
    if (invErr) { console.error("reminders skipped", s.business_id, invErr.message); continue; }
    const { data: clearing } = await admin.from("invoice_checkouts").select("invoice_id").eq("business_id", s.business_id).eq("status", "processing");
    const waiting = new Set((clearing ?? []).map((c) => c.invoice_id));

    for (const inv of invoices as unknown as InvoiceRow[]) {
      if (Date.now() > deadline) return result;
      const days = Math.round((today - Date.parse(inv.due_date)) / DAY);
      const step = dueStep(days, steps);
      const to = inv.clients?.email?.trim() ?? "";
      if (!step || inv.total - inv.amount_paid <= 0.005 || waiting.has(inv.id) || !EMAIL.test(to)) continue;
      let logId: string | null = null;
      try {
        logId = await claim(inv, step, to);
        if (!logId) continue;
        const mail = reminderEmail({ invoice: inv, businessName: biz.name, currency: biz.currency, clientName: inv.clients!.name, days, payUrl: await payUrl(inv.id, origin) });
        const { id } = await sendEmail({ ...mail, to, fromName: biz.name, replyTo: owner?.email || undefined, idempotencyKey: `reminder-${logId}` });
        await finish(logId, { status: "sent", provider_id: id, sent_at: nowIso() });
        result.sent++;
      } catch (e) {
        result.failed++;
        console.error("reminder failed", inv.id, (e as Error).message);
        if (logId) await finish(logId, { status: "failed", error: (e as Error).message.slice(0, 500) });
      }
    }
  }
  return result;
}
