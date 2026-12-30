/** Renders the weekly summary as an email. Everything from the data or the AI is escaped: names and notes are never markup. */
import { formatMoney } from "../utils";
import { periodLabel, type WeeklySummary } from "./summary";

export interface WeeklyText { headline: string; overview: string; /** step id → one line on why it matters */ reasons: Record<string, string>; /** null when written by built-in rules */ writtenBy: string | null }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const MAX_PEOPLE = 8;

export function renderWeeklyEmail(s: WeeklySummary, t: WeeklyText, origin: string, opts: { demo?: boolean } = {}) {
  const money = (n: number) => formatMoney(n, s.currency);
  const period = periodLabel(s.start, s.end);
  const url = (path: string) => `${origin}${path}`;
  const people = s.owed.people.slice(0, MAX_PEOPLE);
  const rest = s.owed.people.slice(MAX_PEOPLE);
  const late = (p: WeeklySummary["owed"]["people"][number]) =>
    p.overdue > 0 ? `${p.overdue < p.balance ? `${money(p.overdue)} overdue, ` : "overdue, "}${p.daysLate} day${p.daysLate === 1 ? "" : "s"} late` : "not due yet";
  const restLine = rest.length ? `${rest.length} more owe${rest.length === 1 ? "s" : ""} ${money(rest.reduce((a, p) => a + p.balance, 0))}` : "";
  const footer = [
    opts.demo ? "This is a sample made from demo data." : `Figures come from your OwnerOS records, for ${period}. Amounts owed are as of today.`,
    t.writtenBy ? `Opening lines written by ${t.writtenBy} from those figures.` : "",
  ].filter(Boolean).join(" ");
  const subject = `${opts.demo ? "[Sample] " : ""}Your week at ${s.business.replace(/\s+/g, " ").trim()}: ${period}`;

  const h2 = (x: string) => `<tr><td style="padding:28px 0 8px;font-size:15px;font-weight:600;color:#14161c">${esc(x)}</td></tr>`;
  const row = (l: string, sub: string, r: string, rsub = "") =>
    `<tr><td style="padding:10px 0;border-top:1px solid #e6e8ee"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="font-size:14px;line-height:20px;color:#14161c">${l}${sub ? `<div style="font-size:13px;color:#5b6170">${sub}</div>` : ""}</td>${r ? `<td align="right" style="padding-left:16px;font-size:14px;line-height:20px;font-weight:600;color:#14161c;vertical-align:top"><span style="white-space:nowrap">${r}</span>${rsub ? `<div style="font-size:13px;font-weight:400;color:#5b6170">${rsub}</div>` : ""}</td>` : ""}</tr></table></td></tr>`;
  const note = (x: string) => `<tr><td style="padding:10px 0;border-top:1px solid #e6e8ee;font-size:14px;line-height:20px;color:#5b6170">${esc(x)}</td></tr>`;
  const link = (path: string, label: string) => `<a href="${esc(url(path))}" style="color:#3b4fd8;text-decoration:none">${esc(label)}</a>`;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;background:#f4f5f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="display:none;max-height:0;overflow:hidden">${esc(t.headline)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f8"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px"><tr><td style="padding:28px 24px 32px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td style="font-size:13px;color:#5b6170">${esc(s.business)}, ${esc(period)}${opts.demo ? " (demo data)" : ""}</td></tr>
<tr><td style="padding-top:6px;font-size:22px;line-height:28px;font-weight:600;color:#14161c">${esc(t.headline)}</td></tr>
${t.overview ? `<tr><td style="padding-top:8px;font-size:15px;line-height:23px;color:#363b47">${esc(t.overview)}</td></tr>` : ""}
${h2("What to do next")}
${s.steps.length ? s.steps.map((x) => row(link(x.link, x.title), esc(t.reasons[x.id] ?? x.detail), "")).join("\n") : note("Nothing needs your attention right now.")}
${h2(s.owed.total > 0 ? `Who owes you: ${money(s.owed.total)}` : "Who owes you")}
${people.length ? people.map((p) => row(esc(p.name), `${p.invoices} unpaid invoice${p.invoices === 1 ? "" : "s"}`, esc(money(p.balance)), esc(late(p)))).join("\n") : note("No unpaid invoices.")}
${restLine ? note(restLine) : ""}
${h2("What changed")}
${s.changes.length ? s.changes.map((c) => row(esc(c.label), "", esc(c.value), esc(c.note))).join("\n") : note("No activity was recorded last week.")}
<tr><td style="padding-top:28px"><a href="${esc(url("/dashboard"))}" style="display:inline-block;background:#14161c;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:10px 18px;border-radius:8px">Open OwnerOS</a></td></tr>
</table></td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td style="padding:16px 24px;font-size:12px;line-height:18px;color:#5b6170">${esc(footer)}<br>You get this because you turned on the weekly summary. ${link("/settings?tab=notifications", "Change the day or turn it off")}.</td></tr></table>
</td></tr></table></body></html>`;

  const text = [
    `${s.business}, ${period}`, "", t.headline, t.overview, "",
    "WHAT TO DO NEXT", ...(s.steps.length ? s.steps.map((x, n) => `${n + 1}. ${x.title}. ${t.reasons[x.id] ?? x.detail}\n   ${url(x.link)}`) : ["Nothing needs your attention right now."]), "",
    `WHO OWES YOU${s.owed.total > 0 ? `: ${money(s.owed.total)}` : ""}`, ...(people.length ? people.map((p) => `- ${p.name}: ${money(p.balance)} (${late(p)})`) : ["No unpaid invoices."]), ...(restLine ? [`- ${restLine}`] : []), "",
    "WHAT CHANGED", ...(s.changes.length ? s.changes.map((c) => `- ${c.label}: ${c.value} (${c.note})`) : ["No activity was recorded last week."]), "",
    `Open OwnerOS: ${url("/dashboard")}`, "", footer, `Change the day or turn it off: ${url("/settings?tab=notifications")}`,
  ].join("\n");
  return { subject, html, text };
}
