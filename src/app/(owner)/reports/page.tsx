"use client";
import * as React from "react";
import { format, parseISO, startOfMonth, subDays, subMonths, endOfMonth, differenceInCalendarDays } from "date-fns";
import { FileDown, Download, FileBarChart, Clock, Users, Target, ListChecks, Sparkles } from "lucide-react";
import { PageHeader, SectionCard, Field, SourceBadge } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useGoalValues } from "@/components/goals/goal-values";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useFinance, useSettings } from "@/lib/hooks";
import { invoiceBalance, invoiceState, revenueByClient, expenseCategories } from "@/lib/finance";
import { calcEntry } from "@/lib/time";
import { goalProgress, goalRisk, taskDisplayStatus, STATUS_LABEL } from "@/lib/insights";
import { exportPdf } from "@/lib/pdf";
import { cn, downloadFile, formatHours, formatMoney, formatPercent, toCsv } from "@/lib/utils";

type ReportId = "executive" | "financial" | "time" | "tasks" | "clients" | "goals";
const REPORTS: { id: ReportId; label: string; icon: React.ComponentType<{ className?: string }>; ownerOnly?: boolean; desc: string }[] = [
  { id: "executive", label: "Executive summary", icon: Sparkles, ownerOnly: true, desc: "One page on the whole business for the period." },
  { id: "financial", label: "Financial", icon: FileBarChart, ownerOnly: true, desc: "Revenue, expenses, profit, receivables, and spending by category." },
  { id: "time", label: "Time & payroll hours", icon: Clock, desc: "Payable hours, overtime, and breaks by person, project, and department." },
  { id: "tasks", label: "Tasks & projects", icon: ListChecks, desc: "Completion, overdue work, and project progress." },
  { id: "clients", label: "Clients & pipeline", icon: Users, desc: "Client activity, new clients, and deals by stage." },
  { id: "goals", label: "Goals", icon: Target, desc: "Progress and risk on every goal." },
];

interface Table_ { title: string; head: string[]; rows: (string | number)[][]; right?: number[] }
interface Report { title: string; summary: string[]; tables: Table_[]; kpis: [string, string][] }

const PRESETS = [
  { id: "this_month", label: "This month" }, { id: "last_month", label: "Last month" }, { id: "30", label: "Last 30 days" }, { id: "90", label: "Last 90 days" }, { id: "ytd", label: "Year to date" }, { id: "custom", label: "Custom" },
];
function presetRange(id: string): [string, string] {
  const t = new Date(); const f = (d: Date) => format(d, "yyyy-MM-dd");
  if (id === "this_month") return [f(startOfMonth(t)), f(t)];
  if (id === "last_month") { const s = startOfMonth(subMonths(t, 1)); return [f(s), f(endOfMonth(s))]; }
  if (id === "30") return [f(subDays(t, 29)), f(t)];
  if (id === "90") return [f(subDays(t, 89)), f(t)];
  return [`${t.getFullYear()}-01-01`, f(t)];
}

