"use client";
import * as React from "react";
import Link from "next/link";
import { format, parseISO, formatDistanceToNow, differenceInCalendarDays } from "date-fns";
import { ArrowRight, Mail, Sparkles } from "lucide-react";
import { SectionCard, EmptyState, DemoTag, StatusDot, Delta } from "@/components/app/primitives";
import { TrendChart, BarsChart } from "@/components/app/charts";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/session";
import { useFinance, useInsights, useSettings } from "@/lib/hooks";
import { useTable } from "@/lib/data/store";
import { formatMoney, cn } from "@/lib/utils";
import { invoiceState, invoiceBalance, daysOverdue } from "@/lib/finance";
import { projectProgress, taskDisplayStatus, goalProgress, goalRisk, assigneesOf } from "@/lib/insights";
import { activeEntry, periodHours } from "@/lib/time";
import { InsightRow } from "./insight-row";
import { useGoalValues } from "@/components/goals/goal-values";

const More = ({ href, label = "View all" }: { href: string; label?: string }) => (
  <Link href={href} className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
    {label} <ArrowRight className="size-3" />
  </Link>
);

export function FinancialWidget() {
  const { business } = useSession();
  const { summary } = useFinance();
  const data = summary.series.map((r) => ({ ...r }));
  return (
    <SectionCard title="Financial performance" description="Revenue (invoiced), expenses, and profit · last 12 months" tag={<DemoTag />} action={<More href="/financials" />}>
      <TrendChart
        data={data}
        currency={business?.currency}
        series={[
          { key: "revenue", label: "Revenue" },
          { key: "expenses", label: "Expenses" },
          { key: "profit", label: "Profit", color: "var(--chart-3)" },
        ]}
        height={250}
      />
    </SectionCard>
  );
}

