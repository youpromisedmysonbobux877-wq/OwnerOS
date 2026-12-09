"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { PageHeader } from "@/components/app/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Directory } from "@/components/team/directory";
import { TimePanel, TimesheetsPanel, WorkforceAnalytics, AuditPanel, PoliciesPanel } from "@/components/team/ops";
import { ByEmployeeView } from "@/components/tasks/views";
import { TaskDetail } from "@/components/tasks/task-detail";
import { useQuickActions } from "@/components/forms/quick-actions";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";

function Delegation() {
  const tasks = useTable("tasks").data;
  const qa = useQuickActions();
  const [open, setOpen] = React.useState<string | null>(null);
  const review = tasks.filter((t) => t.status === "under_review");
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[13px] text-muted-foreground">Assign work to one person or several, review submissions, and send feedback or revision requests.</p>
        {review.length > 0 && <Badge variant="brand">{review.length} waiting for your review</Badge>}
        <Button size="sm" className="ml-auto" onClick={() => qa.open("task")}><Plus className="size-3.5" /> Assign task</Button>
      </div>
      {review.length > 0 && (
        <div className="surface rounded-xl border">
          <div className="border-b px-4 py-2.5 text-[13px] font-semibold">Ready for review</div>
          {review.map((t) => <button key={t.id} onClick={() => setOpen(t.id)} className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[13px] hover:bg-accent/50"><span className="truncate">{t.title}</span><span className="text-xs text-muted-foreground">Open to approve or request revisions</span></button>)}
        </div>
      )}
      <ByEmployeeView tasks={tasks} onOpen={setOpen} />
      <TaskDetail taskId={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const { role } = useSession();
  const sheets = useTable("timesheets").data;
  const entries = useTable("time_entries").data;
  const tab = params.get("tab") ?? "directory";
  const pending = sheets.filter((s) => s.status === "submitted").length;
  const flagged = entries.filter((e) => e.flagged).length;
  const tabs: [string, string, number?][] = [
    ["directory", "Directory"], ["delegation", "Delegation"], ["time", "Time clock", flagged], ["timesheets", "Timesheets", pending], ["analytics", "Workforce analytics"],
    ...(role === "owner" ? ([["audit", "Audit trail"]] as [string, string][]) : []), ["policies", "Policies"],
  ];
  return (
    <>
      <PageHeader title="Team" description="Your people, their work, and their time, with approvals and a full audit trail." />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/team?tab=${t}`, { scroll: false })}>
        <div className="-mx-1 mb-4 overflow-x-auto px-1 scrollbar-thin">
          <TabsList>{tabs.map(([k, l, n]) => <TabsTrigger key={k} value={k}>{l}{n ? <span className="ml-1.5 rounded-full bg-brand px-1.5 text-[10.5px] font-semibold text-white">{n}</span> : null}</TabsTrigger>)}</TabsList>
        </div>
        <TabsContent value="directory"><Directory /></TabsContent>
        <TabsContent value="delegation"><Delegation /></TabsContent>
        <TabsContent value="time"><TimePanel /></TabsContent>
        <TabsContent value="timesheets"><TimesheetsPanel /></TabsContent>
        <TabsContent value="analytics"><WorkforceAnalytics /></TabsContent>
        {role === "owner" && <TabsContent value="audit"><AuditPanel /></TabsContent>}
        <TabsContent value="policies"><PoliciesPanel /></TabsContent>
      </Tabs>
    </>
  );
}

export default function TeamPage() {
  return <React.Suspense><Inner /></React.Suspense>;
}
