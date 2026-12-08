"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { Mail, Phone, Pencil, Plus, Search, ListChecks, UserRoundPlus, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { EmptyState, LoadingBlock } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { EmployeeForm } from "@/components/forms/employee-form";
import { useQuickActions } from "@/components/forms/quick-actions";
import { TaskRow } from "@/components/tasks/views";
import { TaskDetail } from "@/components/tasks/task-detail";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { activeEntry, periodHours } from "@/lib/time";
import { taskDisplayStatus } from "@/lib/insights";
import { formatHours, formatMoney } from "@/lib/utils";
import type { Employee } from "@/lib/types";

const STATUS_BADGE: Record<Employee["status"], { label: string; variant: "success" | "warning" | "outline" }> = {
  active: { label: "Active", variant: "success" }, on_leave: { label: "On leave", variant: "warning" }, inactive: { label: "Inactive", variant: "outline" },
};

export function useWorkingNow() {
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  return (id: string) => {
    const a = activeEntry(entries, id);
    if (!a) return "out" as const;
    return breaks.some((b) => b.time_entry_id === a.id && !b.end_at) ? ("break" as const) : ("in" as const);
  };
}

export function PresenceDot({ state }: { state: "in" | "break" | "out" }) {
  return <span title={state === "in" ? "Clocked in" : state === "break" ? "On break" : "Not clocked in"} className={`inline-block size-2 rounded-full ring-2 ring-card ${state === "in" ? "bg-[#0aac23]" : state === "break" ? "bg-[#fbb315]" : "bg-muted-foreground/30"}`} />;
}

function EmployeeSheet({ employee, onClose, onEdit }: { employee: Employee | null; onClose: () => void; onEdit: (e: Employee) => void }) {
  const { role, business } = useSession();
  const settings = useSettings();
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const employees = useTable("employees").data;
  const presence = useWorkingNow();
  const qa = useQuickActions();
  const [taskId, setTaskId] = React.useState<string | null>(null);
  if (!employee) return null;
  const mine = tasks.filter((t) => assignments.some((a) => a.task_id === t.id && a.employee_id === employee.id));
  const open = mine.filter((t) => t.status !== "completed");
  const overdue = open.filter((t) => taskDisplayStatus(t) === "overdue");
  const hours = periodHours(entries.filter((e) => e.employee_id === employee.id), breaks, settings);
  const manager = employees.find((e) => e.id === employee.manager_id);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-lg">
        <SheetHeader className="border-b px-6 py-5">
          <div className="flex items-center gap-3">
            <Avatar name={employee.full_name} src={employee.avatar_url} size={44} />
            <div className="min-w-0">
              <SheetTitle className="flex items-center gap-2 text-lg">{employee.full_name} <PresenceDot state={presence(employee.id)} /></SheetTitle>
              <SheetDescription>{[employee.title, employee.department].filter(Boolean).join(" · ")}</SheetDescription>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            <Badge variant={STATUS_BADGE[employee.status].variant}>{STATUS_BADGE[employee.status].label}</Badge>
            <Badge variant="outline" className="capitalize"><ShieldCheck className="size-3" />{employee.role}</Badge>
            {!employee.user_id && <Badge variant="outline">No login yet</Badge>}
          </div>
        </SheetHeader>
        <div className="grid gap-6 px-6 py-5 text-[13px]">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => qa.open("task", { task: { assignees: [employee.id] } })}><Plus className="size-3.5" /> Assign task</Button>
            {employee.email && <Button size="sm" variant="outline" asChild><a href={`mailto:${employee.email}`}><Mail className="size-3.5" /> Email</a></Button>}
            {employee.phone && <Button size="sm" variant="outline" asChild><a href={`tel:${employee.phone}`}><Phone className="size-3.5" /> Call</a></Button>}
            <Button size="sm" variant="ghost" onClick={() => onEdit(employee)}><Pencil className="size-3.5" /> Edit</Button>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {[["Today", hours.today], ["This week", hours.week], ["This month", hours.month]].map(([l, h]) => <div key={l as string} className="rounded-lg border px-3 py-2"><div className="text-xs text-muted-foreground">{l}</div><div className="tabular font-semibold">{formatHours(h as number)}</div></div>)}
          </div>
          <dl className="grid grid-cols-[120px_1fr] gap-y-2">
            <dt className="text-muted-foreground">Email</dt><dd className="truncate">{employee.email ?? "—"}</dd>
            <dt className="text-muted-foreground">Phone</dt><dd>{employee.phone ?? "—"}</dd>
            <dt className="text-muted-foreground">Start date</dt><dd>{employee.start_date ? format(parseISO(employee.start_date), "MMM d, yyyy") : "—"}</dd>
            <dt className="text-muted-foreground">Reports to</dt><dd>{manager?.full_name ?? "—"}</dd>
            <dt className="text-muted-foreground">Weekly target</dt><dd>{employee.weekly_hours_target ? `${employee.weekly_hours_target}h` : "—"}</dd>
            {role === "owner" && <><dt className="text-muted-foreground">Hourly rate</dt><dd>{employee.hourly_rate ? formatMoney(employee.hourly_rate, business?.currency) : "—"}</dd></>}
          </dl>
          <div>
            <div className="mb-2 flex items-center justify-between"><span className="font-medium">Open tasks ({open.length})</span>{overdue.length > 0 && <Badge variant="danger">{overdue.length} overdue</Badge>}</div>
            <div className="rounded-xl border">{open.length ? open.map((t) => <TaskRow key={t.id} t={t} onOpen={() => setTaskId(t.id)} people={[]} />) : <p className="px-4 py-3 text-muted-foreground">Nothing open.</p>}</div>
          </div>
        </div>
        <TaskDetail taskId={taskId} onClose={() => setTaskId(null)} />
      </SheetContent>
    </Sheet>
  );
}

