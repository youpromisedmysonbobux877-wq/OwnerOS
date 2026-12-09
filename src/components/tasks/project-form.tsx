"use client";
import * as React from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Field } from "@/components/app/primitives";
import { SimpleSelect, useSubmit } from "@/components/forms/form-utils";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Project } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ProjectForm({ open, onOpenChange, project }: { open: boolean; onOpenChange: (o: boolean) => void; project?: Project | null }) {
  const store = useStore();
  const { role } = useSession();
  const clients = useTable("clients").data;
  const employees = useTable("employees").data;
  const [v, setV] = React.useState<Partial<Project>>({});
  const [err, setErr] = React.useState("");
  React.useEffect(() => { if (open) { setV(project ?? { status: "planning", member_ids: [] }); setErr(""); } }, [open, project]);
  const set = (k: keyof Project, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const members = v.member_ids ?? [];
  const { pending, run } = useSubmit(async () => {
    const p = { name: v.name!.trim(), description: v.description || null, client_id: v.client_id ?? null, status: v.status ?? "planning", start_date: v.start_date || null, due_date: v.due_date || null, budget: v.budget ? Number(v.budget) : null, member_ids: members };
    if (project) await store.update("projects", project.id, p);
    else await store.insert("projects", p);
  }, project ? "Project updated" : "Project created");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader><DialogTitle>{project ? "Edit project" : "New project"}</DialogTitle><DialogDescription>Projects group tasks, hours, and labor costs.</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); if (!v.name?.trim()) return setErr("Name the project."); if (v.start_date && v.due_date && v.due_date < v.start_date) return setErr("Due date is before the start date."); if (await run(undefined)) onOpenChange(false); }}>
          <Field label="Project name"><Input value={v.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
          <Field label="Description"><Textarea value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} className="min-h-16" /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Client"><SimpleSelect value={v.client_id} allowNone="Internal" onChange={(c) => set("client_id", c)} options={clients.map((c) => ({ value: c.id, label: c.company ?? c.name }))} /></Field>
            <Field label="Status"><SimpleSelect value={v.status} onChange={(c) => set("status", c)} options={[{ value: "planning", label: "Planning" }, { value: "active", label: "Active" }, { value: "on_hold", label: "On hold" }, { value: "completed", label: "Completed" }]} /></Field>
            {role === "owner" && <Field label="Budget"><Input type="number" min={0} value={v.budget ?? ""} onChange={(e) => set("budget", e.target.value)} /></Field>}
            <Field label="Start"><Input type="date" value={v.start_date ?? ""} onChange={(e) => set("start_date", e.target.value)} /></Field>
            <Field label="Due"><Input type="date" value={v.due_date ?? ""} onChange={(e) => set("due_date", e.target.value)} /></Field>
          </div>
          <Field label="Team">
            <div className="flex flex-wrap gap-1.5">
              {employees.map((e) => (
                <button type="button" key={e.id} onClick={() => set("member_ids", members.includes(e.id) ? members.filter((x) => x !== e.id) : [...members, e.id])} className={cn("flex items-center gap-1.5 rounded-full border py-0.5 pr-2.5 pl-0.5 text-xs", members.includes(e.id) ? "border-brand bg-brand-soft text-brand" : "hover:bg-muted")}>
                  <Avatar name={e.full_name} size={20} /> {e.full_name.split(" ")[0]}
                </button>
              ))}
            </div>
          </Field>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter>
            {project && role === "owner" && <ConfirmDialog trigger={<Button type="button" variant="ghost" className="mr-auto text-destructive">Delete</Button>} title="Delete this project?" description="Tasks stay but lose their project link." destructive confirmLabel="Delete" onConfirm={async () => { await store.remove("projects", project.id); onOpenChange(false); }} />}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
