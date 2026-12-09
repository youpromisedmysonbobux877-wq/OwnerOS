"use client";
import * as React from "react";
import Link from "next/link";
import { format, parseISO, isToday, addDays, startOfDay, differenceInCalendarDays } from "date-fns";
import { ArrowRight, Bell, ListChecks } from "lucide-react";
import { PageHeader, SectionCard, EmptyState } from "@/components/app/primitives";
import { Badge } from "@/components/ui/badge";
import { TimeClock } from "@/components/time/clock";
import { TaskRow } from "@/components/tasks/views";
import { TaskDetail, statusVariant } from "@/components/tasks/task-detail";
import { useMyNotifications } from "@/components/app/notifications-bell";
import { useMe } from "@/components/portal/me";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { greeting } from "@/lib/hooks";
import { taskDisplayStatus, STATUS_LABEL } from "@/lib/insights";

export default function PortalHome() {
  const { business } = useSession();
  const { me, employeeId, profile, myTasks } = useMe();
  const shifts = useTable("shifts").data;
  const events = useTable("events").data;
  const notifications = useMyNotifications();
  const [open, setOpen] = React.useState<string | null>(null);
  const now = new Date();
  const active = myTasks.filter((t) => t.status !== "completed");
  const focus = active
    .filter((t) => taskDisplayStatus(t) === "overdue" || (t.due_date && differenceInCalendarDays(parseISO(t.due_date), now) <= 2) || t.status === "in_progress")
    .sort((a, b) => (a.due_date ?? "9").localeCompare(b.due_date ?? "9"));
  const horizon = addDays(startOfDay(now), 7);
  const upcoming = [
    ...shifts.filter((s) => s.employee_id === employeeId && parseISO(s.end_at) >= now && parseISO(s.start_at) < horizon).map((s) => ({ id: s.id, at: s.start_at, end: s.end_at, title: "Shift", sub: s.notes })),
    ...events.filter((e) => employeeId && e.attendee_ids.includes(employeeId) && parseISO(e.end_at) >= now && parseISO(e.start_at) < horizon).map((e) => ({ id: e.id, at: e.start_at, end: e.end_at, title: e.title, sub: e.location })),
  ].sort((a, b) => a.at.localeCompare(b.at)).slice(0, 6);
  const name = (me?.full_name ?? profile?.full_name ?? "").split(" ")[0];
  const counts = { overdue: active.filter((t) => taskDisplayStatus(t) === "overdue").length, review: myTasks.filter((t) => t.status === "under_review").length };

  if (!employeeId) return <EmptyState title="Your employee profile isn't linked yet" description="Ask your manager to add you to the team with this email address." />;
  return (
    <>
      <PageHeader eyebrow={format(now, "EEEE, MMMM d")} title={`${greeting(now)}${name ? `, ${name}` : ""}`} description={`Here's your day at ${business?.name ?? "work"}.`} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 content-start gap-4">
          <TimeClock employeeId={employeeId} />
          <SectionCard
            title="Focus for today"
            description={`${active.length} open tasks${counts.overdue ? ` · ${counts.overdue} overdue` : ""}${counts.review ? ` · ${counts.review} waiting for review` : ""}`}
            action={<Link href="/portal/tasks" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">All tasks <ArrowRight className="size-3" /></Link>}
            contentClassName="px-0 pb-0"
          >
            {focus.length === 0 ? <EmptyState icon={ListChecks} title="Nothing urgent" description="No overdue or due-soon tasks. Nice." className="py-8" /> : (
              <div className="border-t">{focus.slice(0, 6).map((t) => <TaskRow key={t.id} t={t} onOpen={() => setOpen(t.id)} people={[]} />)}</div>
            )}
          </SectionCard>
        </div>
        <div className="grid content-start gap-4">
          <SectionCard title="Coming up" description="Next 7 days" action={<Link href="/portal/schedule" className="text-xs text-muted-foreground hover:text-foreground">Schedule</Link>}>
            {upcoming.length === 0 ? <p className="text-[13px] text-muted-foreground">No shifts or meetings scheduled.</p> : (
              <ul className="grid gap-2.5">
                {upcoming.map((u) => (
                  <li key={u.id} className="flex gap-3 text-[13px]">
                    <div className="w-12 shrink-0 text-center"><div className="text-[10.5px] font-medium uppercase text-muted-foreground">{isToday(parseISO(u.at)) ? "Today" : format(parseISO(u.at), "EEE")}</div><div className="tabular font-semibold">{format(parseISO(u.at), "d")}</div></div>
                    <div className="min-w-0"><div className="truncate font-medium">{u.title}</div><div className="text-xs text-muted-foreground">{format(parseISO(u.at), "h:mm a")} – {format(parseISO(u.end), "h:mm a")}{u.sub ? ` · ${u.sub}` : ""}</div></div>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="Updates for you" action={<Bell className="size-3.5 text-muted-foreground" />}>
            {notifications.length === 0 ? <p className="text-[13px] text-muted-foreground">You&apos;re all caught up.</p> : (
              <ul className="grid gap-2.5">
                {notifications.slice(0, 6).map((n) => (
                  <li key={n.id} className="text-[13px]">
                    <Link href={n.link ?? "#"} className="group block"><div className="flex items-center gap-1.5">{!n.read && <span className="size-1.5 rounded-full bg-brand" />}<span className="font-medium group-hover:underline">{n.title}</span></div>{n.body && <div className="line-clamp-2 text-xs text-muted-foreground">{n.body}</div>}<div className="text-[11px] text-muted-foreground">{format(parseISO(n.created_at), "MMM d, h:mm a")}</div></Link>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
          <SectionCard title="My task status">
            <div className="flex flex-wrap gap-1.5">
              {(["assigned", "in_progress", "under_review", "overdue", "completed"] as const).map((s) => {
                const n = myTasks.filter((t) => taskDisplayStatus(t) === s).length;
                return <Badge key={s} variant={statusVariant(s)}>{STATUS_LABEL[s]} · {n}</Badge>;
              })}
            </div>
          </SectionCard>
        </div>
      </div>
      <TaskDetail taskId={open} onClose={() => setOpen(null)} employeeView />
    </>
  );
}
