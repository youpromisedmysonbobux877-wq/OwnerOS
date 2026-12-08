/** A compact, factual snapshot of the business that the AI assistant reasons over.
 *  Built from rows the current user is already allowed to read (row-level security applies upstream),
 *  so the assistant can never see more than the person asking. Shared by the server route and the
 *  local fallback assistant. */
import { differenceInCalendarDays, parseISO, startOfWeek, startOfDay, addDays } from "date-fns";
import type { BusinessSettings, InsightInputTables, Role } from "./types";
import { financeSummary, revenueByClient, expenseCategories, invoiceBalance, invoiceState, daysOverdue, expenseAnomalies, forecast } from "../finance";
import { computeInsights, taskDisplayStatus, goalProgress, goalRisk, relationshipHealth } from "../insights";
import { calcEntry, hoursInRange } from "../time";

export type SnapshotSection = "finance" | "clients" | "pipeline" | "tasks" | "team" | "goals" | "documents" | "inbox" | "alerts";

const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function buildSnapshot(d: InsightInputTables, opts: { role: Role; settings: BusinessSettings; currency: string; businessName: string; today?: Date }) {
  const today = opts.today ?? new Date();
  const canFinance = opts.role === "owner";
  const s = financeSummary(d.invoices, d.expenses, d.payments, d.records, today);
  const finance = canFinance && (d.invoices.length || d.expenses.length) ? {
    currency: opts.currency,
    revenue_last_12_months: r0(s.totalRevenue12), expenses_last_12_months: r0(s.totalExpenses12), net_income_last_12_months: r0(s.netIncome12),
    profit_margin_12m_pct: s.margin12 == null ? null : r1(s.margin12),
    revenue_last_full_month: r0(s.lastMonthRevenue), expenses_last_full_month: r0(s.lastMonthExpenses), profit_last_full_month: r0(s.monthProfit),
    revenue_change_vs_prior_month_pct: s.monthRevenueChange == null ? null : r1(s.monthRevenueChange),
    revenue_month_to_date: r0(s.mtdRevenue), quarter_to_date_revenue: r0(s.qtdRevenue), quarter_change_vs_last_quarter_pct: s.quarterChange == null ? null : r1(s.quarterChange),
    accounts_receivable: r0(s.receivable), overdue_amount: r0(s.overdueAmount), overdue_invoice_count: s.overdueCount,
    accounts_payable: s.payable == null ? "not recorded" : r0(s.payable), cash_balance: s.cashBalance == null ? "not connected" : r0(s.cashBalance),
    monthly_series: s.series.map((m) => ({ month: m.key, revenue: r0(m.revenue), expenses: r0(m.expenses), profit: r0(m.profit), cash_collected: r0(m.collected) })),
    top_clients_by_revenue_12m: revenueByClient(d.invoices, d.clients).slice(0, 8).map((c) => ({ client: c.name, revenue: r0(c.value) })),
    expense_categories_12m: expenseCategories(d.expenses).slice(0, 10).map((c) => ({ category: c.name, amount: r0(c.value) })),
    expense_anomalies: expenseAnomalies(d.expenses, opts.settings.expense_spike_pct, today).map((a) => ({ category: a.category, month: a.month, amount: r0(a.amount), trailing_avg: r0(a.average), change_pct: r1(a.changePct) })),
    overdue_invoices: d.invoices.filter((i) => invoiceState(i, today) === "overdue").map((i) => ({ number: i.number, client: d.clients.find((c) => c.id === i.client_id)?.company ?? "—", balance: r0(invoiceBalance(i)), days_overdue: daysOverdue(i, today) })),
    simple_forecast_next_3_months_expected: s.hasData ? forecast(s.series, { revenueGrowthPct: 0, expenseGrowthPct: 0, months: 3, collectionRatePct: 95 }, s.cashBalance).rows.map((r) => ({ month: r.key, revenue_estimate: r0(r.expectedRevenue), expenses_estimate: r0(r.expenses) })) : [],
    notes: "Revenue is invoiced (accrual) revenue excluding drafts and voids. Forecast rows are estimates from the 3-month average with zero growth.",
  } : canFinance ? { note: "No financial data recorded yet." } : { note: "Financial data is restricted to the owner." };

  const clients = {
    active: d.clients.filter((c) => c.status === "active").length, leads: d.clients.filter((c) => c.status === "lead" || c.status === "prospect").length, total: d.clients.length,
    list: d.clients.slice(0, 40).map((c) => {
      const h = relationshipHealth(c, { invoices: d.invoices, interactions: d.interactions, deals: d.deals }, opts.settings.health_weights, opts.settings.contact_stale_days, today);
      return { name: c.name, company: c.company, status: c.status, last_interaction_days_ago: c.last_interaction_at ? differenceInCalendarDays(today, parseISO(c.last_interaction_at)) : null, next_follow_up: c.next_follow_up, relationship_health: h.band, tags: c.tags };
    }),
  };
  const pipeline = { open_deals: d.deals.filter((x) => !["Completed", "Lost Opportunity", "Active Client"].includes(x.stage)).map((x) => ({ title: x.title, stage: x.stage, value: x.value, expected_close: x.expected_close, next_action: x.next_action, client: d.clients.find((c) => c.id === x.client_id)?.company ?? null })) };

  const nameOf = (id: string) => d.employees.find((e) => e.id === id)?.full_name ?? "Unknown";
  const tasks = {
    open: d.tasks.filter((t) => t.status !== "completed").length,
    overdue: d.tasks.filter((t) => taskDisplayStatus(t, today) === "overdue").map((t) => ({ title: t.title, due: t.due_date, priority: t.priority, assignees: d.assignments.filter((a) => a.task_id === t.id).map((a) => nameOf(a.employee_id)) })),
    due_next_7_days: d.tasks.filter((t) => t.status !== "completed" && t.due_date && parseISO(t.due_date) >= startOfDay(today) && parseISO(t.due_date) <= addDays(today, 7)).map((t) => ({ title: t.title, due: t.due_date, status: t.status, priority: t.priority })),
    under_review: d.tasks.filter((t) => t.status === "under_review").map((t) => t.title),
    completed_last_7_days: d.tasks.filter((t) => t.completed_at && differenceInCalendarDays(today, parseISO(t.completed_at)) <= 7).length,
    projects: d.projects.map((p) => { const pt = d.tasks.filter((t) => t.project_id === p.id); return { name: p.name, status: p.status, due: p.due_date, done: pt.filter((t) => t.status === "completed").length, total: pt.length }; }),
  };
  const weekStart = startOfWeek(today, { weekStartsOn: 1 });
  const team = {
    people: d.employees.filter((e) => e.status === "active").map((e) => {
      const mine = d.timeEntries.filter((t) => t.employee_id === e.id);
      return { name: e.full_name, title: e.title, department: e.department, role: e.role, clocked_in_now: mine.some((t) => !t.clock_out), payable_hours_this_week: r1(hoursInRange(mine, [], opts.settings, weekStart, addDays(startOfDay(today), 1), today)), open_tasks: d.tasks.filter((t) => t.status !== "completed" && d.assignments.some((a) => a.task_id === t.id && a.employee_id === e.id)).length };
    }),
    timesheets_awaiting_approval: d.timesheets.filter((t) => t.status === "submitted").length,
    flagged_time_entries: d.timeEntries.filter((t) => t.flagged).length,
    note: "Hours and task counts describe workload, not performance. Hours shown exclude break deductions for brevity; timesheets are authoritative.",
  };
  void calcEntry;
  const goals = d.goals.map((g) => ({ title: g.title, metric: g.metric, current: g.current_value, target: g.target_value, unit: g.unit, progress_pct: r0(goalProgress(g)), target_date: g.target_date, status: g.status, at_risk: goalRisk(g, d.milestones, today).atRisk, open_milestones: d.milestones.filter((m) => m.goal_id === g.id && !m.done).map((m) => ({ title: m.title, due: m.due_date })) }));
  const documents = { total: d.documents.length, expiring_within_60_days: d.documents.filter((x) => x.expires_at && differenceInCalendarDays(parseISO(x.expires_at), today) <= 60).map((x) => ({ name: x.name, expires: x.expires_at, category: x.category })), list: d.documents.slice(0, 40).map((x) => ({ name: x.name, category: x.category, folder: x.folder, has_text: !!x.extracted_text })) };
  const inbox = { action_required: d.emails.filter((e) => e.action_required).map((e) => ({ from: e.from_name, subject: e.subject, snippet: e.snippet.slice(0, 200), received: e.received_at })) };
  const alerts = computeInsights({ ...d, settings: opts.settings, currency: opts.currency }, today).slice(0, 15).map((i) => ({ severity: i.severity, title: i.title, detail: i.detail, category: i.category }));
  return { business: opts.businessName, today: today.toISOString().slice(0, 10), viewer_role: opts.role, finance, clients, pipeline, tasks, team, goals, documents, inbox, alerts };
}

export type Snapshot = ReturnType<typeof buildSnapshot>;
