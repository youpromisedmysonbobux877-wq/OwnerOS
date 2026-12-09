"use client";
import * as React from "react";
import { format, parseISO, formatDistanceToNow } from "date-fns";
import { Pencil, Paperclip, CheckCircle2, RotateCcw, MessageSquare, Trash2, Send } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { SimpleSelect } from "@/components/forms/form-utils";
import { TaskForm, STATUSES } from "@/components/forms/task-form";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { assigneesOf, taskDisplayStatus, STATUS_LABEL } from "@/lib/insights";
import type { Task, TaskStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

export const PRIORITY_BADGE: Record<string, "danger" | "warning" | "outline" | "default"> = { urgent: "danger", high: "warning", medium: "outline", low: "default" };
export const statusVariant = (s: string) => (s === "overdue" ? "danger" : s === "completed" ? "success" : s === "under_review" ? "brand" : s === "in_progress" ? "warning" : "outline") as "danger" | "success" | "brand" | "warning" | "outline";

export async function setTaskStatus(store: ReturnType<typeof useStore>, task: Task, status: TaskStatus, actor: string, notifyEmployeeIds: string[] = []) {
  await store.update("tasks", task.id, { status, completed_at: status === "completed" ? new Date().toISOString() : null });
  if (status === "completed") {
    await store.insert("notifications", { user_id: null, employee_id: null, kind: "task_completed", title: `${task.title} completed`, body: `Marked complete by ${actor}`, link: "/tasks", read: false });
  }
  if (notifyEmployeeIds.length) {
    await store.insertMany("notifications", notifyEmployeeIds.map((employee_id) => ({ user_id: null, employee_id, kind: "task_updated", title: `${task.title}: ${STATUS_LABEL[status]}`, body: `Updated by ${actor}`, link: "/portal/tasks", read: false })));
  }
}

export function TaskDetail({ taskId, onClose, employeeView }: { taskId: string | null; onClose: () => void; employeeView?: boolean }) {
  const store = useStore();
  const { profile, role } = useSession();
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data;
  const projects = useTable("projects").data;
  const comments = useTable("task_comments").data;
  const [editing, setEditing] = React.useState(false);
  const [body, setBody] = React.useState("");
  const t = tasks.find((x) => x.id === taskId);
  if (!t) return <Sheet open={false} onOpenChange={onClose}><SheetContent /></Sheet>;
  const people = assigneesOf(t.id, assignments, employees);
  const ds = taskDisplayStatus(t);
  const thread = comments.filter((c) => c.task_id === t.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const project = projects.find((p) => p.id === t.project_id);
  const manager = role !== "employee" && !employeeView;
  const actor = profile?.full_name ?? "Someone";

  const comment = async (kind: "comment" | "feedback" | "revision_request" | "submission") => {
    if (!body.trim() && kind !== "submission") return;
    await store.insert("task_comments", { task_id: t.id, author_name: actor, kind, body: body.trim() || "Submitted for review." });
    if (kind === "revision_request") await setTaskStatus(store, t, "in_progress", actor, people.map((p) => p.id));
    if (kind === "submission") {
      await store.update("tasks", t.id, { status: "under_review" });
      await store.insert("notifications", { user_id: null, employee_id: null, kind: "task_submitted", title: `${actor} submitted “${t.title}” for review`, body: body.trim() || null, link: `/tasks?task=${t.id}`, read: false });
    }
    if (kind === "feedback" || kind === "comment") {
      if (manager) await store.insertMany("notifications", people.map((p) => ({ user_id: null, employee_id: p.id, kind: "feedback", title: `${actor} commented on ${t.title}`, body: body.trim().slice(0, 140), link: "/portal/activity", read: false })));
    }
    setBody("");
    toast.success(kind === "revision_request" ? "Revision requested" : kind === "submission" ? "Submitted for review" : "Posted");
  };

  return (
    <Sheet open={!!taskId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-xl">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={statusVariant(ds)}>{STATUS_LABEL[ds]}</Badge>
            <Badge variant={PRIORITY_BADGE[t.priority]} className="capitalize">{t.priority}</Badge>
            {t.recurring && <Badge variant="outline">Repeats {t.recurring}</Badge>}
          </div>
          <SheetTitle className="mt-1 text-lg">{t.title}</SheetTitle>
          <SheetDescription>{project ? project.name : "No project"}{t.due_date ? ` · due ${format(parseISO(t.due_date), "EEE, MMM d")}` : ""}{t.estimated_hours ? ` · est. ${t.estimated_hours}h` : ""}</SheetDescription>
        </SheetHeader>
        <div className="space-y-5 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <SimpleSelect className="h-8 w-44" value={t.status} onChange={async (s) => { if (s) { await setTaskStatus(store, t, s as TaskStatus, actor, manager ? people.map((p) => p.id) : []); toast.success("Status updated"); } }} options={employeeView ? STATUSES.filter((s) => s.value !== "completed" || !manager) : STATUSES} />
            {manager && t.status === "under_review" && (
              <>
                <Button size="sm" onClick={() => setTaskStatus(store, t, "completed", actor, people.map((p) => p.id)).then(() => toast.success("Approved and completed"))}><CheckCircle2 className="size-3.5" /> Approve</Button>
                <Button size="sm" variant="outline" onClick={() => comment("revision_request")} disabled={!body.trim()}><RotateCcw className="size-3.5" /> Request revisions</Button>
              </>
            )}
            {manager && <Button size="sm" variant="ghost" onClick={() => setEditing(true)}><Pencil className="size-3.5" /> Edit / reassign</Button>}
          </div>
          {t.description && <div className="whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-[13px] leading-relaxed">{t.description}</div>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Assigned to</div>
              {people.length ? people.map((p) => <div key={p.id} className="flex items-center gap-2 py-0.5 text-[13px]"><Avatar name={p.full_name} size={22} />{p.full_name}</div>) : <span className="text-[13px] text-muted-foreground">Unassigned</span>}
            </div>
            <div className="space-y-1 text-[13px]">
              <div className="text-xs font-semibold text-muted-foreground">Dates</div>
              <div>Start: {t.start_date ? format(parseISO(t.start_date), "MMM d, yyyy") : "—"}</div>
              <div className={cn(ds === "overdue" && "text-destructive")}>Due: {t.due_date ? format(parseISO(t.due_date), "MMM d, yyyy") : "—"}</div>
              {t.completed_at && <div>Completed: {format(parseISO(t.completed_at), "MMM d, yyyy")}</div>}
            </div>
          </div>
          {t.attachments.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Files</div>
              <div className="flex flex-wrap gap-1.5">
                {t.attachments.map((a) => (
                  <button key={a} onClick={async () => { const u = await store.adapter.fileUrl(a); if (u) window.open(u, "_blank", "noopener"); else toast("File preview isn't available in demo mode after a reload."); }} className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs hover:bg-accent">
                    <Paperclip className="size-3" /> {a.startsWith("blob:") ? "Attachment" : a.split("/").pop()?.replace(/^[0-9a-f-]{36}-/, "")}
                  </button>
                ))}
              </div>
            </div>
          )}
          {manager && t.notes && <div className="rounded-lg border border-dashed p-3 text-[13px]"><span className="text-xs font-semibold text-muted-foreground">Internal notes · </span>{t.notes}</div>}

          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><MessageSquare className="size-3.5" /> Activity, submissions & feedback</div>
            <div className="space-y-3">
              {thread.map((c) => (
                <div key={c.id} className="flex gap-2.5">
                  <Avatar name={c.author_name} size={24} />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs"><span className="font-medium">{c.author_name}</span> <span className="text-muted-foreground">· {formatDistanceToNow(parseISO(c.created_at), { addSuffix: true })}</span>
                      {c.kind !== "comment" && <Badge className="ml-1.5" variant={c.kind === "revision_request" ? "warning" : c.kind === "submission" ? "brand" : "success"}>{c.kind === "revision_request" ? "Revision requested" : c.kind === "submission" ? "Submitted work" : "Feedback"}</Badge>}
                    </div>
                    <div className="mt-0.5 whitespace-pre-wrap text-[13px]">{c.body}</div>
                  </div>
                </div>
              ))}
              {!thread.length && <p className="text-[13px] text-muted-foreground">No activity yet.</p>}
            </div>
            <div className="mt-3 rounded-lg border p-2">
              <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={manager ? "Leave feedback or instructions…" : "Add an update or describe your submitted work…"} className="min-h-16 border-0 shadow-none focus-visible:ring-0" />
              <div className="flex justify-end gap-2">
                {manager ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => comment("comment")} disabled={!body.trim()}>Comment</Button>
                    <Button size="sm" onClick={() => comment("feedback")} disabled={!body.trim()}><Send className="size-3.5" /> Send feedback</Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => comment("comment")} disabled={!body.trim()}>Post update</Button>
                    {t.status !== "completed" && t.status !== "under_review" && <Button size="sm" onClick={() => comment("submission")}><Send className="size-3.5" /> Submit for review</Button>}
                  </>
                )}
              </div>
            </div>
          </div>
          {manager && (
            <div className="border-t pt-4">
              <ConfirmDialog trigger={<Button size="xs" variant="ghost" className="text-destructive"><Trash2 className="size-3" /> Delete task</Button>} title="Delete this task?" description="Assignments and comments are removed too." destructive confirmLabel="Delete" onConfirm={async () => { await store.remove("tasks", t.id); onClose(); toast.success("Task deleted"); }} />
            </div>
          )}
        </div>
        {manager && <TaskForm open={editing} onOpenChange={setEditing} task={t} />}
      </SheetContent>
    </Sheet>
  );
}
