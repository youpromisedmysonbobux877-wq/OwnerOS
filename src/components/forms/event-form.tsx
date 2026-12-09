"use client";
import * as React from "react";
import { format, addHours, setMinutes } from "date-fns";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { Field } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import { SimpleSelect, useSubmit } from "./form-utils";

export interface EventDefaults { title?: string; client_id?: string | null }

export function EventForm({ open, onOpenChange, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; defaults?: EventDefaults }) {
  const store = useStore();
  const { mode } = useSession();
  const clients = useTable("clients").data;
  const employees = useTable("employees").data;
  const [title, setTitle] = React.useState("");
  const [start, setStart] = React.useState("");
  const [duration, setDuration] = React.useState("30");
  const [clientId, setClientId] = React.useState<string | null>(null);
  const [location, setLocation] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [attendees, setAttendees] = React.useState<string[]>([]);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (!open) return;
    setTitle(defaults?.title ?? "");
    setClientId(defaults?.client_id ?? null);
    setStart(format(setMinutes(addHours(new Date(), 24), 0), "yyyy-MM-dd'T'HH:mm"));
    setDuration("30");
    setLocation("");
    setNotes("");
    setAttendees([]);
    setError("");
  }, [open, defaults]);
  const { pending, run } = useSubmit(async () => {
    const s = new Date(start);
    await store.insert("events", {
      title: title.trim(),
      start_at: s.toISOString(),
      end_at: new Date(s.getTime() + Number(duration) * 60000).toISOString(),
      client_id: clientId,
      location: location || null,
      notes: notes || null,
      attendee_ids: attendees,
      source: mode === "demo" ? "demo" : "manual",
    });
    if (clientId) await store.update("clients", clientId, { next_follow_up: format(s, "yyyy-MM-dd") });
  }, "Meeting scheduled");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return setError("Add a title.");
    if (!start) return setError("Choose a start time.");
    if (await run(undefined)) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Schedule a meeting</DialogTitle>
          <DialogDescription>Saved to your OwnerOS calendar. Calendar sync sends it to Google or Microsoft once connected.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Starts"><Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label="Duration">
              <SimpleSelect value={duration} onChange={(d) => setDuration(d ?? "30")} options={["15", "30", "45", "60", "90", "120"].map((m) => ({ value: m, label: `${m} min` }))} />
            </Field>
            <Field label="Client"><SimpleSelect value={clientId} allowNone="None" onChange={setClientId} options={clients.map((c) => ({ value: c.id, label: c.company ?? c.name }))} /></Field>
            <Field label="Location"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Zoom, office…" /></Field>
          </div>
          <Field label="Team attendees">
            <div className="flex flex-wrap gap-1.5">
              {employees.map((e) => (
                <button type="button" key={e.id} onClick={() => setAttendees((a) => (a.includes(e.id) ? a.filter((x) => x !== e.id) : [...a, e.id]))}
                  className={cn("flex items-center gap-1.5 rounded-full border py-0.5 pr-2.5 pl-0.5 text-xs", attendees.includes(e.id) ? "border-brand bg-brand-soft text-brand" : "hover:bg-muted")}>
                  <Avatar name={e.full_name} size={20} /> {e.full_name.split(" ")[0]}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Notes"><Textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-14" /></Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>Schedule</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
