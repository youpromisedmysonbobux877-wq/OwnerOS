"use client";
import * as React from "react";
import { format, parseISO, subDays, startOfMonth, subMonths, endOfMonth, addDays, startOfDay, differenceInCalendarDays } from "date-fns";
import { Flag, Pencil, Download, Info, Coffee, AlertTriangle, History } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Avatar } from "@/components/ui/avatar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, Field, SectionCard, StatCard } from "@/components/app/primitives";
import { BarList, BarsChart, SERIES } from "@/components/app/charts";
import { SimpleSelect } from "@/components/forms/form-utils";
import { EntryEditDialog, TimesheetWeek, TS_BADGE, WeekPicker, weekOvertime, weekStartOf } from "@/components/time/timesheet";
import { PresenceDot } from "./directory";
import { useTable, useStore } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { calcEntry, forgotToClockOut, timesheetDays, laborCost, breakMinutes } from "@/lib/time";
import { cn, downloadFile, formatDuration, formatHours, formatMoney, formatNumber, toCsv } from "@/lib/utils";
import type { BusinessSettings, TimeEntry } from "@/lib/types";

function useTick(ms = 1000) {
  const [, set] = React.useState(0);
  React.useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

/* ───────── Live time board + entry log ───────── */
export function TimePanel() {
  useTick(15000);
  const settings = useSettings();
  const employees = useTable("employees").data.filter((e) => e.status !== "inactive");
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const [editing, setEditing] = React.useState<TimeEntry | null>(null);
  const [emp, setEmp] = React.useState<string | null>(null);
  const [days, setDays] = React.useState("7");
  const now = new Date();
  const active = entries.filter((e) => !e.clock_out);
  const flagged = entries.filter((e) => e.flagged);
  const forgot = active.filter((e) => forgotToClockOut(e, settings, now));
  const name = (id: string) => employees.find((e) => e.id === id)?.full_name ?? "Former employee";
  const since = subDays(startOfDay(now), Number(days) - 1);
  const log = entries.filter((e) => (!emp || e.employee_id === emp) && parseISO(e.clock_in) >= since).sort((a, b) => b.clock_in.localeCompare(a.clock_in));

  const exportCsv = () => downloadFile(`time-entries-${format(now, "yyyy-MM-dd")}.csv`, toCsv(log.map((e) => { const c = calcEntry(e, breaks, settings, now); return { Employee: name(e.employee_id), "Clock in": e.clock_in, "Clock out": e.clock_out ?? "", "Gross hours": c.grossHours.toFixed(2), "Break minutes": Math.round(c.breakMinutes), "Payable hours": c.payableHours.toFixed(2), Edited: e.edited ? e.edit_reason ?? "yes" : "", Flagged: e.flagged ? e.flag_reason ?? "yes" : "" }; })));

  return (
    <div className="grid gap-4">
      {(flagged.length > 0 || forgot.length > 0) && (
        <SectionCard title="Needs your attention" description="Flagged entries and likely missed clock-outs">
          <div className="divide-y rounded-xl border">
            {[...forgot.map((e) => ({ e, kind: "forgot" as const })), ...flagged.map((e) => ({ e, kind: "flag" as const }))].map(({ e, kind }) => (
              <div key={e.id + kind} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-[13px]">
                {kind === "forgot" ? <AlertTriangle className="size-4 text-danger" /> : <Flag className="size-4 text-warning" />}
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{name(e.employee_id)} · {format(parseISO(e.clock_in), "EEE MMM d, h:mm a")}</div>
                  <div className="text-xs text-muted-foreground">{kind === "forgot" ? `Still clocked in after ${Math.floor((now.getTime() - parseISO(e.clock_in).getTime()) / 3600000)} hours` : e.flag_reason}</div>
                </div>
                <Button size="sm" variant="outline" onClick={() => setEditing(e)}><Pencil className="size-3.5" /> Review & correct</Button>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
      <SectionCard title="Who's working" description={`${active.length} of ${employees.length} clocked in right now`}>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {employees.map((e) => {
            const a = active.find((x) => x.employee_id === e.id);
            const br = a ? breaks.find((b) => b.time_entry_id === a.id && !b.end_at) : null;
            return (
              <div key={e.id} className={cn("flex items-center gap-2.5 rounded-lg border px-3 py-2", !a && "opacity-60")}>
                <div className="relative"><Avatar name={e.full_name} size={28} /><span className="absolute -bottom-0.5 -right-0.5"><PresenceDot state={a ? (br ? "break" : "in") : "out"} /></span></div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium">{e.full_name}</div>
                  <div className="tabular text-xs text-muted-foreground">{a ? <>{br ? <><Coffee className="inline size-3" /> break · </> : null}{formatDuration(now.getTime() - parseISO(a.clock_in).getTime()).slice(0, 5)} since {format(parseISO(a.clock_in), "h:mm a")}</> : "Off the clock"}</div>
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>
      <SectionCard
        title="Time entries"
        action={<Button size="sm" variant="ghost" onClick={exportCsv}><Download className="size-3.5" /> CSV</Button>}
        contentClassName="px-0 pb-2"
      >
        <div className="flex flex-wrap gap-2 px-5 pb-3">
          <SimpleSelect className="h-8 w-44" value={emp} allowNone="Everyone" onChange={setEmp} options={employees.map((e) => ({ value: e.id, label: e.full_name }))} />
          <SimpleSelect className="h-8 w-36" value={days} onChange={(v) => setDays(v ?? "7")} options={[{ value: "1", label: "Today" }, { value: "7", label: "Last 7 days" }, { value: "14", label: "Last 14 days" }, { value: "30", label: "Last 30 days" }]} />
        </div>
        {log.length === 0 ? <EmptyState title="No entries in this range" className="py-8" /> : (
          <div className="max-h-[480px] overflow-auto scrollbar-thin">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-card-solid"><TableRow><TableHead className="pl-5">Employee</TableHead><TableHead>Date</TableHead><TableHead>In → Out</TableHead><TableHead className="text-right">Breaks</TableHead><TableHead className="text-right">Payable</TableHead><TableHead /><TableHead className="w-10 pr-5" /></TableRow></TableHeader>
              <TableBody>
                {log.slice(0, 200).map((e) => {
                  const c = calcEntry(e, breaks, settings, now);
                  return (
                    <TableRow key={e.id}>
                      <TableCell className="pl-5 font-medium">{name(e.employee_id)}</TableCell>
                      <TableCell className="tabular whitespace-nowrap text-muted-foreground">{format(parseISO(e.clock_in), "EEE MMM d")}</TableCell>
                      <TableCell className="tabular whitespace-nowrap">{format(parseISO(e.clock_in), "h:mm a")} → {e.clock_out ? format(parseISO(e.clock_out), "h:mm a") : <span className="text-success">active</span>}</TableCell>
                      <TableCell className="tabular text-right text-muted-foreground">{c.breakMinutes ? `${Math.round(c.breakMinutes)}m` : "—"}</TableCell>
                      <TableCell className="tabular text-right">{formatHours(c.payableHours)}</TableCell>
                      <TableCell><div className="flex gap-1">{e.edited && <Badge variant="outline" title={e.edit_reason ?? ""}>Edited</Badge>}{e.flagged && <Badge variant="warning">Flagged</Badge>}</div></TableCell>
                      <TableCell className="pr-5"><Button size="icon-sm" variant="ghost" aria-label="Correct entry" onClick={() => setEditing(e)}><Pencil className="size-3.5" /></Button></TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </SectionCard>
      <EntryEditDialog entry={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

/* ───────── Timesheet review ───────── */
export function TimesheetsPanel() {
  const settings = useSettings();
  const employees = useTable("employees").data.filter((e) => e.status !== "inactive" && e.role !== "owner");
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const sheets = useTable("timesheets").data;
  const [week, setWeek] = React.useState(() => weekStartOf(subDays(new Date(), 7)));
  const [selected, setSelected] = React.useState<string | null>(null);
  const ps = format(week, "yyyy-MM-dd");
  const rows = employees.map((e) => {
    const days = timesheetDays(entries.filter((x) => x.employee_id === e.id), breaks, settings, week, 7);
    const ot = weekOvertime(days.map((d) => d.hours), settings);
    const sheet = sheets.find((s) => s.employee_id === e.id && s.period_start === ps);
    const flagged = days.flatMap((d) => d.entries).filter((x) => x.entry.flagged).length;
    return { e, ot, status: sheet?.status ?? ("open" as const), flagged };
  });
  const pending = rows.filter((r) => r.status === "submitted").length;
  const sel = selected ?? rows.find((r) => r.status === "submitted")?.e.id ?? rows[0]?.e.id ?? null;

  const exportAll = () => downloadFile(`timesheets-${ps}.csv`, toCsv(rows.map((r) => ({ Employee: r.e.full_name, Week: ps, "Total hours": r.ot.total.toFixed(2), Regular: r.ot.regular.toFixed(2), Overtime: r.ot.overtime.toFixed(2), Status: TS_BADGE[r.status].label, "Flagged entries": r.flagged }))));

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <WeekPicker week={week} onChange={(w) => { setWeek(w); setSelected(null); }} />
        {pending > 0 && <Badge variant="brand">{pending} awaiting approval</Badge>}
        <Button size="sm" variant="outline" className="ml-auto" onClick={exportAll}><Download className="size-3.5" /> Export week</Button>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr]">
        <div className="divide-y self-start surface rounded-xl border">
          {rows.map((r) => (
            <button key={r.e.id} onClick={() => setSelected(r.e.id)} className={cn("flex w-full items-center gap-3 px-3 py-2.5 text-left text-[13px] transition hover:bg-accent/50", sel === r.e.id && "bg-accent")}>
              <Avatar name={r.e.full_name} size={26} />
              <div className="min-w-0 flex-1"><div className="truncate font-medium">{r.e.full_name}</div><div className="tabular text-xs text-muted-foreground">{formatHours(r.ot.total)}{r.ot.overtime > 0 && ` · ${formatHours(r.ot.overtime)} OT`}</div></div>
              <div className="flex flex-col items-end gap-1">{r.flagged > 0 && <Flag className="size-3 text-warning" />}<Badge variant={TS_BADGE[r.status].variant} className="text-[10.5px]">{TS_BADGE[r.status].label}</Badge></div>
            </button>
          ))}
        </div>
        {sel ? <TimesheetWeek key={sel + ps} employeeId={sel} week={week} mode="manager" /> : <EmptyState title="No team members" />}
      </div>
    </div>
  );
}

/* ───────── Workforce analytics ───────── */
const RANGES = [
  { id: "week", label: "Last 7 days" }, { id: "month", label: "This month" }, { id: "last_month", label: "Last month" }, { id: "90", label: "Last 90 days" },
];
function rangeOf(id: string, now = new Date()): [Date, Date] {
  if (id === "week") return [subDays(startOfDay(now), 6), addDays(startOfDay(now), 1)];
  if (id === "month") return [startOfMonth(now), addDays(startOfDay(now), 1)];
  if (id === "last_month") { const s = startOfMonth(subMonths(now, 1)); return [s, addDays(endOfMonth(s), 1)]; }
  return [subDays(startOfDay(now), 89), addDays(startOfDay(now), 1)];
}

export function WorkforceAnalytics() {
  const { role, business } = useSession();
  const settings = useSettings();
  const employees = useTable("employees").data;
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const projects = useTable("projects").data;
  const [range, setRange] = React.useState("month");
  const [dept, setDept] = React.useState<string | null>(null);
  const [emp, setEmp] = React.useState<string | null>(null);
  const [proj, setProj] = React.useState<string | null>(null);
  const [from, to] = rangeOf(range);
  const depts = Array.from(new Set(employees.map((e) => e.department).filter(Boolean))) as string[];
  const people = employees.filter((e) => e.status !== "inactive" && (!dept || e.department === dept) && (!emp || e.id === emp));
  const inRange = entries.filter((e) => { const d = parseISO(e.clock_in); return d >= from && d < to && people.some((p) => p.id === e.employee_id) && (!proj || e.project_id === proj); });
  const per = people.map((p) => {
    const mine = inRange.filter((e) => e.employee_id === p.id);
    const hours = mine.reduce((s, e) => s + calcEntry(e, breaks, settings).payableHours, 0);
    const brk = mine.reduce((s, e) => s + breaks.filter((b) => b.time_entry_id === e.id).reduce((x, b) => x + breakMinutes(b), 0), 0);
    const daysWorked = new Set(mine.map((e) => e.clock_in.slice(0, 10))).size;
    // overtime computed per calendar week
    const weeks = new Map<string, number[]>();
    for (const e of mine) {
      const wk = format(parseISO(e.clock_in), "RRRR-II");
      const arr = weeks.get(wk) ?? [];
      arr.push(calcEntry(e, breaks, settings).payableHours);
      weeks.set(wk, arr);
    }
    const overtime = [...weeks.values()].reduce((s, hs) => s + weekOvertime(hs, { ...settings, overtime_daily_threshold: null } as BusinessSettings).overtime, 0);
    const done = tasks.filter((t) => t.completed_at && parseISO(t.completed_at) >= from && parseISO(t.completed_at) < to && assignments.some((a) => a.task_id === t.id && a.employee_id === p.id));
    const onTime = done.filter((t) => !t.due_date || t.completed_at!.slice(0, 10) <= t.due_date).length;
    return { p, hours, brk, daysWorked, overtime, done: done.length, onTime, cost: laborCost(hours, p, overtime, settings.overtime_multiplier) };
  });
  const total = per.reduce((s, r) => s + r.hours, 0);
  const ot = per.reduce((s, r) => s + r.overtime, 0);
  const cost = per.reduce((s, r) => s + (r.cost ?? 0), 0);
  const done = per.reduce((s, r) => s + r.done, 0);
  const onTime = per.reduce((s, r) => s + r.onTime, 0);
  const spanDays = Math.max(1, differenceInCalendarDays(to, from));
  const weekly = Array.from({ length: Math.ceil(spanDays / 7) }, (_, i) => {
    const s = addDays(from, i * 7); const e = addDays(s, 7);
    const h = inRange.filter((x) => { const d = parseISO(x.clock_in); return d >= s && d < e; }).reduce((a, x) => a + calcEntry(x, breaks, settings).payableHours, 0);
    return { label: format(s, "MMM d"), hours: Math.round(h * 10) / 10 };
  });
  const exportCsv = () => downloadFile(`workforce-${range}.csv`, toCsv(per.map((r) => ({ Employee: r.p.full_name, Department: r.p.department ?? "", "Payable hours": r.hours.toFixed(2), "Overtime hours": r.overtime.toFixed(2), "Days worked": r.daysWorked, "Break minutes": Math.round(r.brk), "Tasks completed": r.done, ...(role === "owner" ? { "Labor cost": r.cost?.toFixed(2) ?? "" } : {}) }))));

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <SimpleSelect className="h-8 w-36" value={range} onChange={(v) => setRange(v ?? "month")} options={RANGES.map((r) => ({ value: r.id, label: r.label }))} />
        <SimpleSelect className="h-8 w-40" value={dept} allowNone="All departments" onChange={setDept} options={depts.map((d) => ({ value: d, label: d }))} />
        <SimpleSelect className="h-8 w-40" value={emp} allowNone="Everyone" onChange={setEmp} options={employees.map((e) => ({ value: e.id, label: e.full_name }))} />
        <SimpleSelect className="h-8 w-40" value={proj} allowNone="All projects" onChange={setProj} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
        <Button size="sm" variant="outline" className="ml-auto" onClick={exportCsv}><Download className="size-3.5" /> CSV</Button>
      </div>
      <div className="flex items-start gap-2 surface rounded-xl border px-4 py-3 text-[12.5px] text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" />
        Hours and task counts show workload and capacity, not how well someone is doing. Use them as context for conversations, alongside quality, outcomes, and the nature of each person&apos;s role.
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Payable hours" value={formatHours(total)} hint={`${people.length} people`} />
        <StatCard label="Avg per person" value={formatHours(people.length ? total / people.length : 0)} />
        <StatCard label="Overtime" value={formatHours(ot)} hint={`over ${settings.overtime_weekly_threshold}h/week`} />
        <StatCard label="Tasks completed" value={formatNumber(done)} hint={done ? `${Math.round((onTime / done) * 100)}% on time` : undefined} />
        {role === "owner" ? <StatCard label="Labor cost (est.)" value={formatMoney(cost, business?.currency, true)} hint="from hourly rates" /> : <StatCard label="Days worked" value={formatNumber(per.reduce((s, r) => s + r.daysWorked, 0))} />}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="Hours by person"><BarList items={per.map((r) => ({ id: r.p.id, name: r.p.full_name, value: r.hours })).sort((a, b) => b.value - a.value)} format="hours" /></SectionCard>
        <SectionCard title="Hours by week"><BarsChart data={weekly} format="hours" series={[{ key: "hours", label: "Payable hours", color: SERIES[0] }]} height={220} /></SectionCard>
      </div>
      <SectionCard title="Breakdown" contentClassName="px-0 pb-2">
        <div className="overflow-x-auto scrollbar-thin">
          <Table>
            <TableHeader><TableRow><TableHead className="pl-5">Person</TableHead><TableHead className="text-right">Hours</TableHead><TableHead className="text-right">Overtime</TableHead><TableHead className="text-right">Days</TableHead><TableHead className="text-right">Breaks</TableHead><TableHead className="text-right">Tasks done</TableHead>{role === "owner" && <TableHead className="pr-5 text-right">Labor cost</TableHead>}</TableRow></TableHeader>
            <TableBody>
              {per.map((r) => (
                <TableRow key={r.p.id}>
                  <TableCell className="pl-5"><div className="font-medium">{r.p.full_name}</div><div className="text-xs text-muted-foreground">{r.p.department}</div></TableCell>
                  <TableCell className="tabular text-right">{formatHours(r.hours)}</TableCell>
                  <TableCell className="tabular text-right">{r.overtime ? formatHours(r.overtime) : "—"}</TableCell>
                  <TableCell className="tabular text-right">{r.daysWorked}</TableCell>
                  <TableCell className="tabular text-right">{r.brk ? `${Math.round(r.brk)}m` : "—"}</TableCell>
                  <TableCell className="tabular text-right">{r.done}</TableCell>
                  {role === "owner" && <TableCell className="pr-5 tabular text-right">{r.cost == null ? "—" : formatMoney(r.cost, business?.currency)}</TableCell>}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </SectionCard>
    </div>
  );
}

/* ───────── Audit trail ───────── */
export function AuditPanel() {
  const logs = useTable("audit_logs").data;
  const [entity, setEntity] = React.useState<string | null>(null);
  const entities = Array.from(new Set(logs.map((l) => l.entity)));
  const rows = logs.filter((l) => !entity || l.entity === entity).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const fmt = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) ? format(parseISO(v), "MMM d, h:mm a") : v == null ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const diff = (b: Record<string, unknown> | null, a: Record<string, unknown> | null) => {
    if (!a) return [];
    return Object.keys(a).filter((k) => !["updated_at", "created_at", "edited", "edit_reason"].includes(k) && JSON.stringify(a[k]) !== JSON.stringify(b?.[k])).slice(0, 4).map((k) => ({ k, from: b?.[k], to: a[k] }));
  };
  return (
    <SectionCard title="Audit trail" description="Sensitive changes: time edits, timesheet decisions, invoices, expenses, team membership, and connections. Entries can't be edited or deleted." action={<SimpleSelect className="h-8 w-40" value={entity} allowNone="Everything" onChange={setEntity} options={entities.map((e) => ({ value: e, label: e.replace(/_/g, " ") }))} />}>
      {rows.length === 0 ? <EmptyState icon={History} title="Nothing recorded yet" description="Changes to time entries, timesheets, and financial records will appear here." /> : (
        <div className="divide-y rounded-xl border">
          {rows.slice(0, 200).map((l) => (
            <div key={l.id} className="grid gap-1 px-4 py-3 text-[13px]">
              <div className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium">{l.actor_name}</span><span className="text-muted-foreground">{l.action} · {l.entity.replace(/_/g, " ")}</span><span className="ml-auto text-xs text-muted-foreground">{format(parseISO(l.created_at), "MMM d, yyyy h:mm a")}</span></div>
              {l.reason && <div className="text-xs"><span className="text-muted-foreground">Reason:</span> {l.reason}</div>}
              {diff(l.before, l.after).map((d) => <div key={d.k} className="text-xs text-muted-foreground"><code className="text-foreground/80">{d.k}</code>: {fmt(d.from)} → <span className="text-foreground">{fmt(d.to)}</span></div>)}
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

/* ───────── Time & break policies ───────── */
export function PoliciesPanel() {
  const { business, updateBusiness, role } = useSession();
  const settings = useSettings();
  const [v, setV] = React.useState(settings);
  React.useEffect(() => setV(settings), [business?.settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const owner = role === "owner";
  const set = <K extends keyof BusinessSettings>(k: K, val: BusinessSettings[K]) => setV((s) => ({ ...s, [k]: val }));
  const save = async () => {
    if (v.overtime_weekly_threshold < 1 || v.overtime_weekly_threshold > 80) return toast.error("Weekly overtime threshold should be between 1 and 80 hours.");
    if (v.overtime_multiplier < 1 || v.overtime_multiplier > 3) return toast.error("Overtime multiplier should be between 1 and 3.");
    await updateBusiness({ settings: { ...business!.settings, ...v } });
    toast.success("Policies saved");
  };
  return (
    <SectionCard title="Time, break, and overtime policies" description="Used to calculate payable hours, overtime, and alerts. Check your local labor rules; OwnerOS doesn't give legal advice.">
      <fieldset disabled={!owner} className="grid gap-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Weekly overtime after (hours)"><Input type="number" min={1} value={v.overtime_weekly_threshold} onChange={(e) => set("overtime_weekly_threshold", Number(e.target.value))} /></Field>
          <Field label="Daily overtime after (hours)" hint="Leave empty if not used"><Input type="number" min={1} value={v.overtime_daily_threshold ?? ""} onChange={(e) => set("overtime_daily_threshold", e.target.value === "" ? null : Number(e.target.value))} /></Field>
          <Field label="Overtime pay multiplier"><Input type="number" step="0.1" min={1} value={v.overtime_multiplier} onChange={(e) => set("overtime_multiplier", Number(e.target.value))} /></Field>
          <Field label="Paid break allowance (minutes)" hint="Breaks up to this length count as paid"><Input type="number" min={0} value={v.paid_break_minutes} onChange={(e) => set("paid_break_minutes", Number(e.target.value))} /></Field>
          <Field label="Missed clock-out alert after (hours)"><Input type="number" min={1} value={v.forgot_clock_out_hours} onChange={(e) => set("forgot_clock_out_hours", Number(e.target.value))} /></Field>
          <Field label="Deduct unpaid breaks automatically"><div className="flex h-9 items-center"><Switch checked={v.auto_deduct_unpaid_breaks} onCheckedChange={(c) => set("auto_deduct_unpaid_breaks", c)} /></div></Field>
        </div>
        <Field label="Break policy shown to employees"><Textarea value={v.break_policy_note ?? ""} onChange={(e) => set("break_policy_note", e.target.value)} placeholder="e.g. Take a 30-minute unpaid lunch for shifts over 6 hours, plus two paid 10-minute breaks." className="min-h-16" /></Field>
        {owner ? <div className="flex justify-end"><Button onClick={save}>Save policies</Button></div> : <p className="text-xs text-muted-foreground">Only the owner can change policies.</p>}
      </fieldset>
    </SectionCard>
  );
}
