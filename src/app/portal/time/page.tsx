"use client";
import * as React from "react";
import { format, parseISO, subDays, startOfDay } from "date-fns";
import { Flag } from "lucide-react";
import { PageHeader, SectionCard, EmptyState } from "@/components/app/primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TimeClock } from "@/components/time/clock";
import { FlagDialog } from "@/components/time/timesheet";
import { useMe } from "@/components/portal/me";
import { useTable } from "@/lib/data/store";
import { useSettings } from "@/lib/hooks";
import { calcEntry } from "@/lib/time";
import { formatHours } from "@/lib/utils";
import type { TimeEntry } from "@/lib/types";

export default function TimeClockPage() {
  const { employeeId } = useMe();
  const settings = useSettings();
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const [flagging, setFlagging] = React.useState<TimeEntry | null>(null);
  if (!employeeId) return <EmptyState title="Your employee profile isn't linked yet" />;
  const recent = entries.filter((e) => e.employee_id === employeeId && parseISO(e.clock_in) >= subDays(startOfDay(new Date()), 13)).sort((a, b) => b.clock_in.localeCompare(a.clock_in));
  return (
    <>
      <PageHeader title="Time Clock" description="Clock in and out, take breaks, and review your hours. Times are recorded by the server, not your device." />
      <div className="grid gap-4">
        <TimeClock employeeId={employeeId} />
        <SectionCard title="Recent entries" description="Last 14 days. Spot a mistake? Flag it and your manager will correct it.">
          {recent.length === 0 ? <p className="text-[13px] text-muted-foreground">No entries yet.</p> : (
            <div className="divide-y rounded-xl border">
              {recent.map((e) => {
                const c = calcEntry(e, breaks, settings);
                return (
                  <div key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-[13px]">
                    <span className="w-28 font-medium">{format(parseISO(e.clock_in), "EEE, MMM d")}</span>
                    <span className="tabular">{format(parseISO(e.clock_in), "h:mm a")} → {e.clock_out ? format(parseISO(e.clock_out), "h:mm a") : <span className="text-success">working</span>}</span>
                    {c.breakMinutes > 0 && <span className="text-xs text-muted-foreground">{Math.round(c.breakMinutes)}m break</span>}
                    {e.edited && <Badge variant="outline" title={e.edit_reason ?? ""}>Corrected by manager</Badge>}
                    {e.flagged && <Badge variant="warning" title={e.flag_reason ?? ""}><Flag className="size-2.5" />Flagged</Badge>}
                    <span className="tabular ml-auto font-medium">{formatHours(c.payableHours)}</span>
                    {e.clock_out && !e.flagged && <Button size="xs" variant="ghost" onClick={() => setFlagging(e)}><Flag className="size-3" /> Flag</Button>}
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      </div>
      <FlagDialog entry={flagging} onClose={() => setFlagging(null)} />
    </>
  );
}
