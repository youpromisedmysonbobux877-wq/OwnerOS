import { differenceInCalendarDays, parseISO, startOfDay, addDays, isSameDay } from "date-fns";
import type {
  Client, ClientInteraction, Deal, DisplayTaskStatus, Employee, Invoice, Task, TaskAssignment, CalendarEvent,
  Goal, Milestone, DocumentRecord, TimeEntry, Timesheet, Email, BusinessSettings, Project, Expense, FinancialRecord, Payment,
} from "./types";
import { invoiceBalance, invoiceState, daysOverdue, expenseAnomalies, financeSummary } from "./finance";
import { forgotToClockOut } from "./time";
import { formatMoney } from "./utils";

export function taskDisplayStatus(t: Task, today = new Date()): DisplayTaskStatus {
  if (t.status !== "completed" && t.due_date && parseISO(t.due_date) < startOfDay(today)) return "overdue";
  return t.status;
}

export const STATUS_LABEL: Record<DisplayTaskStatus, string> = {
  not_started: "Not started",
  assigned: "Assigned",
  in_progress: "In progress",
  under_review: "Under review",
  completed: "Completed",
  overdue: "Overdue",
};

export function assigneesOf(taskId: string, assignments: TaskAssignment[], employees: Employee[]) {
  return assignments
    .filter((a) => a.task_id === taskId)
    .map((a) => employees.find((e) => e.id === a.employee_id))
    .filter(Boolean) as Employee[];
}

export function projectProgress(projectId: string, tasks: Task[]) {
  const list = tasks.filter((t) => t.project_id === projectId);
  if (!list.length) return { pct: 0, done: 0, total: 0, overdue: 0 };
  const done = list.filter((t) => t.status === "completed").length;
  const overdue = list.filter((t) => taskDisplayStatus(t) === "overdue").length;
  return { pct: (done / list.length) * 100, done, total: list.length, overdue };
}

export function projectBehind(p: Project, tasks: Task[], today = new Date()) {
  if (p.status === "completed" || !p.start_date || !p.due_date) return false;
  const { pct, overdue } = projectProgress(p.id, tasks);
  const total = differenceInCalendarDays(parseISO(p.due_date), parseISO(p.start_date)) || 1;
  const elapsed = differenceInCalendarDays(today, parseISO(p.start_date));
  const expected = Math.min(100, (elapsed / total) * 100);
  return overdue > 0 || pct + 15 < expected;
}

// ---------------- Relationship health ----------------
export interface HealthSignal {
  key: "recency" | "payments" | "engagement" | "pipeline";
  label: string;
  score: number; // 0–100
  detail: string;
}
export interface Health {
  score: number;
  band: "strong" | "steady" | "needs attention";
  signals: HealthSignal[];
}

/** Transparent, configurable score built only from recorded activity. It describes the data,
 *  not a person's intentions. */
export function relationshipHealth(
  c: Client,
  ctx: { invoices: Invoice[]; interactions: ClientInteraction[]; deals: Deal[] },
  weights: BusinessSettings["health_weights"],
  staleDays: number,
  today = new Date(),
): Health {
  const days = c.last_interaction_at ? differenceInCalendarDays(today, parseISO(c.last_interaction_at)) : null;
  const recency = days == null ? 0 : Math.max(0, 100 - (days / (staleDays * 2)) * 100);
  const inv = ctx.invoices.filter((i) => i.client_id === c.id);
  const overdue = inv.filter((i) => invoiceState(i, today) === "overdue");
  const payments = inv.length === 0 ? 70 : Math.max(0, 100 - overdue.length * 35 - (overdue.length ? Math.min(30, daysOverdue(overdue[0]) / 2) : 0));
  const recent = ctx.interactions.filter((i) => i.client_id === c.id && differenceInCalendarDays(today, parseISO(i.occurred_at)) <= 90).length;
  const engagement = Math.min(100, recent * 25);
  const openDeals = ctx.deals.filter((d) => d.client_id === c.id && !["Completed", "Lost Opportunity"].includes(d.stage));
  const pipeline = openDeals.length ? 100 : c.status === "active" ? 60 : 30;
  const total = weights.recency + weights.payments + weights.engagement + weights.pipeline || 1;
  const score = Math.round((recency * weights.recency + payments * weights.payments + engagement * weights.engagement + pipeline * weights.pipeline) / total);
  return {
    score,
    band: score >= 70 ? "strong" : score >= 45 ? "steady" : "needs attention",
    signals: [
      { key: "recency", label: "Recent contact", score: Math.round(recency), detail: days == null ? "No interactions recorded" : `Last interaction ${days} day${days === 1 ? "" : "s"} ago` },
      { key: "payments", label: "Payments", score: Math.round(payments), detail: overdue.length ? `${overdue.length} overdue invoice${overdue.length > 1 ? "s" : ""}` : inv.length ? "No overdue invoices" : "No invoices yet" },
      { key: "engagement", label: "Engagement", score: Math.round(engagement), detail: `${recent} interaction${recent === 1 ? "" : "s"} in the last 90 days` },
      { key: "pipeline", label: "Open opportunities", score: Math.round(pipeline), detail: openDeals.length ? `${openDeals.length} open deal${openDeals.length > 1 ? "s" : ""}` : "No open deals" },
    ],
  };
}

