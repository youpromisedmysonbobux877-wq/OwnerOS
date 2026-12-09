"use client";
import * as React from "react";
import { format } from "date-fns";
import { Paperclip, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Field } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Task, Priority, TaskStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SimpleSelect, useSubmit } from "./form-utils";

export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];
export const STATUSES: { value: TaskStatus; label: string }[] = [
  { value: "not_started", label: "Not started" },
  { value: "assigned", label: "Assigned" },
  { value: "in_progress", label: "In progress" },
  { value: "under_review", label: "Under review" },
  { value: "completed", label: "Completed" },
];

export interface TaskDefaults {
  title?: string;
  client_id?: string | null;
  project_id?: string | null;
  description?: string;
  assignees?: string[];
  due_date?: string;
}

export function TaskForm({ open, onOpenChange, task, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; task?: Task | null; defaults?: TaskDefaults }) {
  const store = useStore();
  const { profile, business } = useSession();
  const employees = useTable("employees").data.filter((e) => e.status !== "inactive");
  const projects = useTable("projects").data;
  const clients = useTable("clients").data;
  const assignments = useTable("task_assignments").data;
  const [v, setV] = React.useState<Partial<Task>>({});
  const [assignees, setAssignees] = React.useState<string[]>([]);
  const [files, setFiles] = React.useState<File[]>([]);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setError("");
    setFiles([]);
    if (task) {
      setV(task);
      setAssignees(assignments.filter((a) => a.task_id === task.id).map((a) => a.employee_id));
    } else {
      setV({ priority: "medium", status: "not_started", start_date: format(new Date(), "yyyy-MM-dd"), title: defaults?.title ?? "", client_id: defaults?.client_id ?? null, project_id: defaults?.project_id ?? null, description: defaults?.description ?? null, due_date: defaults?.due_date ?? null });
      setAssignees(defaults?.assignees ?? []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task]);

  const set = (k: keyof Task, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const toggle = (id: string) => setAssignees((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));

  const { pending, run } = useSubmit(async () => {
    const uploaded = await Promise.all(files.map((f) => store.adapter.uploadFile(business!.id, f, "tasks")));
    let status = v.status ?? "not_started";
    if (!task && assignees.length && status === "not_started") status = "assigned";
    const payload = {
      title: v.title!.trim(),
      description: v.description || null,
      project_id: v.project_id ?? null,
      client_id: v.client_id ?? null,
      priority: v.priority ?? "medium",
      status,
      start_date: v.start_date || null,
      due_date: v.due_date || null,
      estimated_hours: v.estimated_hours ? Number(v.estimated_hours) : null,
      notes: v.notes || null,
      recurring: v.recurring ?? null,
      attachments: [...(v.attachments ?? []), ...uploaded],
      completed_at: status === "completed" ? v.completed_at ?? new Date().toISOString() : null,
    };
    let saved: Task;
    if (task) saved = await store.update("tasks", task.id, payload);
    else saved = await store.insert("tasks", { ...payload, position: 0, created_by: profile?.full_name ?? null });
    const before = assignments.filter((a) => a.task_id === saved.id);
    const removed = before.filter((a) => !assignees.includes(a.employee_id));
    const added = assignees.filter((id) => !before.some((a) => a.employee_id === id));
    await Promise.all(removed.map((a) => store.remove("task_assignments", a.id)));
    if (added.length) {
      await store.insertMany("task_assignments", added.map((employee_id) => ({ task_id: saved.id, employee_id })));
      await store.insertMany(
        "notifications",
        added.map((employee_id) => ({
          user_id: null,
          employee_id,
          kind: task ? "task_reassigned" : "task_assigned",
          title: `${task ? "Task reassigned to you" : "New task"}: ${saved.title}`,
          body: `Assigned by ${profile?.full_name ?? "your manager"}${saved.due_date ? ` · due ${saved.due_date}` : ""}`,
          link: "/portal/tasks",
          read: false,
        })),
      );
    }
    if (task && removed.length && added.length) {
      await store.insert("notifications", { user_id: null, employee_id: null, kind: "task_reassigned", title: `Task reassigned: ${saved.title}`, body: null, link: "/tasks", read: false });
    }
  }, task ? "Task updated" : assignees.length ? "Task assigned — the team has been notified" : "Task created");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.title?.trim()) return setError("Give the task a name.");
    if (v.due_date && v.start_date && v.due_date < v.start_date) return setError("Due date can't be before the start date.");
    if (await run(undefined)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{task ? "Edit task" : "Create & assign a task"}</DialogTitle>
          <DialogDescription>Assigned employees see this immediately in their portal.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Task name">
            <Input value={v.title ?? ""} onChange={(e) => set("title", e.target.value)} autoFocus />
          </Field>
          <Field label="Instructions">
            <Textarea value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} placeholder="What does done look like?" />
          </Field>
          <Field label="Assign to" hint="Select one or more people">
            <div className="flex flex-wrap gap-1.5">
              {employees.map((e) => (
                <button
                  type="button"
                  key={e.id}
                  onClick={() => toggle(e.id)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full border py-0.5 pr-2.5 pl-0.5 text-xs transition",
                    assignees.includes(e.id) ? "border-brand bg-brand-soft text-brand" : "hover:bg-muted",
                  )}
                >
                  <Avatar name={e.full_name} size={20} />
                  {e.full_name.split(" ")[0]}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Project">
              <SimpleSelect value={v.project_id} allowNone="No project" onChange={(c) => set("project_id", c)} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
            </Field>
            <Field label="Priority">
              <SimpleSelect value={v.priority} onChange={(c) => set("priority", c)} options={PRIORITIES} />
            </Field>
            <Field label="Status">
              <SimpleSelect value={v.status} onChange={(c) => set("status", c)} options={STATUSES} />
            </Field>
            <Field label="Start date">
              <Input type="date" value={v.start_date ?? ""} onChange={(e) => set("start_date", e.target.value)} />
            </Field>
            <Field label="Due date">
              <Input type="date" value={v.due_date ?? ""} onChange={(e) => set("due_date", e.target.value)} />
            </Field>
            <Field label="Estimated hours">
              <Input type="number" min={0} step="0.5" value={v.estimated_hours ?? ""} onChange={(e) => set("estimated_hours", e.target.value)} />
            </Field>
            <Field label="Client">
              <SimpleSelect value={v.client_id} allowNone="None" onChange={(c) => set("client_id", c)} options={clients.map((c) => ({ value: c.id, label: c.company ?? c.name }))} />
            </Field>
            <Field label="Repeats">
              <SimpleSelect value={v.recurring} allowNone="Doesn't repeat" onChange={(c) => set("recurring", c)} options={[{ value: "daily", label: "Daily" }, { value: "weekly", label: "Weekly" }, { value: "monthly", label: "Monthly" }]} />
            </Field>
          </div>
          <Field label="Internal notes" hint="Visible to owners and managers only">
            <Input value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          <Field label="Supporting files">
            <div className="flex flex-wrap items-center gap-2">
              {[...(v.attachments ?? []).map((a) => a.split("/").pop() ?? "file"), ...files.map((f) => f.name)].map((n, i) => (
                <span key={i} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs">
                  <Paperclip className="size-3" /> {n.length > 28 ? n.slice(0, 28) + "…" : n}
                  {i >= (v.attachments ?? []).length && (
                    <button type="button" onClick={() => setFiles((f) => f.filter((_, j) => j !== i - (v.attachments ?? []).length))}>
                      <X className="size-3" />
                    </button>
                  )}
                </span>
              ))}
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed px-2 py-1 text-xs text-muted-foreground hover:bg-muted">
                <Paperclip className="size-3" /> Attach
                <input type="file" multiple className="hidden" onChange={(e) => setFiles((f) => [...f, ...Array.from(e.target.files ?? [])])} />
              </label>
            </div>
          </Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{task ? "Save task" : assignees.length ? "Assign task" : "Create task"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
