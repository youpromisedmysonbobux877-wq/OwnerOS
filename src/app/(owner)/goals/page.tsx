"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { addDays, differenceInCalendarDays, format, max as maxDate, min as minDate, parseISO, startOfMonth, addMonths, isBefore } from "date-fns";
import { Plus, Target, Pencil, Trash2, CheckCircle2, Zap, AlertTriangle, Sparkles, ListPlus, TrendingUp, Flag } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SectionCard, StatCard, EmptyState, Field, LoadingBlock } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { Avatar } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Sparkline } from "@/components/app/charts";
import { SimpleSelect, useSubmit } from "@/components/forms/form-utils";
import { PRIORITIES } from "@/components/forms/task-form";
import { useQuickActions } from "@/components/forms/quick-actions";
import { useGoalValues } from "@/components/goals/goal-values";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useFinance } from "@/lib/hooks";
import { goalProgress, goalRisk } from "@/lib/insights";
import { cn, formatMoney, formatNumber } from "@/lib/utils";
import type { Goal } from "@/lib/types";

const METRICS: { value: Goal["metric"]; label: string; unit: string; ownerOnly?: boolean }[] = [
  { value: "manual", label: "Tracked manually", unit: "" },
  { value: "monthly_revenue", label: "Monthly revenue (from Financials)", unit: "USD", ownerOnly: true },
  { value: "profit_margin", label: "Profit margin % (from Financials)", unit: "%", ownerOnly: true },
  { value: "active_clients", label: "Active clients (from CRM)", unit: "clients" },
  { value: "employees", label: "Active team members (from Team)", unit: "people" },
];

function fmtValue(v: number, unit: string | null, currency?: string) {
  if (unit === "USD" || unit === currency) return formatMoney(v, currency, v >= 10000);
  if (unit === "%") return `${formatNumber(v, 1)}%`;
  return `${formatNumber(v, v % 1 ? 1 : 0)}${unit ? ` ${unit}` : ""}`;
}

function GoalForm({ open, onOpenChange, goal }: { open: boolean; onOpenChange: (o: boolean) => void; goal?: Goal | null }) {
  const store = useStore();
  const { role, business } = useSession();
  const employees = useTable("employees").data;
  const projects = useTable("projects").data;
  const [v, setV] = React.useState<Partial<Goal>>({});
  const [err, setErr] = React.useState("");
  React.useEffect(() => {
    if (!open) return;
    setErr("");
    setV(goal ?? { metric: "manual", priority: "medium", start_date: format(new Date(), "yyyy-MM-dd"), target_date: format(addDays(new Date(), 90), "yyyy-MM-dd"), project_ids: [], current_value: 0, status: "active" });
  }, [open, goal]);
  const set = <K extends keyof Goal>(k: K, val: Goal[K]) => setV((s) => ({ ...s, [k]: val }));
  const metrics = METRICS.filter((m) => !m.ownerOnly || role === "owner");
  const { pending, run } = useSubmit(async () => {
    const unit = v.metric === "manual" ? v.unit ?? null : v.metric === "monthly_revenue" ? business?.currency ?? "USD" : METRICS.find((m) => m.value === v.metric)?.unit ?? null;
    const p = { title: v.title!.trim(), description: v.description || null, metric: v.metric!, target_value: Number(v.target_value), current_value: Number(v.current_value ?? 0), unit, start_date: v.start_date!, target_date: v.target_date!, priority: v.priority ?? "medium", owner_employee_id: v.owner_employee_id ?? null, project_ids: v.project_ids ?? [], status: v.status ?? "active" };
    if (goal) {
      const history = goal.current_value !== p.current_value && p.metric === "manual" ? [...goal.history, { date: format(new Date(), "yyyy-MM-dd"), value: p.current_value }] : goal.history;
      await store.update("goals", goal.id, { ...p, history });
    } else await store.insert("goals", { ...p, history: [{ date: p.start_date, value: p.current_value }] });
  }, goal ? "Goal updated" : "Goal created");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader><DialogTitle>{goal ? "Edit goal" : "New goal"}</DialogTitle><DialogDescription>Make it measurable: a number, a deadline, and someone who owns it.</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={async (e) => {
          e.preventDefault();
          if (!v.title?.trim()) return setErr("Give the goal a title.");
          if (!(Number(v.target_value) > 0)) return setErr("Set a target greater than zero.");
          if (!v.start_date || !v.target_date || v.target_date <= v.start_date) return setErr("The target date must be after the start date.");
          if (await run(undefined)) onOpenChange(false);
        }}>
          <Field label="Goal"><Input value={v.title ?? ""} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Reach $100k monthly revenue" autoFocus /></Field>
          <Field label="Why it matters"><Textarea value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} className="min-h-14" /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Measure" className="sm:col-span-2" hint={v.metric !== "manual" ? "Progress updates automatically from your data." : undefined}><SimpleSelect value={v.metric} onChange={(m) => set("metric", (m ?? "manual") as Goal["metric"])} options={metrics.map((m) => ({ value: m.value, label: m.label }))} /></Field>
            <Field label="Target"><Input type="number" step="any" value={v.target_value ?? ""} onChange={(e) => set("target_value", e.target.value as unknown as number)} /></Field>
            {v.metric === "manual" && <>
              <Field label="Current value"><Input type="number" step="any" value={v.current_value ?? 0} onChange={(e) => set("current_value", e.target.value as unknown as number)} /></Field>
              <Field label="Unit" hint="e.g. %, hires, customers"><Input value={v.unit ?? ""} onChange={(e) => set("unit", e.target.value)} /></Field>
            </>}
            <Field label="Priority"><SimpleSelect value={v.priority} onChange={(p) => set("priority", (p ?? "medium") as Goal["priority"])} options={PRIORITIES} /></Field>
            <Field label="Start"><Input type="date" value={v.start_date ?? ""} onChange={(e) => set("start_date", e.target.value)} /></Field>
            <Field label="Target date"><Input type="date" value={v.target_date ?? ""} onChange={(e) => set("target_date", e.target.value)} /></Field>
            <Field label="Owner"><SimpleSelect value={v.owner_employee_id} allowNone="No owner" onChange={(o) => set("owner_employee_id", o)} options={employees.map((e) => ({ value: e.id, label: e.full_name }))} /></Field>
          </div>
          {projects.length > 0 && (
            <Field label="Linked projects">
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {projects.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 text-[13px]"><Checkbox checked={v.project_ids?.includes(p.id)} onCheckedChange={(c) => set("project_ids", c ? [...(v.project_ids ?? []), p.id] : (v.project_ids ?? []).filter((x) => x !== p.id))} />{p.name}</label>
                ))}
              </div>
            </Field>
          )}
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save goal"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type G = Goal & { auto: boolean };