export function clientRevenue(clientId: string, invoices: Invoice[]) {
  return invoices.filter((i) => i.client_id === clientId && i.status !== "void" && i.status !== "draft").reduce((s, i) => s + i.total, 0);
}

export function clientTrend(clientId: string, invoices: Invoice[], today = new Date()) {
  const inWindow = (from: number, to: number) =>
    invoices
      .filter((i) => i.client_id === clientId && i.status !== "void" && i.status !== "draft")
      .filter((i) => {
        const age = differenceInCalendarDays(today, parseISO(i.issue_date));
        return age >= from && age < to;
      })
      .reduce((s, i) => s + i.total, 0);
  const recent = inWindow(0, 90);
  const prior = inWindow(90, 180);
  if (!prior && !recent) return null;
  if (!prior) return { direction: "up" as const, recent, prior };
  const change = ((recent - prior) / prior) * 100;
  return { direction: change > 15 ? ("up" as const) : change < -15 ? ("down" as const) : ("flat" as const), recent, prior, change };
}

// ---------------- Alerts & recommendations ----------------
export interface Insight {
  id: string;
  kind: string;
  severity: "critical" | "warning" | "info";
  title: string;
  detail: string;
  link: string;
  category: "finance" | "clients" | "tasks" | "team" | "goals" | "documents" | "inbox";
  action?: { label: string; taskTitle?: string; clientId?: string | null };
  score: number;
}

export interface InsightInput {
  settings: BusinessSettings;
  currency: string;
  clients: Client[];
  invoices: Invoice[];
  payments: Payment[];
  expenses: Expense[];
  records: FinancialRecord[];
  interactions: ClientInteraction[];
  deals: Deal[];
  tasks: Task[];
  assignments: TaskAssignment[];
  employees: Employee[];
  events: CalendarEvent[];
  goals: Goal[];
  milestones: Milestone[];
  documents: DocumentRecord[];
  timeEntries: TimeEntry[];
  timesheets: Timesheet[];
  emails: Email[];
  projects: Project[];
}

/** Maps each insight kind to the alert preference that controls it (Settings → Notifications). */
export const ALERT_PREF: Record<string, string> = {
  invoice_overdue: "overdue_invoices", expense_spike: "expense_spikes", revenue_decline: "revenue_decline",
  client_stale: "client_followups", follow_up_due: "client_followups", proposal_follow_up: "client_followups",
  deadline: "task_deadlines", tasks_overdue: "task_deadlines", project_behind: "task_deadlines",
  forgot_clock_out: "time_alerts", time_flag: "time_alerts", timesheet_approval: "time_alerts",
  meeting: "meetings", document_expiring: "documents", goal_at_risk: "goals", email_action: "emails",
};

