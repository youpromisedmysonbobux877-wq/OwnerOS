"use client";
import * as React from "react";
import { addDays, format, parseISO, startOfWeek, subWeeks, addWeeks, isAfter } from "date-fns";
import { ChevronLeft, ChevronRight, Flag, Pencil, Plus, Send, CheckCircle2, RotateCcw, MessageSquareWarning, Download, Coffee, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip } from "@/components/ui/tooltip";
import { Field, SectionCard } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { timesheetDays, forgotToClockOut, laborCost } from "@/lib/time";
import { cn, downloadFile, formatHours, formatMoney, toCsv } from "@/lib/utils";
import type { BusinessSettings, Timesheet, TimeEntry } from "@/lib/types";

export const TS_BADGE: Record<Timesheet["status"], { label: string; variant: "outline" | "brand" | "success" | "warning" }> = {
  open: { label: "Not submitted", variant: "outline" },
  submitted: { label: "Awaiting approval", variant: "brand" },
  approved: { label: "Approved", variant: "success" },
  changes_requested: { label: "Changes requested", variant: "warning" },
};

export const weekStartOf = (d: Date) => startOfWeek(d, { weekStartsOn: 1 });

/** Overtime: the larger of weekly overtime and summed daily overtime (when a daily threshold is set). */
export function weekOvertime(dayHours: number[], s: BusinessSettings) {
  const total = dayHours.reduce((a, b) => a + b, 0);
  const weekly = Math.max(0, total - s.overtime_weekly_threshold);
  const daily = s.overtime_daily_threshold ? dayHours.reduce((a, h) => a + Math.max(0, h - s.overtime_daily_threshold!), 0) : 0;
  const overtime = Math.max(weekly, daily);
  return { total, overtime, regular: total - overtime };
}

const toLocal = (iso: string | null) => (iso ? format(parseISO(iso), "yyyy-MM-dd'T'HH:mm") : "");