export function ComparisonWidget() {
  const { business } = useSession();
  const { summary: s } = useFinance();
  const cur = business?.currency;
  const rows = [
    { label: "Revenue — last month vs. prior", a: s.lastMonthRevenue, b: s.prevMonthRevenue, d: s.monthRevenueChange },
    { label: "Expenses — last month vs. prior", a: s.lastMonthExpenses, b: s.series[s.series.length - 3]?.expenses ?? 0, d: s.monthExpenseChange, invert: true },
    { label: "Revenue — this quarter vs. last", a: s.qtdRevenue, b: s.lastQuarterRevenue, d: s.quarterChange, note: "quarter to date" },
    { label: "Profit — this quarter vs. last", a: s.qtdProfit, b: s.lastQuarterProfit, d: s.quarterProfitChange, note: "quarter to date" },
  ];
  return (
    <SectionCard title="Performance comparison" description="Significant changes are highlighted" tag={<DemoTag />}>
      <div className="divide-y">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <div className="text-[12.5px] text-muted-foreground">{r.label}</div>
              <div className="mt-0.5 text-sm font-medium tabular">
                {formatMoney(r.a, cur)} <span className="font-normal text-muted-foreground">vs {formatMoney(r.b, cur)}</span>
              </div>
              {r.note && <div className="text-[11px] text-muted-foreground">{r.note}</div>}
            </div>
            <div className={cn("rounded-md px-1.5 py-0.5", r.d != null && Math.abs(r.d) >= 10 && (((r.invert ? -1 : 1) * r.d) > 0 ? "bg-success-soft" : "bg-danger-soft"))}>
              <Delta value={r.d} invert={r.invert} />
            </div>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

export function ExpenseTrendWidget() {
  const { business } = useSession();
  const { summary } = useFinance();
  return (
    <SectionCard title="Expense trend" description="Monthly expenses · last 6 months" tag={<DemoTag />} action={<More href="/financials?tab=expenses" />}>
      <BarsChart data={summary.series.slice(-6)} series={[{ key: "expenses", label: "Expenses", color: "var(--chart-2)" }]} currency={business?.currency} height={190} />
    </SectionCard>
  );
}

export function RevenueTrendWidget() {
  const { business } = useSession();
  const { summary } = useFinance();
  return (
    <SectionCard title="Revenue trend" description="Invoiced vs. collected · last 6 months" tag={<DemoTag />} action={<More href="/financials" />}>
      <BarsChart data={summary.series.slice(-6)} series={[{ key: "revenue", label: "Invoiced" }, { key: "collected", label: "Collected", color: "var(--chart-3)" }]} currency={business?.currency} height={190} />
    </SectionCard>
  );
}

export function InvoicesWidget() {
  const { business } = useSession();
  const { invoices } = useFinance();
  const clients = useTable("clients").data;
  const open = invoices
    .filter((i) => ["open", "overdue", "partial"].includes(invoiceState(i)))
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .slice(0, 5);
  return (
    <SectionCard title="Outstanding invoices" tag={<DemoTag />} action={<More href="/financials?tab=invoices" />}>
      {open.length === 0 ? (
        <EmptyState title="No outstanding invoices" description="Everything has been paid." className="py-8" />
      ) : (
        <div className="divide-y">
          {open.map((i) => {
            const st = invoiceState(i);
            const c = clients.find((c) => c.id === i.client_id);
            return (
              <Link key={i.id} href={`/financials?tab=invoices&invoice=${i.id}`} className="flex items-center justify-between gap-3 py-2.5 text-[13px] first:pt-0 hover:opacity-80">
                <div className="min-w-0">
                  <div className="truncate font-medium">{c?.company ?? c?.name ?? "—"}</div>
                  <div className="text-xs text-muted-foreground">{i.number} · due {format(parseISO(i.due_date), "MMM d")}</div>
                </div>
                <div className="text-right">
                  <div className="font-medium tabular">{formatMoney(invoiceBalance(i), business?.currency)}</div>
                  {st === "overdue" ? <Badge variant="danger">{daysOverdue(i)}d overdue</Badge> : <Badge variant="outline">{st === "partial" ? "Partially paid" : "Open"}</Badge>}
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

export function ClientActivityWidget() {
  const interactions = useTable("client_interactions").data;
  const clients = useTable("clients").data;
  const recent = [...interactions].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).slice(0, 6);
  return (
    <SectionCard title="Recent client activity" tag={<DemoTag />} action={<More href="/clients" />}>
      {recent.length === 0 ? (
        <EmptyState title="No activity yet" description="Log calls, meetings, and notes on client profiles." className="py-8" />
      ) : (
        <div className="space-y-3">
          {recent.map((x) => {
            const c = clients.find((c) => c.id === x.client_id);
            return (
              <Link key={x.id} href={`/clients?client=${x.client_id}`} className="flex items-start gap-3 text-[13px] hover:opacity-80">
                <Avatar name={c?.name ?? "?"} size={26} />
                <div className="min-w-0 flex-1">
                  <div className="truncate"><span className="font-medium">{c?.company ?? c?.name}</span> <span className="text-muted-foreground">· {x.kind}</span></div>
                  <div className="truncate text-xs text-muted-foreground">{x.summary}</div>
                </div>
                <span className="shrink-0 text-[11px] text-muted-foreground">{formatDistanceToNow(parseISO(x.occurred_at), { addSuffix: false })}</span>
              </Link>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

export function EmployeeActivityWidget() {
  const employees = useTable("employees").data.filter((e) => e.role !== "owner" && e.status === "active");
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const settings = useSettings();
  const [, force] = React.useState(0);
  React.useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);
  const clockedIn = employees.filter((e) => activeEntry(entries, e.id));
  const completed = tasks.filter((t) => t.completed_at && differenceInCalendarDays(new Date(), parseISO(t.completed_at)) <= 7);
  return (
    <SectionCard title="Employee activity" description={`${clockedIn.length} of ${employees.length} clocked in now`} tag={<DemoTag />} action={<More href="/pulse" />}>
      <div className="space-y-2.5">
        {employees.slice(0, 6).map((e) => {
          const a = activeEntry(entries, e.id);
          const onBreak = a && breaks.some((b) => b.time_entry_id === a.id && !b.end_at);
          const h = periodHours(entries.filter((x) => x.employee_id === e.id), breaks, settings);
          return (
            <div key={e.id} className="flex items-center gap-3 text-[13px]">
              <Avatar name={e.full_name} size={26} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{e.full_name}</div>
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <StatusDot tone={a ? (onBreak ? "warning" : "good") : "neutral"} />
                  {a ? (onBreak ? "On break" : `In since ${format(parseISO(a.clock_in), "h:mm a")}`) : "Clocked out"}
                </div>
              </div>
              <span className="text-xs tabular text-muted-foreground">{h.week.toFixed(1)}h this week</span>
            </div>
          );
        })}
        <div className="pt-1 text-xs text-muted-foreground">{completed.length} tasks completed in the last 7 days · {assignments.length ? "" : ""}</div>
      </div>
    </SectionCard>
  );
}

export function ProjectsWidget() {
  const projects = useTable("projects").data.filter((p) => p.status === "active");
  const tasks = useTable("tasks").data;
  const clients = useTable("clients").data;
  return (
    <SectionCard title="Active projects" tag={<DemoTag />} action={<More href="/tasks?view=projects" />}>
      {projects.length === 0 ? (
        <EmptyState title="No active projects" className="py-8" />
      ) : (
        <div className="space-y-3.5">
          {projects.slice(0, 5).map((p) => {
            const pr = projectProgress(p.id, tasks);
            return (
              <div key={p.id}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="truncate font-medium">{p.name}</span>
                  <span className="shrink-0 text-xs tabular text-muted-foreground">{pr.done}/{pr.total} · {Math.round(pr.pct)}%</span>
                </div>
                <Progress value={pr.pct} indicatorClassName={pr.overdue ? "bg-[#f18a59]" : undefined} />
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {clients.find((c) => c.id === p.client_id)?.company ?? "Internal"} · due {p.due_date ? format(parseISO(p.due_date), "MMM d") : "—"}
                  {pr.overdue ? <span className="text-destructive"> · {pr.overdue} overdue</span> : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

export function DeadlinesWidget() {
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data;
  const list = tasks
    .filter((t) => t.status !== "completed" && t.due_date && differenceInCalendarDays(parseISO(t.due_date), new Date()) <= 7)
    .sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""))
    .slice(0, 7);
  return (
    <SectionCard title="Upcoming deadlines" description="Overdue and due within 7 days" tag={<DemoTag />} action={<More href="/tasks" />}>
      {list.length === 0 ? (
        <EmptyState title="Nothing due this week" className="py-8" />
      ) : (
        <div className="divide-y">
          {list.map((t) => {
            const overdue = taskDisplayStatus(t) === "overdue";
            const d = differenceInCalendarDays(parseISO(t.due_date!), new Date());
            return (
              <Link href={`/tasks?task=${t.id}`} key={t.id} className="flex items-center justify-between gap-3 py-2 text-[13px] first:pt-0 hover:opacity-80">
                <div className="min-w-0">
                  <div className="truncate font-medium">{t.title}</div>
                  <div className="truncate text-xs text-muted-foreground">{assigneesOf(t.id, assignments, employees).map((e) => e.full_name).join(", ") || "Unassigned"}</div>
                </div>
                <Badge variant={overdue ? "danger" : d === 0 ? "warning" : "outline"}>{overdue ? `${-d}d overdue` : d === 0 ? "Today" : d === 1 ? "Tomorrow" : format(parseISO(t.due_date!), "EEE MMM d")}</Badge>
              </Link>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

export function EmailsWidget() {
  const emails = useTable("emails").data;
  const integrations = useTable("integrations").data;
  const connected = integrations.some((i) => ["gmail", "outlook"].includes(i.provider) && i.status === "connected");
  const list = emails.filter((e) => e.important || e.action_required).sort((a, b) => b.received_at.localeCompare(a.received_at)).slice(0, 5);
  return (
    <SectionCard title="Important emails" tag={<DemoTag />} action={<More href="/inbox" />}>
      {!connected && list.length === 0 ? (
        <EmptyState icon={Mail} title="Connect your inbox" description="Link Gmail or Outlook to surface the emails that need you." action={<Button size="sm" variant="outline" asChild><Link href="/business?tab=connections">Connect</Link></Button>} className="py-8" />
      ) : (
        <div className="divide-y">
          {list.map((e) => (
            <Link key={e.id} href={`/inbox?email=${e.id}`} className="flex items-start gap-3 py-2.5 text-[13px] first:pt-0 hover:opacity-80">
              <Avatar name={e.from_name} size={26} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={cn("truncate", e.unread && "font-semibold")}>{e.from_name}</span>
                  {e.action_required && <Badge variant="warning">Action required</Badge>}
                </div>
                <div className="truncate text-xs text-muted-foreground">{e.subject}</div>
              </div>
              <span className="shrink-0 text-[11px] text-muted-foreground">{formatDistanceToNow(parseISO(e.received_at))}</span>
            </Link>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

export function GoalsWidget() {
  const goals = useTable("goals").data.filter((g) => g.status === "active");
  const milestones = useTable("milestones").data;
  const values = useGoalValues();
  return (
    <SectionCard title="Business goals" tag={<DemoTag />} action={<More href="/goals" />}>
      {goals.length === 0 ? (
        <EmptyState title="No goals yet" description="Set a measurable target to track progress." action={<Button size="sm" variant="outline" asChild><Link href="/goals">Add a goal</Link></Button>} className="py-8" />
      ) : (
        <div className="space-y-3.5">
          {goals.slice(0, 4).map((g0) => {
            const g = values(g0);
            const pct = goalProgress(g);
            const risk = goalRisk(g, milestones);
            return (
              <div key={g.id}>
                <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="truncate font-medium">{g.title}</span>
                  <span className="shrink-0 text-xs tabular text-muted-foreground">{Math.round(pct)}%</span>
                </div>
                <Progress value={pct} indicatorClassName={risk.atRisk ? "bg-[#f18a59]" : undefined} />
                {risk.atRisk && <div className="mt-1 text-[11px] text-[#b4570f] dark:text-[#f18a59]">At risk · {risk.reason}</div>}
              </div>
            );
          })}
        </div>
      )}
    </SectionCard>
  );
}

export function RecommendationsWidget() {
  const { insights } = useInsights();
  return (
    <SectionCard
      title="Recommendations"
      description="Rule-based alerts from your data. Ask OwnerOS AI to dig deeper."
      action={<Button size="xs" variant="outline" asChild><Link href="/ai"><Sparkles className="size-3" /> Ask AI</Link></Button>}
    >
      {insights.length === 0 ? <EmptyState title="All clear" description="No recommendations right now." className="py-8" /> : insights.slice(3, 9).map((i) => <InsightRow key={i.id} insight={i} />)}
    </SectionCard>
  );
}
