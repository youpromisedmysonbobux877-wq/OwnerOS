"use client";
import * as React from "react";
import { addDays, format, isSameDay, parseISO, startOfDay } from "date-fns";
import { Clock, Users, ListChecks } from "lucide-react";
import { PageHeader } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { useMe } from "@/components/portal/me";
import { useTable } from "@/lib/data/store";
import { cn } from "@/lib/utils";

export default function MySchedulePage() {
  const { employeeId, myTasks } = useMe();
  const shifts = useTable("shifts").data.filter((s) => s.employee_id === employeeId);
  const events = useTable("events").data.filter((e) => employeeId && e.attendee_ids.includes(employeeId));
  const [offset, setOffset] = React.useState(0);
  const start = addDays(startOfDay(new Date()), offset);
  const days = Array.from({ length: 14 }, (_, i) => addDays(start, i));
  return (
    <>
      <PageHeader title="My Schedule" description="Your shifts, meetings, and task deadlines for the next two weeks." actions={<div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => setOffset((o) => o - 14)}>Earlier</Button><Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(0)}>Today</Button><Button size="sm" variant="outline" onClick={() => setOffset((o) => o + 14)}>Later</Button></div>} />
      <div className="divide-y rounded-xl border bg-card">
        {days.map((d) => {
          const items = [
            ...shifts.filter((s) => isSameDay(parseISO(s.start_at), d)).map((s) => ({ k: s.id, icon: Clock, title: "Shift", time: `${format(parseISO(s.start_at), "h:mm a")} – ${format(parseISO(s.end_at), "h:mm a")}`, sub: s.notes, tone: "brand" })),
            ...events.filter((e) => isSameDay(parseISO(e.start_at), d)).map((e) => ({ k: e.id, icon: Users, title: e.title, time: `${format(parseISO(e.start_at), "h:mm a")} – ${format(parseISO(e.end_at), "h:mm a")}`, sub: e.location, tone: "aqua" })),
            ...myTasks.filter((t) => t.status !== "completed" && t.due_date && isSameDay(parseISO(t.due_date), d)).map((t) => ({ k: t.id, icon: ListChecks, title: t.title, time: "Due", sub: null, tone: "muted" })),
          ];
          const today = isSameDay(d, new Date());
          return (
            <div key={d.toISOString()} className={cn("grid gap-2 px-4 py-3 sm:grid-cols-[120px_1fr]", today && "bg-brand-soft/30")}>
              <div className="text-[13px]"><span className={cn("font-semibold", today && "text-brand")}>{today ? "Today" : format(d, "EEE")}</span> <span className="text-muted-foreground">{format(d, "MMM d")}</span></div>
              <div className="grid gap-1.5">
                {items.length === 0 ? <span className="text-[13px] text-muted-foreground">—</span> : items.map((it) => (
                  <div key={it.k} className="flex items-center gap-2 text-[13px]">
                    <it.icon className={cn("size-3.5 shrink-0", it.tone === "brand" ? "text-brand" : it.tone === "aqua" ? "text-[var(--chart-3)]" : "text-muted-foreground")} />
                    <span className="font-medium">{it.title}</span><span className="tabular text-muted-foreground">{it.time}{it.sub ? ` · ${it.sub}` : ""}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