function useReport(id: ReportId, from: string, to: string, f: { employee: string | null; project: string | null; department: string | null }): Report {
  const { business } = useSession();
  const cur = business?.currency ?? "USD";
  const settings = useSettings();
  const { invoices, expenses, payments } = useFinance();
  const clients = useTable("clients").data;
  const deals = useTable("deals").data;
  const interactions = useTable("client_interactions").data;
  const employees = useTable("employees").data;
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const projects = useTable("projects").data;
  const goalsRaw = useTable("goals").data;
  const milestones = useTable("milestones").data;
  const goalValue = useGoalValues();

  const inR = (d: string | null) => !!d && d.slice(0, 10) >= from && d.slice(0, 10) <= to;
  const days = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
  const prevTo = format(subDays(parseISO(from), 1), "yyyy-MM-dd");
  const prevFrom = format(subDays(parseISO(from), days), "yyyy-MM-dd");
  const inPrev = (d: string | null) => !!d && d.slice(0, 10) >= prevFrom && d.slice(0, 10) <= prevTo;
  const people = employees.filter((e) => (!f.employee || e.id === f.employee) && (!f.department || e.department === f.department));
  const scopedTask = (taskId: string, projectId: string | null) => (!f.project || projectId === f.project) && (!f.employee && !f.department ? true : assignments.some((a) => a.task_id === taskId && people.some((p) => p.id === a.employee_id)));

  // finance
  const rev = invoices.filter((i) => !["draft", "void"].includes(i.status) && inR(i.issue_date)).reduce((s, i) => s + i.total, 0);
  const revPrev = invoices.filter((i) => !["draft", "void"].includes(i.status) && inPrev(i.issue_date)).reduce((s, i) => s + i.total, 0);
  const exp = expenses.filter((e) => inR(e.date)).reduce((s, e) => s + e.amount, 0);
  const collected = payments.filter((p) => inR(p.paid_at)).reduce((s, p) => s + p.amount, 0);
  const open = invoices.filter((i) => ["open", "partial", "overdue"].includes(invoiceState(i)));
  const overdue = open.filter((i) => invoiceState(i) === "overdue");
  const chg = (a: number, b: number) => (b ? formatPercent(((a - b) / b) * 100, 0, true) : "n/a");

  // time
  const te = entries.filter((e) => inR(e.clock_in) && people.some((p) => p.id === e.employee_id) && (!f.project || e.project_id === f.project));
  const byPerson = people.map((p) => {
    const mine = te.filter((e) => e.employee_id === p.id);
    const hrs = mine.reduce((s, e) => s + calcEntry(e, breaks, settings).payableHours, 0);
    const br = mine.reduce((s, e) => s + calcEntry(e, breaks, settings).breakMinutes, 0);
    const weeks = Math.max(1, days / 7);
    const ot = Math.max(0, hrs - settings.overtime_weekly_threshold * weeks);
    return { p, hrs, br, ot, days: new Set(mine.map((e) => e.clock_in.slice(0, 10))).size };
  }).filter((r) => r.hrs > 0 || f.employee);
  const totalHrs = byPerson.reduce((s, r) => s + r.hrs, 0);
  const byProject = projects.map((pr) => ({ pr, hrs: te.filter((e) => e.project_id === pr.id).reduce((s, e) => s + calcEntry(e, breaks, settings).payableHours, 0) })).filter((x) => x.hrs > 0);
  const byDept = Array.from(new Set(people.map((p) => p.department ?? "No department"))).map((d) => ({ d, hrs: byPerson.filter((r) => (r.p.department ?? "No department") === d).reduce((s, r) => s + r.hrs, 0) }));

  // tasks
  const scoped = tasks.filter((t) => scopedTask(t.id, t.project_id));
  const doneIn = scoped.filter((t) => inR(t.completed_at));
  const onTime = doneIn.filter((t) => !t.due_date || t.completed_at!.slice(0, 10) <= t.due_date).length;
  const createdIn = scoped.filter((t) => inR(t.created_at));
  const overdueTasks = scoped.filter((t) => taskDisplayStatus(t) === "overdue");

  // clients
  const newClients = clients.filter((c) => inR(c.created_at));
  const touches = interactions.filter((i) => inR(i.occurred_at));
  const openDeals = deals.filter((d) => !["Completed", "Lost Opportunity", "Active Client"].includes(d.stage));
  const stages = Array.from(new Set(deals.map((d) => d.stage)));

  // goals
  const goals = goalsRaw.map(goalValue);
  const atRisk = goals.filter((g) => g.status === "active" && goalRisk(g, milestones).atRisk);

  const period = `${format(parseISO(from), "MMM d, yyyy")} – ${format(parseISO(to), "MMM d, yyyy")}`;
  const filtersNote = [f.employee && `employee: ${employees.find((e) => e.id === f.employee)?.full_name}`, f.department && `department: ${f.department}`, f.project && `project: ${projects.find((p) => p.id === f.project)?.name}`].filter(Boolean).join(", ");

  switch (id) {
    case "financial": return {
      title: "Financial report", kpis: [["Revenue", formatMoney(rev, cur)], ["Expenses", formatMoney(exp, cur)], ["Net profit", formatMoney(rev - exp, cur)], ["Cash collected", formatMoney(collected, cur)]],
      summary: [`For ${period}, invoiced revenue was ${formatMoney(rev, cur)} (${chg(rev, revPrev)} vs the previous ${days} days) against ${formatMoney(exp, cur)} in expenses, for a net ${rev - exp >= 0 ? "profit" : "loss"} of ${formatMoney(Math.abs(rev - exp), cur)}${rev ? ` (${formatPercent(((rev - exp) / rev) * 100, 1)} margin)` : ""}.`, `${formatMoney(open.reduce((s, i) => s + invoiceBalance(i), 0), cur)} is outstanding across ${open.length} invoices, of which ${formatMoney(overdue.reduce((s, i) => s + invoiceBalance(i), 0), cur)} is overdue.`],
      tables: [
        { title: "Revenue by client", head: ["Client", "Invoiced"], right: [1], rows: revenueByClient(invoices.filter((i) => inR(i.issue_date)), clients, 120).slice(0, 15).map((c) => [c.name, formatMoney(c.value, cur)]) },
        { title: "Expenses by category", head: ["Category", "Amount"], right: [1], rows: expenseCategories(expenses.filter((e) => inR(e.date)), 120).map((c) => [c.name, formatMoney(c.value, cur)]) },
        { title: "Open invoices", head: ["Invoice", "Client", "Due", "Status", "Balance"], right: [4], rows: open.sort((a, b) => a.due_date.localeCompare(b.due_date)).map((i) => [i.number, clients.find((c) => c.id === i.client_id)?.company ?? "—", i.due_date, invoiceState(i), formatMoney(invoiceBalance(i), cur)]) },
      ],
    };
    case "time": return {
      title: "Time & payroll hours", kpis: [["Payable hours", formatHours(totalHrs)], ["People", String(byPerson.length)], ["Est. overtime", formatHours(byPerson.reduce((s, r) => s + r.ot, 0))], ["Entries", String(te.length)]],
      summary: [`${byPerson.length} people logged ${formatHours(totalHrs)} of payable time in ${period}${filtersNote ? ` (${filtersNote})` : ""}. Payable time excludes unpaid breaks beyond the ${settings.paid_break_minutes}-minute allowance. Overtime here is estimated over the period; weekly timesheets are the source of truth for payroll and only approved hours should be paid.`],
      tables: [
        { title: "By person", head: ["Person", "Department", "Days", "Payable hours", "Breaks", "Est. overtime"], right: [2, 3, 4, 5], rows: byPerson.map((r) => [r.p.full_name, r.p.department ?? "—", r.days, formatHours(r.hrs), `${Math.round(r.br)}m`, formatHours(r.ot)]) },
        { title: "By project", head: ["Project", "Hours"], right: [1], rows: byProject.map((x) => [x.pr.name, formatHours(x.hrs)]) },
        { title: "By department", head: ["Department", "Hours"], right: [1], rows: byDept.map((x) => [x.d, formatHours(x.hrs)]) },
      ],
    };
    case "tasks": return {
      title: "Tasks & projects", kpis: [["Completed", String(doneIn.length)], ["On time", doneIn.length ? formatPercent((onTime / doneIn.length) * 100, 0) : "—"], ["Created", String(createdIn.length)], ["Overdue now", String(overdueTasks.length)]],
      summary: [`${doneIn.length} tasks were completed in ${period}${doneIn.length ? `, ${formatPercent((onTime / doneIn.length) * 100, 0)} of them on or before their due date` : ""}. ${createdIn.length} new tasks were created and ${overdueTasks.length} are overdue right now.`],
      tables: [
        { title: "Projects", head: ["Project", "Status", "Done", "Open", "Overdue", "Due"], right: [2, 3, 4], rows: projects.filter((p) => !f.project || p.id === f.project).map((p) => { const t = scoped.filter((x) => x.project_id === p.id); return [p.name, p.status.replace("_", " "), t.filter((x) => x.status === "completed").length, t.filter((x) => x.status !== "completed").length, t.filter((x) => taskDisplayStatus(x) === "overdue").length, p.due_date ?? "—"]; }) },
        { title: "Completed in period", head: ["Task", "Completed", "Due"], rows: doneIn.map((t) => [t.title, t.completed_at!.slice(0, 10), t.due_date ?? "—"]) },
        { title: "Overdue now", head: ["Task", "Status", "Due"], rows: overdueTasks.map((t) => [t.title, STATUS_LABEL[taskDisplayStatus(t)], t.due_date ?? "—"]) },
      ],
    };
    case "clients": return {
      title: "Clients & pipeline", kpis: [["Active clients", String(clients.filter((c) => c.status === "active").length)], ["New in period", String(newClients.length)], ["Interactions", String(touches.length)], ["Open pipeline", formatMoney(openDeals.reduce((s, d) => s + d.value, 0), cur, true)]],
      summary: [`${newClients.length} new clients or leads were added and the team logged ${touches.length} interactions in ${period}. ${openDeals.length} open deals are worth ${formatMoney(openDeals.reduce((s, d) => s + d.value, 0), cur)} in total.`],
      tables: [
        { title: "Pipeline by stage", head: ["Stage", "Deals", "Value"], right: [1, 2], rows: stages.map((s) => [s, deals.filter((d) => d.stage === s).length, formatMoney(deals.filter((d) => d.stage === s).reduce((x, d) => x + d.value, 0), cur)]) },
        { title: "Most active relationships", head: ["Client", "Interactions"], right: [1], rows: clients.map((c) => [c.company ?? c.name, touches.filter((t) => t.client_id === c.id).length] as [string, number]).filter((r) => r[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 12) },
      ],
    };
    case "goals": return {
      title: "Goals", kpis: [["Active", String(goals.filter((g) => g.status === "active").length)], ["At risk", String(atRisk.length)], ["Completed", String(goals.filter((g) => g.status === "completed").length)], ["Milestones done", `${milestones.filter((m) => m.done).length}/${milestones.length}`]],
      summary: [`${goals.filter((g) => g.status === "active").length} goals are active and ${atRisk.length} are at risk.${atRisk.length ? ` At risk: ${atRisk.map((g) => g.title).join("; ")}.` : ""}`],
      tables: [{ title: "All goals", head: ["Goal", "Progress", "Target date", "Status"], right: [1], rows: goals.map((g) => [g.title, `${Math.round(goalProgress(g))}%`, g.target_date, g.status === "active" ? (goalRisk(g, milestones).atRisk ? "At risk" : "On track") : g.status]) }],
    };
    default: {
      const margin = rev ? ((rev - exp) / rev) * 100 : null;
      const highlights = [
        `Revenue ${formatMoney(rev, cur)} (${chg(rev, revPrev)} vs prior period); expenses ${formatMoney(exp, cur)}; net ${formatMoney(rev - exp, cur)}${margin != null ? ` at a ${formatPercent(margin, 1)} margin` : ""}.`,
        `Cash collected ${formatMoney(collected, cur)}. Receivables ${formatMoney(open.reduce((s, i) => s + invoiceBalance(i), 0), cur)}, with ${formatMoney(overdue.reduce((s, i) => s + invoiceBalance(i), 0), cur)} overdue.`,
        `Team logged ${formatHours(totalHrs)} and completed ${doneIn.length} tasks; ${overdueTasks.length} tasks are overdue.`,
        `${newClients.length} new clients/leads; open pipeline ${formatMoney(openDeals.reduce((s, d) => s + d.value, 0), cur)} across ${openDeals.length} deals.`,
        `${goals.filter((g) => g.status === "active").length} active goals, ${atRisk.length} at risk.`,
      ];
      const watch = [overdue.length && `Follow up on ${overdue.length} overdue invoice${overdue.length > 1 ? "s" : ""}.`, atRisk.length && `Review at-risk goals: ${atRisk.map((g) => g.title).slice(0, 2).join(", ")}.`, overdueTasks.length > 3 && `Clear the overdue task backlog (${overdueTasks.length}).`, margin != null && margin < 15 && `Margin is thin at ${formatPercent(margin, 1)}; review pricing and costs.`].filter(Boolean) as string[];
      return {
        title: "Executive summary", kpis: [["Revenue", formatMoney(rev, cur, true)], ["Net profit", formatMoney(rev - exp, cur, true)], ["Hours", formatHours(totalHrs)], ["Tasks done", String(doneIn.length)]],
        summary: [...highlights, ...(watch.length ? [`Worth your attention: ${watch.join(" ")}`] : [])],
        tables: [{ title: "Top clients by revenue", head: ["Client", "Invoiced"], right: [1], rows: revenueByClient(invoices.filter((i) => inR(i.issue_date)), clients, 120).slice(0, 5).map((c) => [c.name, formatMoney(c.value, cur)]) }],
      };
    }
  }
}

function Inner() {
  const { role, business, mode } = useSession();
  const employees = useTable("employees").data;
  const projects = useTable("projects").data;
  const available = REPORTS.filter((r) => !r.ownerOnly || role === "owner");
  const [id, setId] = React.useState<ReportId>(available[0].id);
  const [preset, setPreset] = React.useState("this_month");
  const [[from, to], setRange] = React.useState<[string, string]>(() => presetRange("this_month"));
  const [employee, setEmployee] = React.useState<string | null>(null);
  const [project, setProject] = React.useState<string | null>(null);
  const [department, setDepartment] = React.useState<string | null>(null);
  const depts = Array.from(new Set(employees.map((e) => e.department).filter(Boolean))) as string[];
  const report = useReport(id, from, to, { employee, project, department });
  const period = `${format(parseISO(from), "MMM d, yyyy")} – ${format(parseISO(to), "MMM d, yyyy")}`;
  const stamp = `${id}-${from}-to-${to}`;
  const note = mode === "demo" ? "Generated from fictional demo data." : "Generated by OwnerOS from your recorded data. Summary text is computed from the figures shown; verify financial figures against your accounting system.";

  const pdf = () => exportPdf({ title: report.title, subtitle: period, businessName: business?.name, filename: `${stamp}.pdf`, footnote: note, sections: [{ table: { head: report.kpis.map((k) => k[0]), body: [report.kpis.map((k) => k[1])] } }, { heading: "Summary", paragraphs: report.summary }, ...report.tables.filter((t) => t.rows.length).map((t) => ({ heading: t.title, table: { head: t.head, body: t.rows, align: t.head.map((_, i) => (t.right?.includes(i) ? "right" as const : "left" as const)) } }))] });
  const csv = () => {
    const rows = report.tables.flatMap((t) => t.rows.map((r) => ({ Section: t.title, ...Object.fromEntries(t.head.map((h, i) => [h, r[i]])) })));
    const head = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
    downloadFile(`${stamp}.csv`, toCsv(rows.map((r) => Object.fromEntries(head.map((h) => [h, (r as Record<string, unknown>)[h] ?? ""])))));
  };

  return (
    <>
      <PageHeader title="Reports" description="Filter by date, person, project, or department. Export to PDF or CSV." actions={<><Button size="sm" variant="outline" onClick={csv}><Download className="size-3.5" /> CSV</Button><Button size="sm" onClick={pdf}><FileDown className="size-3.5" /> PDF</Button></>} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[230px_1fr]">
        <nav className="grid content-start gap-1">
          {available.map((r) => (
            <button key={r.id} onClick={() => setId(r.id)} className={cn("flex items-start gap-2.5 rounded-lg px-3 py-2 text-left transition hover:bg-accent", id === r.id && "bg-accent")}>
              <r.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span><span className="block text-[13px] font-medium">{r.label}</span><span className="block text-xs text-muted-foreground">{r.desc}</span></span>
            </button>
          ))}
        </nav>
        <div className="grid min-w-0 content-start gap-4">
          <div className="flex flex-wrap items-end gap-3 surface rounded-xl border p-3">
            <Field label="Period" className="w-36"><SimpleSelect value={preset} onChange={(p) => { const v = p ?? "this_month"; setPreset(v); if (v !== "custom") setRange(presetRange(v)); }} options={PRESETS.map((p) => ({ value: p.id, label: p.label }))} /></Field>
            <Field label="From" className="w-36"><Input type="date" value={from} max={to} onChange={(e) => { setPreset("custom"); setRange([e.target.value, to]); }} /></Field>
            <Field label="To" className="w-36"><Input type="date" value={to} min={from} onChange={(e) => { setPreset("custom"); setRange([from, e.target.value]); }} /></Field>
            {["time", "tasks"].includes(id) && <>
              <Field label="Employee" className="w-40"><SimpleSelect value={employee} allowNone="Everyone" onChange={setEmployee} options={employees.map((e) => ({ value: e.id, label: e.full_name }))} /></Field>
              <Field label="Department" className="w-40"><SimpleSelect value={department} allowNone="All" onChange={setDepartment} options={depts.map((d) => ({ value: d, label: d }))} /></Field>
              <Field label="Project" className="w-40"><SimpleSelect value={project} allowNone="All" onChange={setProject} options={projects.map((p) => ({ value: p.id, label: p.name }))} /></Field>
            </>}
          </div>
          <SectionCard title={report.title} description={period} tag={mode === "demo" ? <SourceBadge source="demo" /> : undefined}>
            <div className="grid gap-5">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{report.kpis.map(([l, v]) => <div key={l} className="rounded-lg border px-3 py-2"><div className="text-xs text-muted-foreground">{l}</div><div className="tabular mt-0.5 text-lg font-semibold">{v}</div></div>)}</div>
              <div>
                <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-medium">Summary <Badge variant="outline">Computed from the figures in this report</Badge></div>
                {id === "executive" ? <ul className="grid list-disc gap-1.5 pl-5 text-[13.5px]">{report.summary.map((s, i) => <li key={i}>{s}</li>)}</ul> : report.summary.map((s, i) => <p key={i} className="mb-1.5 text-[13.5px]">{s}</p>)}
              </div>
              {report.tables.map((t) => (
                <div key={t.title}>
                  <div className="mb-1.5 text-[12.5px] font-medium">{t.title}</div>
                  {t.rows.length === 0 ? <p className="text-[13px] text-muted-foreground">Nothing in this period.</p> : (
                    <div className="max-h-96 overflow-auto rounded-xl border scrollbar-thin">
                      <Table>
                        <TableHeader><TableRow>{t.head.map((h, i) => <TableHead key={h} className={cn(t.right?.includes(i) && "text-right")}>{h}</TableHead>)}</TableRow></TableHeader>
                        <TableBody>{t.rows.map((r, ri) => <TableRow key={ri}>{r.map((c, ci) => <TableCell key={ci} className={cn(t.right?.includes(ci) && "tabular text-right", ci === 0 && "font-medium")}>{c}</TableCell>)}</TableRow>)}</TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      </div>
    </>
  );
}

export default function ReportsPage() {
  return <React.Suspense><Inner /></React.Suspense>;
}
