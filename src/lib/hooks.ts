"use client";
import * as React from "react";
import { useTable, useStore } from "./data/store";
import { useSession } from "./session";
import { financeSummary } from "./finance";
import { computeInsights, type Insight } from "./insights";
import { DEFAULT_SETTINGS } from "./data/seed";

export function useSettings() {
  const { business } = useSession();
  return { ...DEFAULT_SETTINGS, ...(business?.settings ?? {}) };
}

export function useFinance() {
  const invoices = useTable("invoices");
  const expenses = useTable("expenses");
  const payments = useTable("payments");
  const records = useTable("financial_records");
  const loading = invoices.loading || expenses.loading || payments.loading || records.loading;
  const error = invoices.error || expenses.error || payments.error || records.error;
  const summary = React.useMemo(
    () => financeSummary(invoices.data, expenses.data, payments.data, records.data),
    [invoices.data, expenses.data, payments.data, records.data],
  );
  return { summary, loading, error, invoices: invoices.data, expenses: expenses.data, payments: payments.data, records: records.data };
}

/** Cross-module alerts. Employees never call this (it reads financial tables). */
/** Maps each insight kind to the alert preference that controls it (Settings → Notifications). */
const ALERT_PREF: Record<string, string> = {
  invoice_overdue: "overdue_invoices", expense_spike: "expense_spikes", revenue_decline: "revenue_decline",
  client_stale: "client_followups", follow_up_due: "client_followups", proposal_follow_up: "client_followups",
  deadline: "task_deadlines", tasks_overdue: "task_deadlines", project_behind: "task_deadlines",
  forgot_clock_out: "time_alerts", time_flag: "time_alerts", timesheet_approval: "time_alerts",
  meeting: "meetings", document_expiring: "documents", goal_at_risk: "goals", email_action: "emails",
};

export function useInsights() {
  const { business } = useSession();
  const settings = useSettings();
  const t = {
    clients: useTable("clients"),
    invoices: useTable("invoices"),
    payments: useTable("payments"),
    expenses: useTable("expenses"),
    records: useTable("financial_records"),
    interactions: useTable("client_interactions"),
    deals: useTable("deals"),
    tasks: useTable("tasks"),
    assignments: useTable("task_assignments"),
    employees: useTable("employees"),
    events: useTable("events"),
    goals: useTable("goals"),
    milestones: useTable("milestones"),
    documents: useTable("documents"),
    timeEntries: useTable("time_entries"),
    timesheets: useTable("timesheets"),
    emails: useTable("emails"),
    projects: useTable("projects"),
  };
  const recs = useTable("ai_recommendations");
  const loading = Object.values(t).some((x) => x.loading);
  const insights = React.useMemo<Insight[]>(() => {
    if (loading) return [];
    return computeInsights({
      settings,
      currency: business?.currency ?? "USD",
      clients: t.clients.data,
      invoices: t.invoices.data,
      payments: t.payments.data,
      expenses: t.expenses.data,
      records: t.records.data,
      interactions: t.interactions.data,
      deals: t.deals.data,
      tasks: t.tasks.data,
      assignments: t.assignments.data,
      employees: t.employees.data,
      events: t.events.data,
      goals: t.goals.data,
      milestones: t.milestones.data,
      documents: t.documents.data,
      timeEntries: t.timeEntries.data,
      timesheets: t.timesheets.data,
      emails: t.emails.data,
      projects: t.projects.data,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, settings, business?.currency, ...Object.values(t).map((x) => x.data)]);
  const hidden = new Set(recs.data.filter((r) => r.key && (r.status === "done" || r.status === "dismissed")).map((r) => r.key));
  const prefs = settings.notification_prefs ?? {};
  const muted = (i: Insight) => prefs[ALERT_PREF[i.kind] ?? ""] === false;
  return { insights: insights.filter((i) => !hidden.has(i.id) && !muted(i)), all: insights, loading, recs: recs.data };
}

export function useInsightActions() {
  const store = useStore();
  const recs = useTable("ai_recommendations").data;
  const setStatus = async (i: Insight, status: "done" | "dismissed" | "saved") => {
    const existing = recs.find((r) => r.key === i.id);
    if (existing) await store.update("ai_recommendations", existing.id, { status });
    else
      await store.insert("ai_recommendations", {
        key: i.id,
        title: i.title,
        body: i.detail,
        category: i.category,
        status,
        link: i.link,
        source: "rules",
      });
  };
  return { setStatus };
}

export function greeting(d = new Date()) {
  const h = d.getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