export function computeInsights(x: InsightInput, today = new Date()): Insight[] {
  const out: Insight[] = [];
  const money = (n: number) => formatMoney(n, x.currency);

  // Overdue invoices
  for (const inv of x.invoices) {
    if (invoiceState(inv, today) !== "overdue") continue;
    const c = x.clients.find((c) => c.id === inv.client_id);
    const days = daysOverdue(inv, today);
    out.push({
      id: `inv-${inv.id}`,
      kind: "invoice_overdue",
      severity: days > 21 ? "critical" : "warning",
      title: `${inv.number} is ${days} day${days === 1 ? "" : "s"} overdue`,
      detail: `${money(invoiceBalance(inv))} outstanding from ${c?.company ?? c?.name ?? "a client"}.`,
      link: `/financials?tab=invoices&invoice=${inv.id}`,
      category: "finance",
      action: { label: "Create follow-up task", taskTitle: `Follow up on ${inv.number} (${c?.company ?? "client"})`, clientId: inv.client_id },
      score: 60 + Math.min(30, days) + invoiceBalance(inv) / 1000,
    });
  }

  // Expense spikes & revenue decline
  for (const a of expenseAnomalies(x.expenses, x.settings.expense_spike_pct, today)) {
    out.push({
      id: `exp-${a.category}`,
      kind: "expense_spike",
      severity: a.changePct > 60 ? "warning" : "info",
      title: `${a.category} spending up ${Math.round(a.changePct)}%`,
      detail: `${money(a.amount)} last month vs. ${money(a.average)} 3-month average.`,
      link: "/financials?tab=expenses",
      category: "finance",
      score: 40 + Math.min(40, a.changePct / 3),
    });
  }
  const fs = financeSummary(x.invoices, x.expenses, x.payments, x.records, today);
  if (fs.monthRevenueChange != null && fs.monthRevenueChange < -10) {
    out.push({
      id: "rev-decline",
      kind: "revenue_decline",
      severity: "warning",
      title: `Revenue down ${Math.abs(Math.round(fs.monthRevenueChange))}% last month`,
      detail: `${money(fs.lastMonthRevenue)} vs. ${money(fs.prevMonthRevenue)} the month before.`,
      link: "/financials",
      category: "finance",
      score: 65,
    });
  }

  // Clients not contacted recently
  for (const c of x.clients) {
    if (!["active", "prospect"].includes(c.status)) continue;
    const days = c.last_interaction_at ? differenceInCalendarDays(today, parseISO(c.last_interaction_at)) : 999;
    const rev = clientRevenue(c.id, x.invoices);
    if (days > x.settings.contact_stale_days && (c.important || rev > 20000)) {
      out.push({
        id: `stale-${c.id}`,
        kind: "client_stale",
        severity: "warning",
        title: `No contact with ${c.company ?? c.name} in ${days} days`,
        detail: `${money(rev)} lifetime revenue. A check-in keeps the relationship warm.`,
        link: `/clients?client=${c.id}`,
        category: "clients",
        action: { label: "Create follow-up task", taskTitle: `Check in with ${c.name} (${c.company ?? ""})`, clientId: c.id },
        score: 55 + Math.min(25, days / 4) + rev / 20000,
      });
    }
    if (c.next_follow_up && parseISO(c.next_follow_up) < startOfDay(today)) {
      out.push({
        id: `follow-${c.id}`,
        kind: "follow_up_due",
        severity: "warning",
        title: `Follow-up with ${c.name} is overdue`,
        detail: `Planned for ${c.next_follow_up}. ${c.status === "lead" || c.status === "prospect" ? "Open lead." : ""}`,
        link: `/clients?client=${c.id}`,
        category: "clients",
        action: { label: "Create follow-up task", taskTitle: `Follow up with ${c.name}`, clientId: c.id },
        score: 58,
      });
    }
  }
  // Proposals awaiting follow-up
  for (const d of x.deals) {
    if (d.stage !== "Proposal Sent") continue;
    out.push({
      id: `deal-${d.id}`,
      kind: "proposal_follow_up",
      severity: "info",
      title: `Proposal awaiting reply: ${d.title}`,
      detail: `${money(d.value)} · next step: ${d.next_action ?? "follow up"}.`,
      link: "/clients?tab=pipeline",
      category: "clients",
      action: { label: "Create follow-up task", taskTitle: `Follow up on proposal: ${d.title}`, clientId: d.client_id },
      score: 50 + d.value / 5000,
    });
  }

  // Tasks overdue and due soon
  const overdueTasks = x.tasks.filter((t) => taskDisplayStatus(t, today) === "overdue");
  if (overdueTasks.length) {
    out.push({
      id: "tasks-overdue",
      kind: "tasks_overdue",
      severity: overdueTasks.some((t) => t.priority === "urgent" || t.priority === "high") ? "warning" : "info",
      title: `${overdueTasks.length} overdue task${overdueTasks.length > 1 ? "s" : ""}`,
      detail: overdueTasks.slice(0, 3).map((t) => t.title).join(" · "),
      link: "/tasks?filter=overdue",
      category: "tasks",
      score: 50 + overdueTasks.length * 4,
    });
  }
  for (const t of x.tasks) {
    if (t.status === "completed" || !t.due_date) continue;
    const dd = differenceInCalendarDays(parseISO(t.due_date), today);
    if (dd >= 0 && dd <= 1 && (t.priority === "urgent" || t.priority === "high")) {
      out.push({
        id: `due-${t.id}`,
        kind: "deadline",
        severity: "info",
        title: `${t.title} is due ${dd === 0 ? "today" : "tomorrow"}`,
        detail: assigneesOf(t.id, x.assignments, x.employees).map((e) => e.full_name).join(", ") || "Unassigned",
        link: "/tasks",
        category: "tasks",
        score: 52 + (t.priority === "urgent" ? 10 : 0),
      });
    }
  }
  for (const p of x.projects) {
    if (projectBehind(p, x.tasks, today) && p.status === "active") {
      out.push({ id: `proj-${p.id}`, kind: "project_behind", severity: "warning", title: `${p.name} may be behind schedule`, detail: `Due ${p.due_date}. Progress is lagging the timeline or tasks are overdue.`, link: "/tasks?view=projects", category: "tasks", score: 54 });
    }
  }

  // Team
  for (const e of x.timeEntries) {
    if (!forgotToClockOut(e, x.settings, today)) continue;
    const emp = x.employees.find((m) => m.id === e.employee_id);
    out.push({ id: `forgot-${e.id}`, kind: "forgot_clock_out", severity: "warning", title: `${emp?.full_name ?? "An employee"} may have forgotten to clock out`, detail: `Session open since ${parseISO(e.clock_in).toLocaleString()}.`, link: "/team?tab=time", category: "team", score: 56 });
  }
  const pendingSheets = x.timesheets.filter((s) => s.status === "submitted");
  if (pendingSheets.length) {
    out.push({ id: "timesheets", kind: "timesheet_approval", severity: "info", title: `${pendingSheets.length} timesheet${pendingSheets.length > 1 ? "s" : ""} need approval`, detail: "Review and approve submitted hours.", link: "/team?tab=timesheets", category: "team", score: 48 });
  }
  const flagged = x.timeEntries.filter((e) => e.flagged);
  if (flagged.length) {
    out.push({ id: "flags", kind: "time_flag", severity: "info", title: `${flagged.length} time entr${flagged.length > 1 ? "ies" : "y"} flagged by employees`, detail: flagged[0].flag_reason ?? "", link: "/team?tab=timesheets", category: "team", score: 46 });
  }

  // Meetings in next 24h
  for (const ev of x.events) {
    const start = parseISO(ev.start_at);
    const hours = (start.getTime() - today.getTime()) / 3600000;
    if (hours > 0 && hours < 24) {
      out.push({ id: `ev-${ev.id}`, kind: "meeting", severity: "info", title: `${ev.title}`, detail: `${isSameDay(start, today) ? "Today" : "Tomorrow"} at ${start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`, link: "/tasks?view=calendar", category: "tasks", score: 45 });
    }
  }

  // Documents expiring
  for (const d of x.documents) {
    if (!d.expires_at) continue;
    const days = differenceInCalendarDays(parseISO(d.expires_at), today);
    if (days >= 0 && days <= 45) {
      out.push({ id: `doc-${d.id}`, kind: "document_expiring", severity: days <= 21 ? "warning" : "info", title: `${d.name.replace(/\.[a-z]+$/, "")} expires in ${days} days`, detail: d.category, link: `/vault?doc=${d.id}`, category: "documents", action: { label: "Create renewal task", taskTitle: `Renew: ${d.name.replace(/\.[a-z]+$/, "")}` }, score: 50 + (45 - days) / 2 });
    }
  }

  // Goals at risk
  for (const g of x.goals) {
    const r = goalRisk(g, x.milestones, today);
    if (r.atRisk) out.push({ id: `goal-${g.id}`, kind: "goal_at_risk", severity: "warning", title: `Goal at risk: ${g.title}`, detail: r.reason, link: "/goals", category: "goals", score: 53 });
  }

  // Emails needing action
  const actionEmails = x.emails.filter((e) => e.action_required && e.unread);
  if (actionEmails.length) {
    out.push({ id: "emails", kind: "email_action", severity: "info", title: `${actionEmails.length} email${actionEmails.length > 1 ? "s" : ""} need a response`, detail: actionEmails.slice(0, 2).map((e) => `${e.from_name}: ${e.subject}`).join(" · "), link: "/inbox", category: "inbox", score: 49 + actionEmails.filter((e) => e.important).length * 4 });
  }

  return out.sort((a, b) => b.score - a.score);
}

