"use client";
import * as React from "react";
import Link from "next/link";
import { format, formatDistanceToNow, parseISO, startOfDay, subDays } from "date-fns";
import { Activity, Clock, CheckCircle2, AlertTriangle, Eye, FileClock, Info, LogIn, LogOut, MessageSquare, Send, RotateCcw } from "lucide-react";
import { PageHeader, SectionCard, StatCard, EmptyState } from "@/components/app/primitives";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { PresenceDot, useWorkingNow } from "@/components/team/directory";
import { useTable } from "@/lib/data/store";
import { useSettings } from "@/lib/hooks";
import { hoursInRange, forgotToClockOut } from "@/lib/time";
import { taskDisplayStatus } from "@/lib/insights";
import { formatHours } from "@/lib/utils";

type Load = { label: string; tone: "outline" | "success" | "warning" | "danger" };
function loadLevel(pct: number): Load {
  if (pct < 40) return { label: "Light", tone: "outline" };
  if (pct <= 100) return { label: "Balanced", tone: "success" };
  if (pct <= 130) return { label: "Heavy", tone: "warning" };
  return { label: "Overloaded", tone: "danger" };
}

export default function PulsePage() {
  const settings = useSettings();
  const employees = useTable("employees").data.filter((e) => e.status === "active");
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const comments = useTable("task_comments").data;
  const sheets = useTable("timesheets").data;
  const presence = useWorkingNow();
  const now = new Date();
  const today = startOfDay(now);

  const working = employees.filter((e) => presence(e.id) !== "out");
  const hoursToday = hoursInRange(entries, breaks, settings, today, now);
  const doneToday = tasks.filter((t) => t.completed_at && parseISO(t.completed_at) >= today);
  const doneWeek = tasks.filter((t) => t.completed_at && parseISO(t.completed_at) >= subDays(today, 6));
  const overdue = tasks.filter((t) => taskDisplayStatus(t) === "overdue");
  const review = tasks.filter((t) => t.status === "under_review");
  const pendingSheets = sheets.filter((s) => s.status === "submitted");
  const missed = entries.filter((e) => forgotToClockOut(e, settings, now));
  const name = (id: string) => employees.find((e) => e.id === id)?.full_name ?? "Someone";

  const workload = employees.map((e) => {
    const open = tasks.filter((t) => t.status !== "completed" && assignments.some((a) => a.task_id === t.id && a.employee_id === e.id));
    const est = open.reduce((s, t) => s + (t.estimated_hours ?? 2), 0);
    const cap = e.weekly_hours_target ?? 40;
    const pct = (est / cap) * 100;
    return { e, open: open.length, overdue: open.filter((t) => taskDisplayStatus(t) === "overdue").length, est, cap, pct, level: loadLevel(pct) };
  }).sort((a, b) => b.pct - a.pct);

  type Item = { at: string; icon: React.ComponentType<{ className?: string }>; text: React.ReactNode; who: string };
  const feed: Item[] = [
    ...entries.filter((e) => parseISO(e.clock_in) >= subDays(today, 1)).flatMap((e) => [
      { at: e.clock_in, icon: LogIn, who: name(e.employee_id), text: <>clocked in</> },
      ...(e.clock_out ? [{ at: e.clock_out, icon: LogOut, who: name(e.employee_id), text: <>clocked out</> }] : []),
    ]),
    ...tasks.filter((t) => t.completed_at && parseISO(t.completed_at) >= subDays(today, 2)).map((t) => ({ at: t.completed_at!, icon: CheckCircle2, who: name(assignments.find((a) => a.task_id === t.id)?.employee_id ?? ""), text: <>completed <span className="font-medium text-foreground">{t.title}</span></> })),
    ...comments.filter((c) => parseISO(c.created_at) >= subDays(today, 2)).map((c) => ({ at: c.created_at, icon: c.kind === "submission" ? Send : c.kind === "revision_request" ? RotateCcw : MessageSquare, who: c.author_name, text: <>{c.kind === "submission" ? "submitted work on" : c.kind === "revision_request" ? "requested revisions on" : c.kind === "feedback" ? "left feedback on" : "commented on"} <span className="font-medium text-foreground">{tasks.find((t) => t.id === c.task_id)?.title ?? "a task"}</span></> })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);

  return (
    <>
      <PageHeader title="Team Pulse" description="A real-time read on workload and progress, so you can rebalance work before anyone burns out." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Working now" icon={Clock} value={`${working.length} / ${employees.length}`} hint={`${formatHours(hoursToday)} logged today`} />
        <StatCard label="Completed today" icon={CheckCircle2} value={doneToday.length} hint={`${doneWeek.length} this week`} />
        <StatCard label="Overdue tasks" icon={AlertTriangle} value={overdue.length} hint={overdue.length ? "see Tasks" : "all on track"} />
        <StatCard label="Waiting on you" icon={Eye} value={review.length + pendingSheets.length} hint={`${review.length} reviews · ${pendingSheets.length} timesheets`} />
      </div>

      {(missed.length > 0 || pendingSheets.length > 0 || review.length > 0) && (
        <div className="mt-4 grid gap-2">
          {missed.map((e) => <Link key={e.id} href="/team?tab=time" className="flex items-center gap-2 rounded-xl border border-danger/25 bg-danger-soft px-4 py-2.5 text-[13px]"><AlertTriangle className="size-4 text-danger" /><span><span className="font-medium">{name(e.employee_id)}</span> has been clocked in since {format(parseISO(e.clock_in), "EEE h:mm a")}. They may have missed a clock-out.</span></Link>)}
          {pendingSheets.length > 0 && <Link href="/team?tab=timesheets" className="flex items-center gap-2 surface rounded-xl border px-4 py-2.5 text-[13px] hover:bg-accent/40"><FileClock className="size-4 text-brand" />{pendingSheets.length} timesheet{pendingSheets.length > 1 ? "s" : ""} waiting for approval</Link>}
          {review.length > 0 && <Link href="/team?tab=delegation" className="flex items-center gap-2 surface rounded-xl border px-4 py-2.5 text-[13px] hover:bg-accent/40"><Eye className="size-4 text-brand" />{review.length} task{review.length > 1 ? "s" : ""} submitted for your review</Link>}
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1fr_380px]">
        <SectionCard title="Workload" description="Estimated hours of open work against each person's weekly capacity">
          <div className="grid gap-3">
            {workload.map((w) => (
              <div key={w.e.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-3">
                <div className="relative"><Avatar name={w.e.full_name} size={30} /><span className="absolute -bottom-0.5 -right-0.5"><PresenceDot state={presence(w.e.id)} /></span></div>
                <div className="min-w-0">
                  <div className="flex items-baseline justify-between gap-2 text-[13px]"><span className="truncate font-medium">{w.e.full_name}</span><span className="tabular shrink-0 text-xs text-muted-foreground">{w.open} open · {w.est}h of {w.cap}h{w.overdue ? ` · ${w.overdue} overdue` : ""}</span></div>
                  <Progress value={Math.min(100, w.pct)} className="mt-1.5 h-1.5" indicatorClassName={w.level.tone === "danger" ? "bg-[#dc3c3d]" : w.level.tone === "warning" ? "bg-[#fbb315]" : undefined} />
                </div>
                <Badge variant={w.level.tone} className="w-[82px] justify-center">{w.level.label}</Badge>
              </div>
            ))}
          </div>
          <p className="mt-4 flex items-start gap-1.5 text-xs text-muted-foreground"><Info className="mt-0.5 size-3.5 shrink-0" />Workload is an estimate from task hours (2h assumed when none is set). It reflects how much is on someone&apos;s plate, not how well they&apos;re performing.</p>
        </SectionCard>
        <SectionCard title="Recent activity" description="Last 48 hours">
          {feed.length === 0 ? <EmptyState icon={Activity} title="Quiet so far" className="py-6" /> : (
            <ol className="grid max-h-[560px] gap-3 overflow-y-auto pr-1 scrollbar-thin">
              {feed.map((f, i) => (
                <li key={i} className="flex gap-2.5 text-[13px]">
                  <f.icon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0"><span className="font-medium">{f.who}</span> <span className="text-muted-foreground">{f.text}</span><div className="text-xs text-muted-foreground">{formatDistanceToNow(parseISO(f.at), { addSuffix: true })}</div></div>
                </li>
              ))}
            </ol>
          )}
        </SectionCard>
      </div>
    </>
  );
}