export function EntryEditDialog({ entry, create, onClose }: { entry: TimeEntry | null; create?: { employeeId: string; date: string } | null; onClose: () => void }) {
  const store = useStore();
  const [inAt, setIn] = React.useState("");
  const [outAt, setOut] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const open = !!entry || !!create;
  React.useEffect(() => {
    if (entry) { setIn(toLocal(entry.clock_in)); setOut(toLocal(entry.clock_out)); }
    else if (create) { setIn(`${create.date}T09:00`); setOut(`${create.date}T17:00`); }
    setReason(""); setErr("");
  }, [entry, create]);
  const save = async () => {
    if (!inAt) return setErr("Clock-in time is required.");
    const ci = new Date(inAt);
    const co = outAt ? new Date(outAt) : null;
    if (co && co <= ci) return setErr("Clock-out must be after clock-in.");
    if (co && (co.getTime() - ci.getTime()) / 3600000 > 24) return setErr("A single entry can't be longer than 24 hours.");
    if (isAfter(ci, new Date())) return setErr("Clock-in can't be in the future.");
    if (reason.trim().length < 5) return setErr("Give a reason for the change. It's saved in the audit trail.");
    setBusy(true);
    try {
      if (entry) await store.update("time_entries", entry.id, { clock_in: ci.toISOString(), clock_out: co?.toISOString() ?? null, edited: true, edit_reason: reason.trim(), flagged: false });
      else if (create) await store.insert("time_entries", { employee_id: create.employeeId, project_id: null, clock_in: ci.toISOString(), clock_out: co?.toISOString() ?? null, notes: "Added by manager", edited: true, edit_reason: reason.trim(), flagged: false, flag_reason: null });
      toast.success(entry ? "Entry corrected and logged" : "Entry added and logged");
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{entry ? "Correct time entry" : "Add missing time entry"}</DialogTitle>
          <DialogDescription>Every change keeps the original times and your reason in the audit trail.</DialogDescription>
        </DialogHeader>
        {entry?.flagged && entry.flag_reason && <div className="rounded-lg bg-warning-soft px-3 py-2 text-[13px]"><span className="font-medium">Employee note:</span> {entry.flag_reason}</div>}
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Clock in"><Input type="datetime-local" value={inAt} onChange={(e) => setIn(e.target.value)} /></Field>
          <Field label="Clock out" hint="Leave empty if still working"><Input type="datetime-local" value={outAt} onChange={(e) => setOut(e.target.value)} /></Field>
          <Field label="Reason for change" className="sm:col-span-2"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Employee forgot to clock out; confirmed end time by message" className="min-h-16" /></Field>
          {err && <p className="text-sm text-destructive sm:col-span-2">{err}</p>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save change"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function FlagDialog({ entry, onClose }: { entry: TimeEntry | null; onClose: () => void }) {
  const store = useStore();
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setReason(entry?.flag_reason ?? ""), [entry]);
  return (
    <Dialog open={!!entry} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Flag this entry for correction</DialogTitle>
          <DialogDescription>Tell your manager what&apos;s wrong and what the correct times should be. They&apos;ll review and fix it.</DialogDescription>
        </DialogHeader>
        {entry && <p className="text-[13px] text-muted-foreground">{format(parseISO(entry.clock_in), "EEE, MMM d · h:mm a")} → {entry.clock_out ? format(parseISO(entry.clock_out), "h:mm a") : "still open"}</p>}
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I forgot to clock out. I actually finished at 5:45 PM." autoFocus />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || reason.trim().length < 5} onClick={async () => { setBusy(true); try { await store.flagEntry(entry!.id, reason.trim()); toast.success("Sent to your manager"); onClose(); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); } }}>
            <Flag className="size-3.5" /> Flag entry
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function WeekPicker({ week, onChange }: { week: Date; onChange: (d: Date) => void }) {
  const isCurrent = weekStartOf(new Date()).getTime() === week.getTime();
  return (
    <div className="flex items-center gap-1">
      <Button size="icon-sm" variant="outline" aria-label="Previous week" onClick={() => onChange(subWeeks(week, 1))}><ChevronLeft className="size-4" /></Button>
      <span className="min-w-40 text-center text-[13px] font-medium tabular">{format(week, "MMM d")} – {format(addDays(week, 6), "MMM d, yyyy")}</span>
      <Button size="icon-sm" variant="outline" aria-label="Next week" disabled={isCurrent} onClick={() => onChange(addWeeks(week, 1))}><ChevronRight className="size-4" /></Button>
      {!isCurrent && <Button size="sm" variant="ghost" onClick={() => onChange(weekStartOf(new Date()))}>This week</Button>}
    </div>
  );
}

/** One employee's week: daily entries, breaks, payable/overtime math, approval workflow. */
export function TimesheetWeek({ employeeId, week, mode }: { employeeId: string; week: Date; mode: "employee" | "manager" }) {
  const store = useStore();
  const settings = useSettings();
  const { profile, role, business } = useSession();
  const entries = useTable("time_entries").data;
  const breaks = useTable("break_records").data;
  const sheets = useTable("timesheets").data;
  const approvals = useTable("timesheet_approvals").data;
  const employees = useTable("employees").data;
  const perms = useTable("role_permissions").data;
  const canApprove = role === "owner" || (role === "manager" && perms.some((p) => p.role === "manager" && p.permission === "approve_timesheets" && p.allowed));
  const emp = employees.find((e) => e.id === employeeId);
  const cur = business?.currency ?? "USD";
  const [editing, setEditing] = React.useState<TimeEntry | null>(null);
  const [creating, setCreating] = React.useState<{ employeeId: string; date: string } | null>(null);
  const [flagging, setFlagging] = React.useState<TimeEntry | null>(null);
  const [requesting, setRequesting] = React.useState(false);
  const [comment, setComment] = React.useState("");
  const actor = profile?.full_name ?? (mode === "manager" ? "Manager" : emp?.full_name ?? "Employee");

  const mine = entries.filter((e) => e.employee_id === employeeId);
  const days = timesheetDays(mine, breaks, settings, week, 7);
  const ot = weekOvertime(days.map((d) => d.hours), settings);
  const periodStart = format(week, "yyyy-MM-dd");
  const sheet = sheets.find((s) => s.employee_id === employeeId && s.period_start === periodStart);
  const status: Timesheet["status"] = sheet?.status ?? "open";
  const history = sheet ? approvals.filter((a) => a.timesheet_id === sheet.id).sort((a, b) => b.created_at.localeCompare(a.created_at)) : [];
  const flaggedCount = days.flatMap((d) => d.entries).filter((x) => x.entry.flagged).length;
  const openEntry = days.flatMap((d) => d.entries).find((x) => !x.entry.clock_out);
  const weekOver = addDays(week, 7) <= new Date();
  const locked = status === "approved";
  const cost = mode === "employee" || role === "owner" ? laborCost(ot.total, emp, ot.overtime, settings.overtime_multiplier) : null;

  const upsertSheet = async (next: Timesheet["status"], action: "submitted" | "approved" | "changes_requested" | "reopened", note: string | null) => {
    let s = sheet;
    const patch = { status: next, total_hours: Math.round(ot.total * 100) / 100, ...(next === "submitted" ? { submitted_at: new Date().toISOString() } : {}) };
    if (s) s = await store.update("timesheets", s.id, patch);
    else s = await store.insert("timesheets", { employee_id: employeeId, period_start: periodStart, period_end: format(addDays(week, 6), "yyyy-MM-dd"), submitted_at: null, ...patch });
    await store.insert("timesheet_approvals", { timesheet_id: s.id, actor_name: actor, action, comment: note });
    const label = `${format(week, "MMM d")} – ${format(addDays(week, 6), "MMM d")}`;
    if (action === "submitted") await store.insert("notifications", { user_id: null, employee_id: null, kind: "timesheet_submitted", title: `${emp?.full_name ?? "An employee"} submitted a timesheet`, body: `${label} · ${formatHours(ot.total)}`, link: "/team?tab=timesheets", read: false });
    else await store.insert("notifications", { user_id: null, employee_id: employeeId, kind: `timesheet_${action}`, title: action === "approved" ? "Your timesheet was approved" : action === "changes_requested" ? "Changes requested on your timesheet" : "Your timesheet was reopened", body: note ? `${label}: ${note}` : label, link: "/portal/timesheets", read: false });
  };

  const run = async (fn: () => Promise<void>, ok: string) => { try { await fn(); toast.success(ok); } catch (e) { toast.error((e as Error).message); } };

  const exportCsv = () => downloadFile(`timesheet-${(emp?.full_name ?? "employee").replace(/\s+/g, "-").toLowerCase()}-${periodStart}.csv`, toCsv(days.flatMap((d) => d.entries.map(({ entry, calc }) => ({ Date: d.date, Employee: emp?.full_name ?? "", "Clock in": format(parseISO(entry.clock_in), "HH:mm"), "Clock out": entry.clock_out ? format(parseISO(entry.clock_out), "HH:mm") : "", "Break minutes": Math.round(calc.breakMinutes), "Payable hours": calc.payableHours.toFixed(2), Edited: entry.edited ? entry.edit_reason ?? "yes" : "", Flagged: entry.flagged ? entry.flag_reason ?? "yes" : "", Status: TS_BADGE[status].label })))));

  return (
    <SectionCard
      title={mode === "manager" ? emp?.full_name ?? "Employee" : "Weekly timesheet"}
      description={mode === "manager" ? emp?.title ?? undefined : "Hours count as payable once your manager approves them."}
      tag={<Badge variant={TS_BADGE[status].variant}>{TS_BADGE[status].label}</Badge>}
      action={<Button size="sm" variant="ghost" onClick={exportCsv}><Download className="size-3.5" /> CSV</Button>}
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            ["Total hours", formatHours(ot.total)],
            ["Regular", formatHours(ot.regular)],
            ["Overtime", formatHours(ot.overtime)],
            [locked ? "Approved payable" : "Pending payable", cost == null ? formatHours(ot.total) : `${formatHours(ot.total)} · ${formatMoney(cost, cur)}`],
          ].map(([l, v]) => <div key={l} className="rounded-lg border px-3 py-2"><div className="text-xs text-muted-foreground">{l}</div><div className="tabular mt-0.5 text-[13.5px] font-semibold">{v}</div></div>)}
        </div>
        {(flaggedCount > 0 || openEntry) && (
          <div className="flex flex-wrap gap-2 text-xs">
            {flaggedCount > 0 && <Badge variant="warning"><Flag className="size-3" />{flaggedCount} flagged for correction</Badge>}
            {openEntry && forgotToClockOut(openEntry.entry, settings) && <Badge variant="danger"><AlertTriangle className="size-3" />Possible missed clock-out</Badge>}
          </div>
        )}
        <div className="divide-y rounded-xl border">
          {days.map((d) => (
            <div key={d.date} className="grid grid-cols-1 gap-1 px-3 py-2.5 text-[13px] sm:grid-cols-[110px_1fr_80px] sm:items-start">
              <div className="font-medium">{format(parseISO(d.date), "EEE, MMM d")}</div>
              <div className="grid gap-1">
                {d.entries.length === 0 ? <span className="text-muted-foreground">—</span> : d.entries.map(({ entry, calc }) => (
                  <div key={entry.id} className={cn("flex flex-wrap items-center gap-x-2 gap-y-0.5", entry.flagged && "text-warning")}>
                    <span className="tabular">{format(parseISO(entry.clock_in), "h:mm a")} → {entry.clock_out ? format(parseISO(entry.clock_out), "h:mm a") : <span className="text-success">working now</span>}</span>
                    {calc.breakMinutes > 0 && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Coffee className="size-3" />{Math.round(calc.breakMinutes)}m break{calc.unpaidBreakMinutes > 0 ? ` (${Math.round(calc.unpaidBreakMinutes)}m unpaid)` : ""}</span>}
                    {entry.edited && <Tooltip content={entry.edit_reason ?? "Edited"}><Badge variant="outline" className="cursor-help">Edited</Badge></Tooltip>}
                    {entry.flagged && <Tooltip content={entry.flag_reason ?? "Flagged"}><Badge variant="warning" className="cursor-help"><Flag className="size-2.5" />Flagged</Badge></Tooltip>}
                    {mode === "manager" && !locked && <Button size="icon-sm" variant="ghost" className="size-6" aria-label="Correct entry" onClick={() => setEditing(entry)}><Pencil className="size-3" /></Button>}
                    {mode === "employee" && !locked && entry.clock_out && !entry.flagged && <Button size="xs" variant="ghost" className="h-6 text-muted-foreground" onClick={() => setFlagging(entry)}><Flag className="size-3" /> Flag</Button>}
                  </div>
                ))}
                {mode === "manager" && !locked && d.entries.length === 0 && parseISO(d.date) <= new Date() && <button className="w-fit text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setCreating({ employeeId, date: d.date })}><Plus className="inline size-3" /> Add missing entry</button>}
              </div>
              <div className="tabular text-right font-medium">{d.hours ? formatHours(d.hours) : ""}</div>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Payable time subtracts unpaid breaks beyond {settings.paid_break_minutes} paid minutes{settings.auto_deduct_unpaid_breaks ? "" : " (automatic deduction is off)"}. Overtime starts after {settings.overtime_weekly_threshold}h per week{settings.overtime_daily_threshold ? ` or ${settings.overtime_daily_threshold}h per day` : ""}. Hours are not treated as payable until approved.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          {mode === "employee" && (status === "open" || status === "changes_requested") && (
            <Tooltip content={!weekOver ? "You can submit once the week has ended." : openEntry ? "Clock out first." : "Send to your manager for approval"}>
              <span><Button size="sm" disabled={!weekOver || !!openEntry} onClick={() => run(() => upsertSheet("submitted", "submitted", null), "Timesheet submitted")}><Send className="size-3.5" /> {status === "changes_requested" ? "Resubmit" : "Submit for approval"}</Button></span>
            </Tooltip>
          )}
          {mode === "manager" && status === "submitted" && canApprove && (
            <>
              <Button size="sm" onClick={() => run(() => upsertSheet("approved", "approved", null), "Timesheet approved")} disabled={flaggedCount > 0}><CheckCircle2 className="size-3.5" /> Approve</Button>
              <Button size="sm" variant="outline" onClick={() => setRequesting(true)}><MessageSquareWarning className="size-3.5" /> Request changes</Button>
              {flaggedCount > 0 && <span className="text-xs text-muted-foreground">Resolve flagged entries before approving.</span>}
            </>
          )}
          {mode === "manager" && status === "submitted" && !canApprove && <span className="text-xs text-muted-foreground">The owner has not given managers permission to approve timesheets.</span>}
          {mode === "manager" && status === "approved" && canApprove && <Button size="sm" variant="outline" onClick={() => run(() => upsertSheet("open", "reopened", null), "Timesheet reopened")}><RotateCcw className="size-3.5" /> Reopen</Button>}
          {mode === "manager" && status === "open" && <span className="text-xs text-muted-foreground">Not submitted yet.</span>}
        </div>

        {history.length > 0 && (
          <div>
            <div className="mb-1.5 text-xs font-medium text-muted-foreground">History</div>
            <ul className="grid gap-1 text-xs">
              {history.map((h) => <li key={h.id}><span className="font-medium">{h.actor_name}</span> <span className="text-muted-foreground">{h.action.replace("_", " ")} · {format(parseISO(h.created_at), "MMM d, h:mm a")}</span>{h.comment && <span className="text-muted-foreground"> · “{h.comment}”</span>}</li>)}
            </ul>
          </div>
        )}
      </div>

      <EntryEditDialog entry={editing} create={creating} onClose={() => { setEditing(null); setCreating(null); }} />
      <FlagDialog entry={flagging} onClose={() => setFlagging(null)} />
      <Dialog open={requesting} onOpenChange={setRequesting}>
        <DialogContent>
          <DialogHeader><DialogTitle>Request changes</DialogTitle><DialogDescription>{emp?.full_name} will be notified with your note.</DialogDescription></DialogHeader>
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="What needs fixing?" autoFocus />
          <DialogFooter><Button variant="outline" onClick={() => setRequesting(false)}>Cancel</Button><Button disabled={comment.trim().length < 3} onClick={() => run(async () => { await upsertSheet("changes_requested", "changes_requested", comment.trim()); setRequesting(false); setComment(""); }, "Sent")}>Send request</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}
