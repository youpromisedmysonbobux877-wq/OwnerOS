"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { PageHeader, EmptyState } from "@/components/app/primitives";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { TaskRow } from "@/components/tasks/views";
import { TaskDetail } from "@/components/tasks/task-detail";
import { useMe } from "@/components/portal/me";
import { useTable } from "@/lib/data/store";
import { projectProgress } from "@/lib/insights";

export default function MyProjectsPage() {
  const { myTasks } = useMe();
  const projects = useTable("projects").data;
  const [open, setOpen] = React.useState<string | null>(null);
  return (
    <>
      <PageHeader title="My Projects" description="Projects you're part of, with your tasks in each." />
      {projects.length === 0 ? <EmptyState title="No projects yet" description="You'll see projects here once you're added to one." /> : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {projects.map((p) => {
            const prog = projectProgress(p.id, myTasks);
            const mine = myTasks.filter((t) => t.project_id === p.id);
            return (
              <div key={p.id} className="surface rounded-xl border">
                <div className="border-b px-4 py-3">
                  <div className="flex items-center justify-between gap-2"><span className="text-[13.5px] font-semibold">{p.name}</span><Badge variant="outline" className="capitalize">{p.status.replace("_", " ")}</Badge></div>
                  {p.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{p.description}</p>}
                  <div className="mt-2.5 flex items-center gap-3 text-xs text-muted-foreground"><Progress value={prog.pct} className="h-1.5 flex-1" /><span className="tabular">{prog.done}/{prog.total} of my tasks done</span></div>
                  {p.due_date && <div className="mt-1 text-xs text-muted-foreground">Due {format(parseISO(p.due_date), "MMM d, yyyy")}</div>}
                </div>
                {mine.length ? mine.map((t) => <TaskRow key={t.id} t={t} onOpen={() => setOpen(t.id)} people={[]} />) : <p className="px-4 py-3 text-[13px] text-muted-foreground">No tasks assigned to you here.</p>}
              </div>
            );
          })}
        </div>
      )}
      <TaskDetail taskId={open} onClose={() => setOpen(null)} employeeView />
    </>
  );
}
