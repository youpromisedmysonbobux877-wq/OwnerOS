"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { LogIn, LogOut, Coffee, Play } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { activeEntry, breakMinutes, periodHours, forgotToClockOut } from "@/lib/time";
import { cn, formatDuration, formatHours } from "@/lib/utils";

function useNow(ms = 1000) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => { const t = setInterval(() => setNow(new Date()), ms); return () => clearInterval(t); }, [ms]);
  return now;
}

/** Large clock-in/out card. Timestamps are recorded by the server in live mode. */
export function TimeClock({ employeeId, compact }: { employeeId: string; compact?: boolean }) {
  const store = useStore();
  const { mode } = useSession();
  const settings = useSettings();
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const now = useNow();
  const [busy, setBusy] = React.useState<string | null>(null);
  const mine = entries.filter((e) => e.employee_id === employeeId);
  const active = activeEntry(mine, employeeId);
  const openBreak = active ? breaks.find((b) => b.time_entry_id === active.id && !b.end_at) : null;
  const totals = periodHours(mine, breaks, settings, now);
  const breakToday = active ? breaks.filter((b) => b.time_entry_id === active.id).reduce((s, b) => s + breakMinutes(b, now), 0) : 0;
  const stale = active && forgotToClockOut(active, settings, now);

  const act = async (action: "clock_in" | "clock_out" | "start_break" | "end_break", ok: string) => {
    setBusy(action);
    try { await store.clock(action, employeeId); toast.success(ok); }
    catch (e) { toast.error((e as Error).message); }
    finally { setBusy(null); }
  };

  const state = !active ? "out" : openBreak ? "break" : "in";
  return (
    <Card className={cn("overflow-hidden", compact ? "p-4" : "p-6")}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className={cn("size-2 rounded-full", state === "in" ? "bg-[#0aac23]" : state === "break" ? "bg-[#fbb315]" : "bg-muted-foreground/40")} />
            <span className="text-[13px] font-medium">{state === "in" ? "Clocked in" : state === "break" ? "On break" : "Clocked out"}</span>
            {mode === "demo" && <Badge variant="outline">Demo</Badge>}
          </div>
          <div className={cn("tabular mt-2 font-semibold tracking-[-0.04em]", compact ? "text-3xl" : "text-5xl")} aria-live="polite">
            {active ? formatDuration(now.getTime() - parseISO(active.clock_in).getTime()) : format(now, "h:mm a")}
          </div>
          <div className="mt-1.5 text-[13px] text-muted-foreground">
            {active ? <>Since {format(parseISO(active.clock_in), "h:mm a")}{breakToday > 0 && ` · ${Math.round(breakToday)}m on break`}{openBreak && ` · break started ${format(parseISO(openBreak.start_at), "h:mm a")}`}</> : format(now, "EEEE, MMMM d")}
          </div>
          {stale && <p className="mt-2 text-xs text-danger">You&apos;ve been clocked in for over {settings.forgot_clock_out_hours} hours. If you forgot to clock out, clock out now and flag the entry with the right time.</p>}
        </div>
        <div className="flex flex-wrap gap-2 sm:flex-col sm:items-stretch">
          {state === "out" && <Button size="lg" className="h-12 min-w-40 text-[15px]" disabled={!!busy} onClick={() => act("clock_in", "Clocked in")}><LogIn className="size-4" /> {busy ? "Clocking in…" : "Clock in"}</Button>}
          {state !== "out" && <Button size="lg" variant="destructive" className="h-12 min-w-40 text-[15px]" disabled={!!busy} onClick={() => act("clock_out", "Clocked out")}><LogOut className="size-4" /> {busy === "clock_out" ? "Clocking out…" : "Clock out"}</Button>}
          {state === "in" && <Button variant="outline" disabled={!!busy} onClick={() => act("start_break", "Break started")}><Coffee className="size-4" /> Start break</Button>}
          {state === "break" && <Button variant="outline" disabled={!!busy} onClick={() => act("end_break", "Welcome back")}><Play className="size-4" /> End break</Button>}
        </div>
      </div>
      {!compact && (
        <div className="mt-6 grid grid-cols-3 gap-3 border-t pt-5">
          {[["Today", totals.today], ["This week", totals.week], ["This month", totals.month]].map(([l, h]) => (
            <div key={l as string}><div className="text-xs text-muted-foreground">{l}</div><div className="tabular mt-0.5 text-lg font-semibold">{formatHours(h as number)}</div></div>
          ))}
        </div>
      )}
      {!compact && settings.break_policy_note && <p className="mt-4 text-xs text-muted-foreground">Break policy: {settings.break_policy_note}</p>}
    </Card>
  );
}
