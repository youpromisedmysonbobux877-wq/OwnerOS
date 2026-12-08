"use client";
import * as React from "react";
import { addDays, addMonths, differenceInCalendarDays, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, parseISO, startOfMonth, startOfWeek, subMonths, max as maxDate, min as minDate } from "date-fns";
import { ChevronLeft, ChevronRight, Calendar as CalIcon, Check } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { assigneesOf, taskDisplayStatus, STATUS_LABEL, projectProgress } from "@/lib/insights";
import { TASK_STATUSES, type Task, type Employee, type TaskStatus, type Project } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PRIORITY_BADGE, statusVariant, setTaskStatus } from "./task-detail";
import { toast } from "sonner";

const prioRank = { urgent: 0, high: 1, medium: 2, low: 3 };

export function TaskRow({ t, onOpen, people }: { t: Task; onOpen: () => void; people: Employee[] }) {
  const store = useStore();
  const { profile } = useSession();
  const ds = taskDisplayStatus(t);
  return (
    <div className="group flex items-center gap-3 border-b px-3 py-2.5 last:border-0 hover:bg-muted/40">
      <Checkbox checked={t.status === "completed"} onCheckedChange={(c) => setTaskStatus(store, t, c ? "completed" : "in_progress", profile?.full_name ?? "", []).then(() => c && toast.success("Completed"))} aria-label="Complete task" />
      <button onClick={onOpen} className="min-w-0 flex-1 text-left">
        <div className={cn("truncate text-[13px] font-medium", t.status === "completed" && "text-muted-foreground line-through")}>{t.title}</div>
      </button>
      <Badge variant={PRIORITY_BADGE[t.priority]} className="hidden capitalize sm:inline-flex">{t.priority}</Badge>
      <Badge variant={statusVariant(ds)} className="hidden md:inline-flex">{STATUS_LABEL[ds]}</Badge>
      <span className={cn("w-16 text-right text-xs tabular text-muted-foreground", ds === "overdue" && "text-destructive")}>{t.due_date ? format(parseISO(t.due_date), "MMM d") : "—"}</span>
      <div className="flex w-16 justify-end -space-x-1.5">{people.slice(0, 3).map((p) => <Avatar key={p.id} name={p.full_name} size={22} className="ring-2 ring-card" />)}</div>
    </div>
  );
}