export function Directory() {
  const { data: employees, loading } = useTable("employees");
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const presence = useWorkingNow();
  const qa = useQuickActions();
  const [q, setQ] = React.useState("");
  const [dept, setDept] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<string | null>("active");
  const [open, setOpen] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<Employee | null>(null);
  const depts = Array.from(new Set(employees.map((e) => e.department).filter(Boolean))) as string[];
  const rows = employees
    .filter((e) => !dept || e.department === dept)
    .filter((e) => !status || e.status === status)
    .filter((e) => !q || `${e.full_name} ${e.title ?? ""} ${e.email ?? ""}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1 sm:max-w-64"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search team" className="h-8 pl-8" /></div>
        <SimpleSelect className="h-8 w-40" value={dept} allowNone="All departments" onChange={setDept} options={depts.map((d) => ({ value: d, label: d }))} />
        <SimpleSelect className="h-8 w-36" value={status} allowNone="Any status" onChange={setStatus} options={Object.entries(STATUS_BADGE).map(([k, v]) => ({ value: k, label: v.label }))} />
        <Button size="sm" className="ml-auto" onClick={() => qa.open("employee")}><UserRoundPlus className="size-3.5" /> Add employee</Button>
      </div>
      {loading ? <LoadingBlock /> : rows.length === 0 ? <EmptyState title="No one matches" description="Adjust filters or add a team member." /> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map((e) => {
            const openTasks = tasks.filter((t) => t.status !== "completed" && assignments.some((a) => a.task_id === t.id && a.employee_id === e.id));
            const p = presence(e.id);
            return (
              <button key={e.id} onClick={() => setOpen(e.id)} className="flex items-start gap-3 rounded-xl border bg-card p-4 text-left transition hover:border-foreground/15">
                <div className="relative"><Avatar name={e.full_name} src={e.avatar_url} size={40} /><span className="absolute -bottom-0.5 -right-0.5"><PresenceDot state={p} /></span></div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2"><span className="truncate text-[13.5px] font-semibold">{e.full_name}</span>{e.role !== "employee" && <Badge variant="outline" className="capitalize">{e.role}</Badge>}</div>
                  <div className="truncate text-xs text-muted-foreground">{[e.title, e.department].filter(Boolean).join(" · ")}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1"><ListChecks className="size-3" />{openTasks.length} open tasks</span>
                    <span>{p === "in" ? "Working now" : p === "break" ? "On break" : "Off the clock"}</span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
      <EmployeeSheet employee={employees.find((e) => e.id === open) ?? null} onClose={() => setOpen(null)} onEdit={(e) => { setOpen(null); setEditing(e); }} />
      <EmployeeForm open={!!editing} onOpenChange={(o) => !o && setEditing(null)} employee={editing} />
    </div>
  );
}
