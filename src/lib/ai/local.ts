/** Rule-based assistant used in the demo, and as a fallback when no AI model is configured.
 *  Every number it states comes straight from the snapshot; it never estimates silently. */
import type { Snapshot } from "./snapshot";
import type { TaskProposal } from "./types";
import { formatMoney, formatPercent } from "../utils";

export interface LocalReply { text: string; proposals: TaskProposal[] }

const has = (q: string, ...words: string[]) => words.some((w) => q.includes(w));

export function localAnswer(question: string, s: Snapshot): LocalReply {
  const q = question.toLowerCase();
  const f = s.finance as Record<string, unknown>;
  const fin = "revenue_last_12_months" in f ? (f as unknown as {
    currency: string; revenue_last_12_months: number; expenses_last_12_months: number; net_income_last_12_months: number; profit_margin_12m_pct: number | null;
    revenue_last_full_month: number; expenses_last_full_month: number; profit_last_full_month: number; revenue_change_vs_prior_month_pct: number | null; revenue_month_to_date: number;
    accounts_receivable: number; overdue_amount: number; overdue_invoice_count: number; cash_balance: number | string;
    top_clients_by_revenue_12m: { client: string; revenue: number }[]; expense_categories_12m: { category: string; amount: number }[];
    expense_anomalies: { category: string; amount: number; trailing_avg: number; change_pct: number }[];
    overdue_invoices: { number: string; client: string; balance: number; days_overdue: number }[];
    monthly_series: { month: string; revenue: number; expenses: number; profit: number }[];
  }) : null;
  const m = (n: number) => formatMoney(n, fin?.currency);
  const proposals: TaskProposal[] = [];
  const lines: string[] = [];
  const noFinance = () => lines.push(String(f.note ?? "I don't have financial data to answer that."));

  if (has(q, "invoice", "who owes", "unpaid", "receivable", "collect")) {
    if (!fin) noFinance();
    else if (!fin.overdue_invoices.length) lines.push(`No invoices are overdue. Accounts receivable stands at **${m(fin.accounts_receivable)}**.`);
    else {
      lines.push(`**${m(fin.overdue_amount)}** is overdue across ${fin.overdue_invoice_count} invoice${fin.overdue_invoice_count > 1 ? "s" : ""}:`);
      for (const i of fin.overdue_invoices.slice(0, 6)) lines.push(`- ${i.number} · ${i.client} · ${m(i.balance)} · ${i.days_overdue} days overdue`);
      lines.push("", "I can turn the follow-ups into tasks for you.");
      for (const i of fin.overdue_invoices.slice(0, 3)) proposals.push({ title: `Follow up on ${i.number} (${i.client})`, description: `${m(i.balance)} is ${i.days_overdue} days overdue.`, priority: i.days_overdue > 30 ? "high" : "medium" });
    }
  } else if (has(q, "expense", "spend", "cost", "cut")) {
    if (!fin) noFinance();
    else {
      lines.push(`Expenses were **${m(fin.expenses_last_full_month)}** last month and **${m(fin.expenses_last_12_months)}** over the last 12 months. Biggest categories:`);
      for (const c of fin.expense_categories_12m.slice(0, 5)) lines.push(`- ${c.category}: ${m(c.amount)}`);
      if (fin.expense_anomalies.length) { lines.push("", "Unusual spending:"); for (const a of fin.expense_anomalies) lines.push(`- ${a.category}: ${m(a.amount)} vs a ${m(a.trailing_avg)} average (${formatPercent(a.change_pct, 0, true)})`); proposals.push({ title: `Review ${fin.expense_anomalies[0].category} spending`, priority: "medium" }); }
    }
  } else if (has(q, "revenue", "sales", "how are we doing", "how is the business", "profit", "margin", "financial", "money", "summar")) {
    if (!fin) noFinance();
    else {
      lines.push(`Here's where things stand for **${s.business}**:`);
      lines.push(`- Revenue last month: **${m(fin.revenue_last_full_month)}**${fin.revenue_change_vs_prior_month_pct != null ? ` (${formatPercent(fin.revenue_change_vs_prior_month_pct, 0, true)} vs the month before)` : ""}`);
      lines.push(`- Expenses last month: ${m(fin.expenses_last_full_month)}, so profit was **${m(fin.profit_last_full_month)}**`);
      lines.push(`- Last 12 months: ${m(fin.revenue_last_12_months)} revenue, ${m(fin.net_income_last_12_months)} net${fin.profit_margin_12m_pct != null ? ` (${formatPercent(fin.profit_margin_12m_pct, 1)} margin)` : ""}`);
      lines.push(`- Month to date: ${m(fin.revenue_month_to_date)} invoiced`);
      lines.push(`- Cash: ${typeof fin.cash_balance === "number" ? m(fin.cash_balance) : fin.cash_balance}; receivables ${m(fin.accounts_receivable)} (${m(fin.overdue_amount)} overdue)`);
      if (fin.top_clients_by_revenue_12m[0]) lines.push(`- Top client: ${fin.top_clients_by_revenue_12m[0].client} (${m(fin.top_clients_by_revenue_12m[0].revenue)} over 12 months)`);
    }
  } else if (has(q, "client", "customer", "relationship", "follow up", "follow-up")) {
    const att = s.clients.list.filter((c) => c.relationship_health === "needs attention" || (c.last_interaction_days_ago ?? 0) > 30);
    lines.push(`You have **${s.clients.active} active clients** and ${s.clients.leads} leads or prospects.`);
    if (att.length) { lines.push("", "These relationships could use attention:"); for (const c of att.slice(0, 6)) lines.push(`- ${c.company ?? c.name}${c.last_interaction_days_ago != null ? ` · last contact ${c.last_interaction_days_ago} days ago` : ""}`); for (const c of att.slice(0, 3)) proposals.push({ title: `Check in with ${c.company ?? c.name}`, priority: "medium" }); }
    if (s.pipeline.open_deals.length) lines.push("", `Open pipeline: ${s.pipeline.open_deals.length} deals worth ${m(s.pipeline.open_deals.reduce((a, d) => a + d.value, 0))}.`);
  } else if (has(q, "task", "overdue", "deadline", "project", "behind")) {
    lines.push(`There are **${s.tasks.open} open tasks**, ${s.tasks.overdue.length} overdue and ${s.tasks.due_next_7_days.length} due in the next week. ${s.tasks.completed_last_7_days} were completed in the last 7 days.`);
    if (s.tasks.overdue.length) { lines.push("", "Overdue:"); for (const t of s.tasks.overdue.slice(0, 6)) lines.push(`- ${t.title} (due ${t.due}${t.assignees.length ? `, ${t.assignees.join(", ")}` : ""})`); }
    if (s.tasks.under_review.length) lines.push("", `Waiting for your review: ${s.tasks.under_review.join("; ")}.`);
  } else if (has(q, "team", "employee", "hours", "who is working", "clocked", "timesheet", "workload")) {
    const on = s.team.people.filter((p) => p.clocked_in_now);
    lines.push(`${on.length} of ${s.team.people.length} people are clocked in right now${on.length ? ` (${on.map((p) => p.name).join(", ")})` : ""}.`);
    lines.push(`${s.team.timesheets_awaiting_approval} timesheets are awaiting approval and ${s.team.flagged_time_entries} time entries are flagged.`);
    const busiest = [...s.team.people].sort((a, b) => b.open_tasks - a.open_tasks).slice(0, 3);
    if (busiest.length) lines.push(`Most open tasks: ${busiest.map((p) => `${p.name} (${p.open_tasks})`).join(", ")}. That's workload, not a measure of performance.`);
  } else if (has(q, "goal")) {
    if (!s.goals.length) lines.push("You haven't set any goals yet. Try one with a number and a date, like “Reach $50k monthly revenue by June.”");
    for (const g of s.goals.filter((x) => x.status === "active")) lines.push(`- **${g.title}**: ${g.progress_pct}% (${g.current} of ${g.target}${g.unit ? ` ${g.unit}` : ""}), due ${g.target_date}${g.at_risk ? " · at risk" : ""}`);
    const risky = s.goals.find((g) => g.at_risk && g.open_milestones.length);
    if (risky) proposals.push({ title: risky.open_milestones[0].title, description: `Next milestone for “${risky.title}”`, due_date: risky.open_milestones[0].due, priority: "high" });
  } else if (has(q, "document", "contract", "expir", "renew", "lease", "insurance")) {
    if (!s.documents.expiring_within_60_days.length) lines.push(`Nothing in your vault expires in the next 60 days (${s.documents.total} documents stored).`);
    else { lines.push("Coming up for renewal:"); for (const d of s.documents.expiring_within_60_days) { lines.push(`- ${d.name} · ${d.expires}`); proposals.push({ title: `Renew: ${d.name.replace(/\.[a-z]+$/i, "")}`, due_date: d.expires, priority: "high" }); } }
  } else if (has(q, "email", "inbox")) {
    if (!s.inbox.action_required.length) lines.push("No emails are waiting on you.");
    else { lines.push(`${s.inbox.action_required.length} emails need action:`); for (const e of s.inbox.action_required.slice(0, 6)) lines.push(`- **${e.from}**: ${e.subject}`); }
  } else if (has(q, "focus", "priorit", "today", "should i", "plan", "what next", "advice", "recommend")) {
    if (!s.alerts.length) lines.push("Nothing urgent stands out. A good day to work on growth: follow up with leads or plan next month's goals.");
    else { lines.push("Based on your data, here's what I'd focus on:"); for (const a of s.alerts.slice(0, 5)) lines.push(`- **${a.title}**: ${a.detail}`); for (const a of s.alerts.slice(0, 3)) proposals.push({ title: a.title, description: a.detail, priority: a.severity === "critical" ? "high" : "medium" }); }
  } else {
    lines.push("I can answer questions about your revenue, expenses, invoices, clients, tasks, team hours, goals, documents, and inbox. Try “Who owes us money?” or “What should I focus on today?”");
  }
  return { text: lines.join("\n"), proposals };
}
