"use client";
import * as React from "react";
import { format, parseISO, subDays, startOfDay } from "date-fns";
import { CheckCircle2, LogIn, MessageSquare, Send, RotateCcw, FileCheck2 } from "lucide-react";
import { PageHeader, SectionCard, StatCard, EmptyState } from "@/components/app/primitives";
import { useMe } from "@/components/portal/me";
import { useTable } from "@/lib/data/store";
import { useSettings } from "@/lib/hooks";
import { calcEntry } from "@/lib/time";
import { formatHours } from "@/lib/utils";

export default function MyActivityPage() {
  const { employeeId, myTasks, me, profile } = useMe();
  const settings = useSettings();
  const entries = useTable("time_entries").data.filter((e) => e.employee_id === employeeId);
  const breaks = useTable("break_records").data;
  const comments = useTable("task_comments").data;
  const approvals = useTable("timesheet_approvals").data;
  const since = subDays(startOfDay(new Date()), 29);
  const myName = me?.full_name ?? profile?.full_name ?? "";
  const hours = entries.filter((e) => parseISO(e.clock_in) >= since).reduce((s, e) => s + calcEntry(e, breaks, settings).payableHours, 0);
  const done = myTasks.filter((t) => t.completed_at && parseISO(t.completed_at) >= since);
  type Item = { at: string; icon: React.ComponentType<{ className?: string }>; text: string };
  const feed: Item[] = [
    ...entries.filter((e) => parseISO(e.clock_in) >= since).map((e) => ({ at: e.clock_in, icon: LogIn, text: `Worked ${formatHours(calcEntry(e, breaks, settings).payableHours)}${e.clock_out ? "" : " so far"}` })),
    ...done.map((t) => ({ at: t.completed_at!, icon: CheckCircle2, text: `Completed “${t.title}”` })),
    ...comments.filter((c) => parseISO(c.created_at) >= since).map((c) => {
      const title = myTasks.find((t) => t.id === c.task_id)?.title ?? "a task";
      const mine = c.author_name === myName;
      return { at: c.created_at, icon: c.kind === "submission" ? Send : c.kind === "revision_request" ? RotateCcw : MessageSquare, text: mine ? `${c.kind === "submission" ? "Submitted work on" : "Commented on"} “${title}”` : `${c.author_name} ${c.kind === "revision_request" ? "requested revisions on" : c.kind === "feedback" ? "left feedback on" : "commented on"} “${title}”` };
    }),
    ...approvals.filter((a) => parseISO(a.created_at) >= since).map((a) => ({ at: a.created_at, icon: FileCheck2, text: a.action === "submitted" ? "Submitted a timesheet" : `${a.actor_name} ${a.action.replace("_", " ")} your timesheet` })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <>
      <PageHeader title="My Activity" description="Your own record of work over the last 30 days. Only you and your managers can see it." />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Hours worked" value={formatHours(hours)} hint="last 30 days" />
        <StatCard label="Tasks completed" value={done.length} hint="last 30 days" />
        <StatCard label="Open tasks" value={myTasks.filter((t) => t.status !== "completed").length} className="col-span-2 lg:col-span-1" />
      </div>
      <SectionCard title="Timeline">
        {feed.length === 0 ? <EmptyState title="No activity yet" className="py-8" /> : (
          <ol className="relative grid gap-3 border-l pl-5">
            {feed.slice(0, 80).map((f, i) => (
              <li key={i} className="relative text-[13px]">
                <span className="absolute -left-[27px] top-0.5 grid size-3.5 place-items-center rounded-full bg-card"><f.icon className="size-3.5 text-muted-foreground" /></span>
                <div>{f.text}</div>
                <div className="text-xs text-muted-foreground">{format(parseISO(f.at), "EEE, MMM d · h:mm a")}</div>
              </li>
            ))}
          </ol>
        )}
      </SectionCard>
    </>
  );
}