export function ListView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data;
  const groups: { label: string; items: Task[] }[] = [
    { label: "Overdue", items: tasks.filter((t) => taskDisplayStatus(t) === "overdue") },
    { label: "Today & tomorrow", items: tasks.filter((t) => t.status !== "completed" && t.due_date && [0, 1].includes(differenceInCalendarDays(parseISO(t.due_date), new Date()))) },
    { label: "Upcoming", items: tasks.filter((t) => t.status !== "completed" && (!t.due_date || differenceInCalendarDays(parseISO(t.due_date), new Date()) > 1)) },
    { label: "Completed", items: tasks.filter((t) => t.status === "completed") },
  ];
  return (
    <div className="space-y-5">
      {groups.filter((g) => g.items.length).map((g) => (
        <div key={g.label}>
          <div className={cn("mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground", g.label === "Overdue" && "text-destructive")}>{g.label} · {g.items.length}</div>
          <div className="overflow-hidden rounded-xl border bg-card">
            {g.items.sort((a, b) => prioRank[a.priority] - prioRank[b.priority] || (a.due_date ?? "9").localeCompare(b.due_date ?? "9")).map((t) => <TaskRow key={t.id} t={t} onOpen={() => onOpen(t.id)} people={assigneesOf(t.id, assignments, employees)} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

export function KanbanView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const store = useStore();
  const { profile } = useSession();
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data;
  const projects = useTable("projects").data;
  const [drag, setDrag] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  return (
    <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 scrollbar-thin sm:mx-0 sm:px-0">
      {TASK_STATUSES.map((s) => {
        const list = tasks.filter((t) => t.status === s);
        return (
          <div key={s} onDragOver={(e) => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)}
            onDrop={async () => { const t = tasks.find((x) => x.id === drag); setDrag(null); setOver(null); if (t && t.status !== s) { await setTaskStatus(store, t, s as TaskStatus, profile?.full_name ?? "", assigneesOf(t.id, assignments, employees).map((e) => e.id)); toast.success(`Moved to ${STATUS_LABEL[s]}`); } }}
            className={cn("flex w-72 shrink-0 flex-col rounded-xl border bg-muted/40", over === s && "border-brand bg-brand-soft/40")}>
            <div className="px-3 pt-3 pb-2 text-[12.5px] font-semibold">{STATUS_LABEL[s]} <span className="font-normal text-muted-foreground">{list.length}</span></div>
            <div className="flex min-h-32 flex-col gap-2 px-2 pb-2">
              {list.map((t) => {
                const ds = taskDisplayStatus(t);
                const people = assigneesOf(t.id, assignments, employees);
                return (
                  <div key={t.id} draggable onDragStart={() => setDrag(t.id)} onClick={() => onOpen(t.id)} className={cn("cursor-grab rounded-lg border bg-card p-3 shadow-xs transition hover:border-foreground/20", drag === t.id && "opacity-50")}>
                    <div className="text-[13px] font-medium leading-snug">{t.title}</div>
                    <div className="mt-1 truncate text-[11px] text-muted-foreground">{projects.find((p) => p.id === t.project_id)?.name ?? "No project"}</div>
                    <div className="mt-2.5 flex items-center justify-between">
                      <div className="flex items-center gap-1">
                        <Badge variant={PRIORITY_BADGE[t.priority]} className="capitalize">{t.priority}</Badge>
                        {ds === "overdue" && <Badge variant="danger">Overdue</Badge>}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {t.due_date && <span className={cn("text-[11px] text-muted-foreground", ds === "overdue" && "text-destructive")}>{format(parseISO(t.due_date), "MMM d")}</span>}
                        <div className="flex -space-x-1.5">{people.slice(0, 2).map((p) => <Avatar key={p.id} name={p.full_name} size={20} className="ring-2 ring-card" />)}</div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function CalendarView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const events = useTable("events").data;
  const [month, setMonth] = React.useState(startOfMonth(new Date()));
  const start = startOfWeek(month, { weekStartsOn: 1 });
  const end = endOfWeek(endOfMonth(month), { weekStartsOn: 1 });
  const days: Date[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center justify-between border-b px-4 py-2.5">
        <div className="text-sm font-semibold">{format(month, "MMMM yyyy")}</div>
        <div className="flex gap-1">
          <Button size="icon-sm" variant="ghost" onClick={() => setMonth(subMonths(month, 1))} aria-label="Previous month"><ChevronLeft className="size-4" /></Button>
          <Button size="sm" variant="ghost" onClick={() => setMonth(startOfMonth(new Date()))}>Today</Button>
          <Button size="icon-sm" variant="ghost" onClick={() => setMonth(addMonths(month, 1))} aria-label="Next month"><ChevronRight className="size-4" /></Button>
        </div>
      </div>
      <div className="grid grid-cols-7 border-b bg-muted/40 text-[11px] font-medium text-muted-foreground">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="px-2 py-1.5">{d}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d) => {
          const dayTasks = tasks.filter((t) => t.due_date && isSameDay(parseISO(t.due_date), d));
          const dayEvents = events.filter((e) => isSameDay(parseISO(e.start_at), d));
          const today = isSameDay(d, new Date());
          return (
            <div key={d.toISOString()} className={cn("min-h-24 border-r border-b p-1.5 text-[11px] [&:nth-child(7n)]:border-r-0 sm:min-h-28", !isSameMonth(d, month) && "bg-muted/30 text-muted-foreground")}>
              <div className={cn("mb-1 flex size-5 items-center justify-center rounded-full text-[11px]", today && "bg-brand font-semibold text-brand-foreground")}>{format(d, "d")}</div>
              <div className="space-y-0.5">
                {dayEvents.map((e) => <div key={e.id} className="truncate rounded bg-brand-soft px-1 py-0.5 text-brand" title={e.title}><CalIcon className="mr-0.5 inline size-2.5" />{format(parseISO(e.start_at), "h:mma").toLowerCase()} {e.title}</div>)}
                {dayTasks.slice(0, 3).map((t) => (
                  <button key={t.id} onClick={() => onOpen(t.id)} className={cn("block w-full truncate rounded px-1 py-0.5 text-left hover:bg-accent", taskDisplayStatus(t) === "overdue" ? "text-destructive" : t.status === "completed" ? "text-muted-foreground line-through" : "")}>
                    {t.status === "completed" && <Check className="mr-0.5 inline size-2.5" />}{t.title}
                  </button>
                ))}
                {dayTasks.length > 3 && <div className="px-1 text-muted-foreground">+{dayTasks.length - 3} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TimelineView({ projects, tasks, onEdit }: { projects: Project[]; tasks: Task[]; onEdit: (p: Project) => void }) {
  const clients = useTable("clients").data;
  const dated = projects.filter((p) => p.start_date && p.due_date);
  if (!dated.length) return <p className="text-sm text-muted-foreground">Add start and due dates to projects to see a timeline.</p>;
  const min = minDate(dated.map((p) => parseISO(p.start_date!)));
  const max = maxDate(dated.map((p) => parseISO(p.due_date!)));
  const total = Math.max(1, differenceInCalendarDays(max, min));
  const todayPct = (differenceInCalendarDays(new Date(), min) / total) * 100;
  const months: Date[] = [];
  for (let m = startOfMonth(min); m <= max; m = addMonths(m, 1)) months.push(m);
  return (
    <div className="overflow-x-auto rounded-xl border bg-card scrollbar-thin">
      <div className="min-w-[720px] p-4">
        <div className="relative mb-2 ml-56 h-5 text-[11px] text-muted-foreground">
          {months.map((m) => <span key={m.toISOString()} className="absolute" style={{ left: `${Math.max(0, (differenceInCalendarDays(m, min) / total) * 100)}%` }}>{format(m, "MMM yyyy")}</span>)}
        </div>
        <div className="relative space-y-2">
          {todayPct >= 0 && todayPct <= 100 && <div className="pointer-events-none absolute top-0 bottom-0 z-10 ml-56 w-[calc(100%-14rem)]"><div className="absolute top-0 bottom-0 w-px bg-brand" style={{ left: `${todayPct}%` }}><span className="absolute -top-4 -translate-x-1/2 text-[10px] font-medium text-brand">Today</span></div></div>}
          {dated.map((p) => {
            const left = (differenceInCalendarDays(parseISO(p.start_date!), min) / total) * 100;
            const width = Math.max(2, (differenceInCalendarDays(parseISO(p.due_date!), parseISO(p.start_date!)) / total) * 100);
            const pr = projectProgress(p.id, tasks);
            return (
              <div key={p.id} className="flex items-center gap-3">
                <button onClick={() => onEdit(p)} className="w-52 shrink-0 text-left">
                  <div className="truncate text-[13px] font-medium hover:underline">{p.name}</div>
                  <div className="truncate text-[11px] text-muted-foreground">{clients.find((c) => c.id === p.client_id)?.company ?? "Internal"} · {p.status.replace("_", " ")}</div>
                </button>
                <div className="relative h-7 flex-1 rounded bg-muted/50">
                  <div className={cn("absolute top-1 bottom-1 overflow-hidden rounded-md", p.status === "on_hold" ? "bg-muted-foreground/25" : "bg-[color-mix(in_oklab,var(--chart-1)_25%,transparent)]")} style={{ left: `${left}%`, width: `${width}%` }}>
                    <div className="h-full bg-[var(--chart-1)]" style={{ width: `${pr.pct}%` }} />
                  </div>
                </div>
                <span className="w-10 text-right text-xs tabular text-muted-foreground">{Math.round(pr.pct)}%</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ProjectsGrid({ projects, tasks, onEdit }: { projects: Project[]; tasks: Task[]; onEdit: (p: Project) => void }) {
  const clients = useTable("clients").data;
  const employees = useTable("employees").data;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {projects.map((p) => {
        const pr = projectProgress(p.id, tasks);
        return (
          <button key={p.id} onClick={() => onEdit(p)} className="rounded-xl border bg-card p-4 text-left shadow-card transition hover:border-foreground/20">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0"><div className="truncate text-sm font-semibold">{p.name}</div><div className="text-xs text-muted-foreground">{clients.find((c) => c.id === p.client_id)?.company ?? "Internal"}</div></div>
              <Badge variant={p.status === "active" ? "success" : p.status === "on_hold" ? "warning" : "outline"} className="capitalize">{p.status.replace("_", " ")}</Badge>
            </div>
            <Progress value={pr.pct} className="mt-4" />
            <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>{pr.done}/{pr.total} tasks{pr.overdue ? <span className="text-destructive"> · {pr.overdue} overdue</span> : ""}</span>
              <span>{p.due_date ? `Due ${format(parseISO(p.due_date), "MMM d")}` : ""}</span>
            </div>
            <div className="mt-3 flex -space-x-1.5">{p.member_ids.map((id) => employees.find((e) => e.id === id)).filter(Boolean).map((e) => <Avatar key={e!.id} name={e!.full_name} size={22} className="ring-2 ring-card" />)}</div>
          </button>
        );
      })}
    </div>
  );
}

export function ByEmployeeView({ tasks, onOpen }: { tasks: Task[]; onOpen: (id: string) => void }) {
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data.filter((e) => e.status !== "inactive");
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {employees.map((e) => {
        const mine = tasks.filter((t) => assignments.some((a) => a.task_id === t.id && a.employee_id === e.id));
        const open = mine.filter((t) => t.status !== "completed");
        const overdue = mine.filter((t) => taskDisplayStatus(t) === "overdue");
        const hours = open.reduce((s, t) => s + (t.estimated_hours ?? 0), 0);
        return (
          <div key={e.id} className="rounded-xl border bg-card">
            <div className="flex items-center gap-3 border-b px-4 py-3">
              <Avatar name={e.full_name} size={30} />
              <div className="min-w-0 flex-1"><div className="text-[13px] font-semibold">{e.full_name}</div><div className="text-xs text-muted-foreground">{e.title}</div></div>
              <div className="text-right text-xs text-muted-foreground"><div>{open.length} open · {hours}h est.</div>{overdue.length > 0 && <div className="text-destructive">{overdue.length} overdue</div>}</div>
            </div>
            <div>
              {open.length ? open.map((t) => <TaskRow key={t.id} t={t} onOpen={() => onOpen(t.id)} people={[]} />) : <div className="px-4 py-4 text-[13px] text-muted-foreground">No open tasks</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
