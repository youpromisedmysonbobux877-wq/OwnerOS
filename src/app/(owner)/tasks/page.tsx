"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { differenceInCalendarDays, parseISO, subDays } from "date-fns";
import { Plus, Search, List, Columns3, CalendarDays, GanttChart, Users, FolderKanban, Sparkles, Lightbulb } from "lucide-react";
import { PageHeader, LoadingBlock, ErrorState, EmptyState, SectionCard, DemoTag } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useQuickActions } from "@/components/forms/quick-actions";
import { TaskDetail } from "@/components/tasks/task-detail";
import { ProjectForm } from "@/components/tasks/project-form";
import { ListView, KanbanView, CalendarView, TimelineView, ProjectsGrid, ByEmployeeView } from "@/components/tasks/views";
import { useTable } from "@/lib/data/store";
import { taskDisplayStatus, assigneesOf, projectBehind } from "@/lib/insights";
import type { Project } from "@/lib/types";

function ProductivityAssistant() {
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data;
  const projects = useTable("projects").data;
  const open = tasks.filter((t) => t.status !== "completed");
  const overdue = open.filter((t) => taskDisplayStatus(t) === "overdue");
  const priorities = [...open].sort((a, b) => ({ urgent: 0, high: 1, medium: 2, low: 3 }[a.priority] - { urgent: 0, high: 1, medium: 2, low: 3 }[b.priority]) || (a.due_date ?? "9").localeCompare(b.due_date ?? "9")).slice(0, 3);
  const load = employees.map((e) => ({ e, h: open.filter((t) => assignments.some((a) => a.task_id === t.id && a.employee_id === e.id)).reduce((s, t) => s + (t.estimated_hours ?? 2), 0) })).sort((a, b) => b.h - a.h);
  const review = tasks.filter((t) => t.status === "under_review");
  const weekDone = tasks.filter((t) => t.completed_at && differenceInCalendarDays(new Date(), parseISO(t.completed_at)) <= 7);
  const behind = projects.filter((p) => p.status === "active" && projectBehind(p, tasks));
  const unassigned = open.filter((t) => !assigneesOf(t.id, assignments, employees).length);
  const lightest = load.filter((x) => x.e.role !== "owner").at(-1);
  return (
    <SectionCard title={<span className="inline-flex items-center gap-1.5"><Lightbulb className="size-4 text-brand" /> Productivity assistant</span>} description="Computed from your tasks. Ask OwnerOS AI for project plans or to break down a big objective." tag={<DemoTag />}
      action={<Button size="xs" variant="outline" asChild><Link href="/ai?q=Break%20my%20biggest%20project%20into%20smaller%20tasks%20and%20suggest%20who%20should%20own%20each"><Sparkles className="size-3" /> Plan with AI</Link></Button>}>
      <div className="grid grid-cols-1 gap-5 text-[13px] md:grid-cols-2 xl:grid-cols-4">
        <div><div className="mb-1.5 text-xs font-semibold text-muted-foreground">Today&apos;s priorities</div>{priorities.map((t, i) => <div key={t.id} className="truncate py-0.5">{i + 1}. {t.title}</div>)}</div>
        <div><div className="mb-1.5 text-xs font-semibold text-muted-foreground">Overdue</div>{overdue.length ? overdue.slice(0, 4).map((t) => <div key={t.id} className="truncate py-0.5 text-destructive">{t.title}</div>) : <div className="text-muted-foreground">None</div>}</div>
        <div><div className="mb-1.5 text-xs font-semibold text-muted-foreground">Bottlenecks</div>
          {review.length > 0 && <div className="py-0.5">{review.length} task{review.length > 1 ? "s" : ""} waiting on review</div>}
          {behind.map((p) => <div key={p.id} className="truncate py-0.5">{p.name} is behind</div>)}
          {load[0] && <div className="py-0.5">{load[0].e.full_name.split(" ")[0]} carries the most work (~{load[0].h}h)</div>}
          {unassigned.length > 0 && <div className="py-0.5">{unassigned.length} open task{unassigned.length > 1 ? "s" : ""} unassigned</div>}
        </div>
        <div><div className="mb-1.5 text-xs font-semibold text-muted-foreground">This week</div>
          <div className="py-0.5">{weekDone.length} tasks completed</div>
          <div className="py-0.5">{open.length} open · {overdue.length} overdue</div>
          {lightest && unassigned.length > 0 && <div className="py-0.5 text-muted-foreground">Suggestion: {lightest.e.full_name.split(" ")[0]} has the lightest load for unassigned work.</div>}
        </div>
      </div>
    </SectionCard>
  );
}

function TasksInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { open } = useQuickActions();
  const { data: tasks, loading, error, reload } = useTable("tasks");
  const projects = useTable("projects").data;
  const employees = useTable("employees").data;
  const assignments = useTable("task_assignments").data;
  const [q, setQ] = React.useState("");
  const [project, setProject] = React.useState<string | null>(null);
  const [person, setPerson] = React.useState<string | null>(null);
  const [priority, setPriority] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<string | null>(params.get("filter"));
  const [editingProject, setEditingProject] = React.useState<Project | null>(null);
  const [newProject, setNewProject] = React.useState(false);
  const view = params.get("view") ?? "list";
  const taskId = params.get("task");
  const setParam = (k: string, v: string | null) => { const p = new URLSearchParams(params.toString()); if (v) p.set(k, v); else p.delete(k); router.replace(`/tasks?${p.toString()}`, { scroll: false }); };

  const filtered = tasks
    .filter((t) => !q || t.title.toLowerCase().includes(q.toLowerCase()))
    .filter((t) => !project || t.project_id === project)
    .filter((t) => !priority || t.priority === priority)
    .filter((t) => !person || assignments.some((a) => a.task_id === t.id && a.employee_id === person))
    .filter((t) => filter !== "overdue" || taskDisplayStatus(t) === "overdue")
    .filter((t) => view === "list" || view === "calendar" || !t.completed_at || differenceInCalendarDays(new Date(), parseISO(t.completed_at)) < 30 || t.completed_at > subDays(new Date(), 30).toISOString());

  return (
    <div>
      <PageHeader title="Tasks & Projects" description="Plan, delegate, and track every piece of work — list, board, calendar, timeline, or by person."
        actions={<><Button variant="outline" onClick={() => setNewProject(true)}><FolderKanban className="size-4" /> New project</Button><Button onClick={() => open("task")}><Plus className="size-4" /> New task</Button></>} />
      <div className="mb-5"><ProductivityAssistant /></div>
      <Tabs value={view} onValueChange={(v) => setParam("view", v === "list" ? null : v)}>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <TabsList>
            <TabsTrigger value="list"><List /> To-do</TabsTrigger>
            <TabsTrigger value="board"><Columns3 /> Board</TabsTrigger>
            <TabsTrigger value="calendar"><CalendarDays /> Calendar</TabsTrigger>
            <TabsTrigger value="timeline"><GanttChart /> Timeline</TabsTrigger>
            <TabsTrigger value="projects"><FolderKanban /> Projects</TabsTrigger>
            <TabsTrigger value="people"><Users /> By employee</TabsTrigger>
          </TabsList>
          <div className="flex flex-wrap gap-2">
            <div className="relative w-48"><Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks" className="h-8 pl-8" /></div>
            <SimpleSelect className="h-8 w-40" value={project} allowNone="All projects" onChange={setProject} options={projects.map((p) => ({ value: p.id, label: p.name }))} />
            <SimpleSelect className="h-8 w-36" value={person} allowNone="Everyone" onChange={setPerson} options={employees.map((e) => ({ value: e.id, label: e.full_name }))} />
            <SimpleSelect className="h-8 w-32" value={priority} allowNone="Any priority" onChange={setPriority} options={["urgent", "high", "medium", "low"].map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) }))} />
            <SimpleSelect className="h-8 w-32" value={filter} allowNone="All tasks" onChange={setFilter} options={[{ value: "overdue", label: "Overdue only" }]} />
          </div>
        </div>
        {error ? <div className="mt-4"><ErrorState message={error} onRetry={reload} /></div> : loading ? <LoadingBlock rows={6} className="mt-4" /> : tasks.length === 0 && view !== "projects" ? (
          <EmptyState className="mt-4" title="No tasks yet" description="Create a task and assign it to your team." action={<Button size="sm" onClick={() => open("task")}>New task</Button>} />
        ) : (
          <>
            <TabsContent value="list"><ListView tasks={filtered} onOpen={(id) => setParam("task", id)} /></TabsContent>
            <TabsContent value="board"><KanbanView tasks={filtered} onOpen={(id) => setParam("task", id)} /></TabsContent>
            <TabsContent value="calendar"><CalendarView tasks={filtered} onOpen={(id) => setParam("task", id)} /></TabsContent>
            <TabsContent value="timeline"><TimelineView projects={projects} tasks={tasks} onEdit={setEditingProject} /></TabsContent>
            <TabsContent value="projects">{projects.length ? <ProjectsGrid projects={projects} tasks={tasks} onEdit={setEditingProject} /> : <EmptyState title="No projects" action={<Button size="sm" onClick={() => setNewProject(true)}>New project</Button>} />}</TabsContent>
            <TabsContent value="people"><ByEmployeeView tasks={filtered} onOpen={(id) => setParam("task", id)} /></TabsContent>
          </>
        )}
      </Tabs>
      <TaskDetail taskId={taskId} onClose={() => setParam("task", null)} />
      <ProjectForm open={newProject || !!editingProject} onOpenChange={(o) => { if (!o) { setNewProject(false); setEditingProject(null); } }} project={editingProject} />
    </div>
  );
}

export default function TasksPage() {
  return <React.Suspense fallback={<LoadingBlock rows={6} />}><TasksInner /></React.Suspense>;
}