function GoalCard({ g, onEdit }: { g: G; onEdit: () => void }) {
  const store = useStore();
  const { business } = useSession();
  const milestones = useTable("milestones").data.filter((m) => m.goal_id === g.id).sort((a, b) => (a.due_date ?? "9").localeCompare(b.due_date ?? "9"));
  const employees = useTable("employees").data;
  const projects = useTable("projects").data;
  const { summary } = useFinance();
  const qa = useQuickActions();
  const [ms, setMs] = React.useState("");
  const [msDate, setMsDate] = React.useState("");
  const pct = goalProgress(g);
  const risk = goalRisk(g, milestones);
  const owner = employees.find((e) => e.id === g.owner_employee_id);
  const daysLeft = differenceInCalendarDays(parseISO(g.target_date), new Date());
  const linked = projects.filter((p) => g.project_ids.includes(p.id));
  const history = g.metric === "monthly_revenue" ? summary.series.slice(-7, -1).map((r) => r.revenue) : g.metric === "profit_margin" ? summary.series.slice(-7, -1).map((r) => (r.revenue ? (r.profit / r.revenue) * 100 : 0)) : [...g.history.map((h) => h.value), g.current_value];
  const addMilestone = async () => {
    if (!ms.trim()) return;
    await store.insert("milestones", { goal_id: g.id, title: ms.trim(), due_date: msDate || null, done: false });
    setMs(""); setMsDate("");
  };
  const complete = async () => { await store.update("goals", g.id, { status: "completed" }); toast.success("Goal completed. Nice work."); };
  return (
    <div className={cn("flex flex-col surface rounded-xl border", g.status !== "active" && "opacity-80")}>
      <div className="flex items-start gap-3 px-5 pt-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {g.status === "completed" ? <Badge variant="success"><CheckCircle2 className="size-3" />Completed</Badge> : risk.atRisk ? <Badge variant="danger"><AlertTriangle className="size-3" />At risk</Badge> : <Badge variant="success">On track</Badge>}
            {g.auto && <Badge variant="brand"><Zap className="size-3" />Auto-updating</Badge>}
            <Badge variant="outline" className="capitalize">{g.priority}</Badge>
          </div>
          <h3 className="mt-2 text-[14.5px] font-semibold tracking-[-0.01em]">{g.title}</h3>
          {g.description && <p className="mt-0.5 line-clamp-2 text-[12.5px] text-muted-foreground">{g.description}</p>}
        </div>
        <div className="flex shrink-0 gap-0.5">
          <Button size="icon-sm" variant="ghost" aria-label="Edit goal" onClick={onEdit}><Pencil className="size-3.5" /></Button>
          <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label="Delete goal"><Trash2 className="size-3.5" /></Button>} title={`Delete “${g.title}”?`} description="Its milestones are deleted too." destructive confirmLabel="Delete" onConfirm={async () => { for (const m of milestones) await store.remove("milestones", m.id); await store.remove("goals", g.id); toast.success("Goal deleted"); }} />
        </div>
      </div>
      <div className="grid gap-4 px-5 pb-5 pt-4">
        <div>
          <div className="mb-1.5 flex items-end justify-between gap-3">
            <div className="tabular text-xl font-semibold tracking-[-0.02em]">{fmtValue(g.current_value, g.unit, business?.currency)} <span className="text-sm font-normal text-muted-foreground">of {fmtValue(g.target_value, g.unit, business?.currency)}</span></div>
            <div className="w-24">{history.filter((x) => x).length > 1 && <Sparkline values={history} />}</div>
          </div>
          <Progress value={pct} className="h-2" indicatorClassName={g.status === "completed" ? "bg-[#0aac23]" : risk.atRisk ? "bg-[#dc3c3d]" : undefined} />
          <div className="mt-1.5 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
            <span>{Math.round(pct)}% · {g.status === "completed" ? "done" : daysLeft >= 0 ? `${daysLeft} days left` : `${-daysLeft} days past target`} · {format(parseISO(g.target_date), "MMM d, yyyy")}</span>
            {risk.atRisk && <span className="text-danger">{risk.reason}</span>}
          </div>
        </div>
        <div>
          <div className="mb-1.5 text-xs font-medium text-muted-foreground">Milestones {milestones.length > 0 && `· ${milestones.filter((m) => m.done).length}/${milestones.length}`}</div>
          <ul className="grid gap-1">
            {milestones.map((m) => {
              const late = !m.done && m.due_date && isBefore(parseISO(m.due_date), new Date());
              return (
                <li key={m.id} className="group flex items-center gap-2 text-[13px]">
                  <Checkbox checked={m.done} onCheckedChange={(c) => store.update("milestones", m.id, { done: !!c })} aria-label={`Mark ${m.title} done`} />
                  <span className={cn("flex-1", m.done && "text-muted-foreground line-through")}>{m.title}</span>
                  {m.due_date && <span className={cn("tabular text-xs", late ? "text-danger" : "text-muted-foreground")}>{format(parseISO(m.due_date), "MMM d")}</span>}
                  {!m.done && <button className="hidden text-xs text-muted-foreground hover:text-foreground group-hover:inline" onClick={() => qa.open("task", { task: { title: m.title, due_date: m.due_date ?? undefined, description: `Milestone for goal: ${g.title}`, project_id: g.project_ids[0] ?? null } })}>→ task</button>}
                  <button aria-label="Remove milestone" className="hidden text-muted-foreground hover:text-destructive group-hover:inline" onClick={() => store.remove("milestones", m.id)}><Trash2 className="size-3" /></button>
                </li>
              );
            })}
          </ul>
          <form className="mt-2 flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void addMilestone(); }}>
            <Input value={ms} onChange={(e) => setMs(e.target.value)} placeholder="Add a milestone" className="h-8 text-[13px]" />
            <Input type="date" value={msDate} onChange={(e) => setMsDate(e.target.value)} className="h-8 w-36 text-[13px]" aria-label="Milestone due date" />
            <Button size="sm" variant="outline" type="submit" disabled={!ms.trim()}><Plus className="size-3.5" /></Button>
          </form>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t pt-3 text-xs text-muted-foreground">
          {owner && <span className="inline-flex items-center gap-1.5"><Avatar name={owner.full_name} size={18} />{owner.full_name}</span>}
          {linked.map((p) => <Link key={p.id} href={`/tasks?tab=projects`} className="hover:text-foreground">▸ {p.name}</Link>)}
          <div className="ml-auto flex gap-1">
            {g.status === "active" && pct >= 100 && <Button size="xs" onClick={complete}><CheckCircle2 className="size-3" /> Mark complete</Button>}
            {g.status === "active" && <Button size="xs" variant="ghost" asChild><Link href={`/ai?prompt=${encodeURIComponent(`Build an action plan for my goal "${g.title}" (currently ${fmtValue(g.current_value, g.unit, business?.currency)} of ${fmtValue(g.target_value, g.unit, business?.currency)}, due ${g.target_date}).`)}`}><Sparkles className="size-3" /> Plan with AI</Link></Button>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Timeline({ goals }: { goals: G[] }) {
  const milestones = useTable("milestones").data;
  if (!goals.length) return <EmptyState title="No goals yet" />;
  const start = startOfMonth(minDate(goals.map((g) => parseISO(g.start_date))));
  const end = addMonths(startOfMonth(maxDate(goals.map((g) => parseISO(g.target_date)))), 1);
  const span = differenceInCalendarDays(end, start) || 1;
  const pos = (d: string | Date) => `${(differenceInCalendarDays(typeof d === "string" ? parseISO(d) : d, start) / span) * 100}%`;
  const months: Date[] = [];
  for (let m = start; m < end; m = addMonths(m, 1)) months.push(m);
  return (
    <div className="overflow-x-auto surface rounded-xl border scrollbar-thin">
      <div className="min-w-[760px]">
        <div className="relative ml-56 h-8 border-b">
          {months.map((m) => <div key={m.toISOString()} className="absolute top-0 h-full border-l pl-1.5 pt-2 text-[11px] text-muted-foreground" style={{ left: pos(m) }}>{format(m, "MMM yy")}</div>)}
        </div>
        {goals.map((g) => {
          const pct = goalProgress(g);
          return (
            <div key={g.id} className="flex items-center border-b last:border-0">
              <div className="w-56 shrink-0 truncate px-4 py-3 text-[13px] font-medium">{g.title}</div>
              <div className="relative h-11 flex-1">
                <div className="absolute inset-y-0 w-px bg-[var(--chart-2)]" style={{ left: pos(new Date()) }} title="Today" />
                <div className="absolute top-1/2 h-5 -translate-y-1/2 overflow-hidden rounded-md bg-muted" style={{ left: pos(g.start_date), width: `calc(${pos(g.target_date)} - ${pos(g.start_date)})` }}>
                  <div className={cn("h-full", g.status === "completed" ? "bg-[#0aac23]/70" : "bg-brand/70")} style={{ width: `${pct}%` }} />
                </div>
                {milestones.filter((m) => m.goal_id === g.id && m.due_date).map((m) => (
                  <div key={m.id} title={`${m.title} · ${format(parseISO(m.due_date!), "MMM d")}`} className={cn("absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 border-card", m.done ? "bg-[#0aac23]" : "bg-foreground")} style={{ left: pos(m.due_date!) }} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex gap-4 border-t px-4 py-2 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-brand/70" />Progress</span><span className="inline-flex items-center gap-1.5"><span className="size-2 rotate-45 bg-foreground" />Milestone</span><span className="inline-flex items-center gap-1.5"><span className="h-3 w-px bg-[var(--chart-2)]" />Today</span></div>
    </div>
  );
}

function Assistant({ goals }: { goals: G[] }) {
  const milestones = useTable("milestones").data;
  const qa = useQuickActions();
  const { business } = useSession();
  const items: { key: string; text: string; action?: () => void; actionLabel?: string }[] = [];
  for (const g of goals.filter((x) => x.status === "active")) {
    const risk = goalRisk(g, milestones);
    const gm = milestones.filter((m) => m.goal_id === g.id);
    const next = gm.filter((m) => !m.done).sort((a, b) => (a.due_date ?? "9").localeCompare(b.due_date ?? "9"))[0];
    const daysLeft = differenceInCalendarDays(parseISO(g.target_date), new Date());
    if (risk.atRisk) items.push({ key: g.id + "risk", text: `“${g.title}” is behind (${risk.reason}). ${g.target_value > g.current_value && daysLeft > 0 ? `You'd need about ${fmtValue((g.target_value - g.current_value) / Math.max(1, daysLeft / 30), g.unit, business?.currency)} of progress per month to hit it.` : ""}`, action: next ? () => qa.open("task", { task: { title: next.title, due_date: next.due_date ?? undefined, description: `Milestone for goal: ${g.title}` } }) : undefined, actionLabel: next ? "Make next milestone a task" : undefined });
    if (!gm.length) items.push({ key: g.id + "ms", text: `“${g.title}” has no milestones. Break it into 3–5 checkpoints so progress is visible.` });
    if (!g.owner_employee_id) items.push({ key: g.id + "own", text: `“${g.title}” has no owner. Goals with a named owner move faster.` });
    if (pctNear(g)) items.push({ key: g.id + "done", text: `“${g.title}” has reached its target. Mark it complete and set the next one.` });
  }
  return (
    <SectionCard title="Goal assistant" description="Suggestions from your goals and milestones" tag={<Badge variant="outline">Rule-based</Badge>}>
      {items.length === 0 ? <p className="text-[13px] text-muted-foreground">Everything looks on track. Keep going.</p> : (
        <ul className="grid gap-3">
          {items.slice(0, 6).map((i) => (
            <li key={i.key} className="text-[13px]">
              <div className="flex gap-2"><Flag className="mt-0.5 size-3.5 shrink-0 text-brand" /><span>{i.text}</span></div>
              {i.action && <Button size="xs" variant="outline" className="ml-5 mt-1.5" onClick={i.action}><ListPlus className="size-3" /> {i.actionLabel}</Button>}
            </li>
          ))}
        </ul>
      )}
      <Button size="sm" variant="ghost" className="mt-3 w-full" asChild><Link href="/ai?prompt=Suggest%20measurable%20goals%20for%20my%20business%20based%20on%20my%20data"><Sparkles className="size-3.5" /> Ask OwnerOS AI for new goals</Link></Button>
    </SectionCard>
  );
}
const pctNear = (g: Goal) => goalProgress(g) >= 100;

function Inner() {
  const { data, loading } = useTable("goals");
  const milestones = useTable("milestones").data;
  const value = useGoalValues();
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "goals";
  const [form, setForm] = React.useState<{ open: boolean; goal?: Goal | null }>({ open: false });
  const [filter, setFilter] = React.useState<"active" | "completed" | "all">("active");
  const goals = data.map(value).sort((a, b) => ({ urgent: 0, high: 1, medium: 2, low: 3 }[a.priority] - { urgent: 0, high: 1, medium: 2, low: 3 }[b.priority]));
  const shown = goals.filter((g) => filter === "all" || (filter === "active" ? g.status !== "completed" : g.status === "completed"));
  const active = goals.filter((g) => g.status === "active");
  const atRisk = active.filter((g) => goalRisk(g, milestones).atRisk);
  return (
    <>
      <PageHeader title="Goals & Growth" description="Measurable goals with milestones, owners, and progress that updates from your real data." actions={<Button size="sm" onClick={() => setForm({ open: true, goal: null })}><Plus className="size-3.5" /> New goal</Button>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Active goals" icon={Target} value={active.length} />
        <StatCard label="On track" icon={TrendingUp} value={active.length - atRisk.length} />
        <StatCard label="At risk" icon={AlertTriangle} value={atRisk.length} />
        <StatCard label="Completed" icon={CheckCircle2} value={goals.filter((g) => g.status === "completed").length} />
      </div>
      <Tabs value={tab} onValueChange={(t) => router.replace(`/goals?tab=${t}`, { scroll: false })}>
        <TabsList className="mb-4"><TabsTrigger value="goals">Goals</TabsTrigger><TabsTrigger value="timeline">Timeline</TabsTrigger></TabsList>
        <TabsContent value="goals">
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
            <div className="grid content-start gap-3">
              <div className="flex surface rounded-lg border p-0.5 self-start w-fit">
                {(["active", "completed", "all"] as const).map((f) => <button key={f} onClick={() => setFilter(f)} className={cn("rounded-md px-2.5 py-1 text-[12.5px] font-medium capitalize text-muted-foreground", filter === f && "bg-secondary text-foreground")}>{f}</button>)}
              </div>
              {loading ? <LoadingBlock /> : shown.length === 0 ? <EmptyState icon={Target} title="No goals here" description="Set a measurable goal to start tracking progress." action={<Button size="sm" onClick={() => setForm({ open: true })}>New goal</Button>} /> : (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{shown.map((g) => <GoalCard key={g.id} g={g} onEdit={() => setForm({ open: true, goal: data.find((x) => x.id === g.id) })} />)}</div>
              )}
            </div>
            <div className="content-start"><Assistant goals={goals} /></div>
          </div>
        </TabsContent>
        <TabsContent value="timeline"><Timeline goals={goals} /></TabsContent>
      </Tabs>
      <GoalForm open={form.open} onOpenChange={(o) => setForm({ open: o })} goal={form.goal} />
    </>
  );
}

export default function GoalsPage() {
  return <React.Suspense><Inner /></React.Suspense>;
}
