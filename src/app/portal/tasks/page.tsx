"use client";
import * as React from "react";
import { List, Columns3, CalendarDays, Search } from "lucide-react";
import { PageHeader, EmptyState } from "@/components/app/primitives";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ListView, KanbanView, CalendarView } from "@/components/tasks/views";
import { TaskDetail } from "@/components/tasks/task-detail";
import { useMe } from "@/components/portal/me";

export default function MyTasksPage() {
  const { myTasks } = useMe();
  const [open, setOpen] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const tasks = myTasks.filter((t) => !q || t.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHeader title="My Tasks" description="Everything assigned to you. Open a task to update its status, add notes, or submit your work for review." />
      <Tabs defaultValue="list">
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <TabsList>
            <TabsTrigger value="list"><List className="size-3.5" /> List</TabsTrigger>
            <TabsTrigger value="board"><Columns3 className="size-3.5" /> Board</TabsTrigger>
            <TabsTrigger value="calendar"><CalendarDays className="size-3.5" /> Calendar</TabsTrigger>
          </TabsList>
          <div className="relative ml-auto w-full sm:w-60"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search my tasks" className="h-8 pl-8" /></div>
        </div>
        {tasks.length === 0 ? <EmptyState title="No tasks assigned" description="When your manager assigns you work, it shows up here." /> : (
          <>
            <TabsContent value="list"><ListView tasks={tasks} onOpen={setOpen} /></TabsContent>
            <TabsContent value="board"><KanbanView tasks={tasks} onOpen={setOpen} /></TabsContent>
            <TabsContent value="calendar"><CalendarView tasks={tasks} onOpen={setOpen} /></TabsContent>
          </>
        )}
      </Tabs>
      <TaskDetail taskId={open} onClose={() => setOpen(null)} employeeView />
    </>
  );
}
