import "server-only";
import { HttpError } from "./auth";

/**
 * Outgoing email for the whole app (invoices, reminders, weekly summaries), sent through Resend.
 * Needs RESEND_API_KEY and EMAIL_FROM. Nothing here decides when to send: callers do, and only for
 * messages a person asked for or a schedule the owner switched on.
 */
export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Resend drops repeats of the same key for 24 hours, so a retried job can't send twice. */
  idempotencyKey?: string;
  replyTo?: string;
  /** Sender name people see, e.g. the business name. The address always stays EMAIL_FROM. */
  fromName?: string;
}

export function missingEmailEnv(): string[] {
  return ["RESEND_API_KEY", "EMAIL_FROM"].filter((n) => !process.env[n]);
}
export const emailConfigured = (): boolean => missingEmailEnv().length === 0;

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

function fromHeader(name?: string): string {
  const from = process.env.EMAIL_FROM!.trim();
  if (!name) return from;
  const address = from.match(/<([^>]+)>/)?.[1] ?? from;
  const safe = oneLine(name).replace(/["<>\\]/g, "").trim();
  return safe ? `"${safe}" <${address}>` : from;
}

/** Sends one email. Throws when it isn't configured or the provider refuses it, so callers never report a false "sent". */
export async function sendEmail(m: EmailMessage): Promise<{ id: string | null }> {
  const missing = missingEmailEnv();
  if (missing.length) throw new HttpError(503, `Email isn't set up on the server yet (${missing.join(", ")}).`);
  const request = () => fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", ...(m.idempotencyKey ? { "Idempotency-Key": m.idempotencyKey } : {}) },
    body: JSON.stringify({ from: fromHeader(m.fromName), to: [m.to], subject: oneLine(m.subject), html: m.html, text: m.text, ...(m.replyTo ? { reply_to: m.replyTo } : {}) }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  let res = await request();
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after") ?? 1);
    await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(wait) ? wait : 1, 5) * 1000));
    res = await request();
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok) throw new HttpError(502, `The email couldn't be sent${body.message ? `: ${body.message}` : "."}`);
  return { id: body.id ?? null };
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export interface EmailContent {
  businessName: string;
  heading: string;
  paragraphs: string[];
  button?: { label: string; url: string };
  footer?: string;
}

/** Plain, client-safe layout (inline styles, no images). All content is escaped. */
export function renderEmail(c: EmailContent): { html: string; text: string } {
  const e = escapeHtml;
  const p = c.paragraphs.map((x) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#2b2e3a">${e(x).replace(/\n/g, "<br>")}</p>`).join("");
  const button = c.button ? `<p style="margin:22px 0"><a href="${e(c.button.url)}" style="display:inline-block;background:#1b1d2b;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 22px;border-radius:10px">${e(c.button.label)}</a></p>` : "";
  const footer = c.footer ? `<p style="margin:22px 0 0;padding-top:16px;border-top:1px solid #e6e7ee;font-size:12.5px;line-height:1.5;color:#6b6f80">${e(c.footer)}</p>` : "";
  const html = `<!doctype html><html><body style="margin:0;background:#f4f5f8;padding:28px 14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"><div style="max-width:540px;margin:0 auto;background:#ffffff;border:1px solid #e6e7ee;border-radius:16px;padding:28px"><p style="margin:0 0 18px;font-size:13px;font-weight:600;color:#6b6f80">${e(c.businessName)}</p><h1 style="margin:0 0 14px;font-size:20px;line-height:1.3;color:#12131c">${e(c.heading)}</h1>${p}${button}${footer}</div></body></html>`;
  const text = [c.businessName, "", c.heading, "", ...c.paragraphs.flatMap((x) => [x, ""]), ...(c.button ? [`${c.button.label}: ${c.button.url}`, ""] : []), ...(c.footer ? [c.footer] : [])].join("\n").trim();
  return { html, text };
}
