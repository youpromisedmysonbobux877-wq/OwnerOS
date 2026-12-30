"use client";
import * as React from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/app/primitives";
import { SimpleSelect, num, useSubmit } from "@/components/forms/form-utils";
import { PRIORITIES } from "@/components/forms/task-form";
import { usePipelineStages } from "@/components/clients/pipeline";
import { useStore, useTable } from "@/lib/data/store";
import { ACTION_LABEL, CLIENT_STATUSES, TRIGGERS, actionsFor, newAction, newTask, validateAutomation, type AutomationDraft } from "@/lib/automations";
import type { AutomationAction, AutomationTask, AutomationTrigger, ClientStatus, Priority } from "@/lib/types";

function TasksEditor({ tasks, onChange }: { tasks: AutomationTask[]; onChange: (t: AutomationTask[]) => void }) {
  const employees = useTable("employees").data.filter((e) => e.status !== "inactive");
  const set = (i: number, patch: Partial<AutomationTask>) => onChange(tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  return (
    <div className="grid gap-3">
      {tasks.map((t, i) => (
        <div key={i} className="grid gap-2 border-b pb-3 last:border-0 last:pb-0">
          <div className="flex gap-2">
            <Input value={t.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="e.g. Schedule kickoff with {client}" aria-label={`Task ${i + 1} name`} />
            <Button type="button" size="icon-sm" variant="ghost" className="shrink-0 self-center" disabled={tasks.length === 1} onClick={() => onChange(tasks.filter((_, j) => j !== i))} aria-label={`Remove task ${i + 1}`}><X className="size-3.5" /></Button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <SimpleSelect className="h-8" value={t.assignee_id} allowNone="Unassigned" onChange={(v) => set(i, { assignee_id: v })} options={employees.map((e) => ({ value: e.id, label: e.full_name }))} />
            <SimpleSelect className="h-8" value={t.priority} onChange={(v) => set(i, { priority: v as Priority })} options={PRIORITIES.map((p) => ({ value: p.value, label: `${p.label} priority` }))} />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">Due in <Input className="h-8 w-16" type="number" min={0} value={t.due_days ?? ""} onChange={(e) => set(i, { due_days: num(e.target.value) })} aria-label={`Task ${i + 1} due in days`} /> days</label>
          </div>
        </div>
      ))}
      <Button type="button" size="xs" variant="ghost" className="justify-self-start" disabled={tasks.length >= 20} onClick={() => onChange([...tasks, newTask()])}><Plus className="size-3.5" /> Add task</Button>
    </div>
  );
}

function ActionFields({ action, onChange }: { action: AutomationAction; onChange: (a: AutomationAction) => void }) {
  switch (action.type) {
    case "create_project":
      return (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_130px]">
          <Field label="Project name"><Input value={action.name} onChange={(e) => onChange({ ...action, name: e.target.value })} /></Field>
          <Field label="Due in (days)"><Input type="number" min={0} value={action.due_days ?? ""} placeholder="No date" onChange={(e) => onChange({ ...action, due_days: num(e.target.value) })} /></Field>
        </div>
      );
    case "create_tasks":
      return <TasksEditor tasks={action.tasks} onChange={(tasks) => onChange({ ...action, tasks })} />;
    case "create_invoice":
      return (
        <div className="grid gap-2">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Share of the deal's value (%)"><Input type="number" min={1} max={100} value={action.percent || ""} onChange={(e) => onChange({ ...action, percent: Number(e.target.value) })} /></Field>
            <Field label="Payment due in (days)"><Input type="number" min={0} value={action.due_days} onChange={(e) => onChange({ ...action, due_days: Number(e.target.value) })} /></Field>
          </div>
          <p className="text-xs text-muted-foreground">Always saved as a draft, without tax. You review it before it goes to anyone.</p>
        </div>
      );
    case "update_client":
      return <Field label="New status"><SimpleSelect value={action.status} onChange={(v) => onChange({ ...action, status: v as ClientStatus })} options={CLIENT_STATUSES} /></Field>;
    case "notify":
      return <Field label="Message"><Input value={action.message} onChange={(e) => onChange({ ...action, message: e.target.value })} placeholder="e.g. {client} is ready for a call" /></Field>;
  }
}

export interface EditorTarget { id?: string; draft: AutomationDraft }

/** Mount with a new key for each target: the form starts from `target.draft` and owns its state after that. */
export function AutomationEditor({ target, onClose }: { target: EditorTarget; onClose: () => void }) {
  const store = useStore();
  const stages = usePipelineStages();
  const [v, setV] = React.useState<AutomationDraft>(target.draft);
  const [error, setError] = React.useState("");
  const trigger = TRIGGERS.find((t) => t.value === v.trigger_type)!;
  const allowed = actionsFor(v.trigger_type);
  const setAction = (i: number, a: AutomationAction) => setV({ ...v, actions: v.actions.map((x, j) => (j === i ? a : x)) });
  const stageOptions = v.trigger_config.stage && !stages.includes(v.trigger_config.stage) ? [...stages, v.trigger_config.stage] : stages;

  const { pending, run } = useSubmit(async () => {
    const row = { name: v.name.trim(), trigger_type: v.trigger_type, trigger_config: v.trigger_config, actions: v.actions };
    if (target.id) await store.update("automations", target.id, row);
    else await store.insert("automations", { ...row, enabled: true });
  }, target.id ? "Automation saved" : "Automation is on");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = validateAutomation(v);
    if (problem) return setError(problem);
    if (await run(undefined)) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{target.id ? "Edit automation" : "New automation"}</DialogTitle>
          <DialogDescription>Choose what starts it and what OwnerOS does next.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid min-w-0 gap-5">
          <Field label="Name"><Input value={v.name} maxLength={120} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Kick off won deals" /></Field>

          <div className="grid gap-3 rounded-xl border p-4">
            <div className="text-[13px] font-semibold">When this happens</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <SimpleSelect value={v.trigger_type} onChange={(t) => { setV({ ...v, trigger_type: t as AutomationTrigger, trigger_config: {} }); setError(""); }} options={TRIGGERS.map((t) => ({ value: t.value, label: t.label }))} />
              {v.trigger_type === "deal_stage" && <SimpleSelect key="stage" value={v.trigger_config.stage} placeholder="Choose a stage" onChange={(s) => setV({ ...v, trigger_config: { stage: s! } })} options={stageOptions.map((s) => ({ value: s, label: s }))} />}
              {v.trigger_type === "client_status" && <SimpleSelect key="status" value={v.trigger_config.status} placeholder="Choose a status" onChange={(s) => setV({ ...v, trigger_config: { status: s as ClientStatus } })} options={CLIENT_STATUSES} />}
            </div>
          </div>

          <div className="grid min-w-0 gap-3">
            <div>
              <div className="text-[13px] font-semibold">Do this</div>
              <p className="mt-0.5 text-xs text-muted-foreground">Steps run in order. These words are filled in for you: {[...trigger.vars, ...(v.actions.some((a) => a.type === "create_project") && !trigger.vars.includes("project") ? ["project"] : [])].map((x) => <code key={x} className="mr-1 rounded bg-secondary px-1 py-0.5 text-[11px]">{`{${x}}`}</code>)}</p>
            </div>
            {v.actions.map((a, i) => (
              <div key={i} className="grid min-w-0 gap-3 rounded-xl border p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[13px] font-medium">{i + 1}. {ACTION_LABEL[a.type]}</div>
                  <Button type="button" size="icon-sm" variant="ghost" onClick={() => setV({ ...v, actions: v.actions.filter((_, j) => j !== i) })} aria-label={`Remove step ${i + 1}`}><Trash2 className="size-3.5" /></Button>
                </div>
                <ActionFields action={a} onChange={(x) => setAction(i, x)} />
              </div>
            ))}
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button type="button" size="sm" variant="outline" className="justify-self-start" disabled={v.actions.length >= 10}><Plus className="size-3.5" /> Add step</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {allowed.map((t) => <DropdownMenuItem key={t} onClick={() => setV({ ...v, actions: [...v.actions, newAction(t, v.trigger_type)] })}>{ACTION_LABEL[t]}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={pending}>{target.id ? "Save" : "Save and turn on"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