export function goalProgress(g: Goal) {
  if (!g.target_value) return 0;
  return Math.max(0, Math.min(100, (g.current_value / g.target_value) * 100));
}

export function goalRisk(g: Goal, milestones: Milestone[], today = new Date()) {
  if (g.status !== "active") return { atRisk: false, reason: "" };
  const total = differenceInCalendarDays(parseISO(g.target_date), parseISO(g.start_date)) || 1;
  const elapsed = Math.max(0, differenceInCalendarDays(today, parseISO(g.start_date)));
  const expected = Math.min(100, (elapsed / total) * 100);
  const progress = goalProgress(g);
  const late = milestones.filter((m) => m.goal_id === g.id && !m.done && m.due_date && parseISO(m.due_date) < startOfDay(today));
  if (late.length) return { atRisk: true, reason: `${late.length} milestone${late.length > 1 ? "s" : ""} past due` };
  if (progress + 20 < expected) return { atRisk: true, reason: `${Math.round(progress)}% done with ${Math.round(expected)}% of the time elapsed` };
  return { atRisk: false, reason: "" };
}

export function upcoming<T extends { due_date: string | null }>(items: T[], days = 7, today = new Date()) {
  const end = addDays(startOfDay(today), days);
  return items.filter((i) => i.due_date && parseISO(i.due_date) >= startOfDay(today) && parseISO(i.due_date) <= end);
}
