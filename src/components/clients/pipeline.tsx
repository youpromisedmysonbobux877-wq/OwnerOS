"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { Plus, Settings2, GripVertical, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Field } from "@/components/app/primitives";
import { SimpleSelect, useSubmit } from "@/components/forms/form-utils";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { DEAL_STAGES, type Deal } from "@/lib/types";
import { formatMoney, cn } from "@/lib/utils";

export function usePipelineStages() {
  const { business } = useSession();
  const custom = business?.settings.pipeline_stages;
  // Same array between renders: the forms below reset whenever it changes, which used to wipe what was typed.
  return React.useMemo<string[]>(() => (custom?.length ? custom : [...DEAL_STAGES]), [custom]);
}

function DealForm({ open, onOpenChange, deal, stage }: { open: boolean; onOpenChange: (o: boolean) => void; deal?: Deal | null; stage?: string }) {
  const store = useStore();
  const clients = useTable("clients").data;
  const stages = usePipelineStages();
  const [v, setV] = React.useState<Partial<Deal>>({});
  const [err, setErr] = React.useState("");
  React.useEffect(() => { if (open) { setV(deal ?? { stage: stage ?? stages[0], value: 0 }); setErr(""); } }, [open, deal, stage, stages]);
  const set = (k: keyof Deal, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const { pending, run } = useSubmit(async () => {
    const p = { title: v.title!.trim(), client_id: v.client_id ?? null, value: Number(v.value) || 0, stage: v.stage!, expected_close: v.expected_close || null, next_action: v.next_action || null };
    if (deal) await store.update("deals", deal.id, p);
    else await store.insert("deals", { ...p, position: 0 });
  }, deal ? "Deal updated" : "Deal added");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{deal ? "Edit deal" : "New deal"}</DialogTitle><DialogDescription>Track value, timing, and the next step.</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); if (!v.title?.trim()) return setErr("Name the deal."); if (await run(undefined)) onOpenChange(false); }}>
          <Field label="Deal name"><Input value={v.title ?? ""} onChange={(e) => set("title", e.target.value)} autoFocus /></Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Client / lead"><SimpleSelect value={v.client_id} allowNone="None" onChange={(c) => set("client_id", c)} options={clients.map((c) => ({ value: c.id, label: c.company ?? c.name }))} /></Field>
            <Field label="Stage"><SimpleSelect value={v.stage} onChange={(c) => set("stage", c)} options={stages.map((s) => ({ value: s, label: s }))} /></Field>
            <Field label="Deal value"><Input type="number" min={0} value={v.value ?? ""} onChange={(e) => set("value", e.target.value)} /></Field>
            <Field label="Expected close"><Input type="date" value={v.expected_close ?? ""} onChange={(e) => set("expected_close", e.target.value)} /></Field>
          </div>
          <Field label="Next action"><Input value={v.next_action ?? ""} onChange={(e) => set("next_action", e.target.value)} placeholder="e.g. Send revised proposal" /></Field>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter>
            {deal && <ConfirmDialog trigger={<Button type="button" variant="ghost" className="mr-auto text-destructive"><Trash2 className="size-3.5" /> Delete</Button>} title="Delete this deal?" destructive confirmLabel="Delete" onConfirm={async () => { await store.remove("deals", deal.id); onOpenChange(false); toast.success("Deal deleted"); }} />}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StagesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { business, updateBusiness } = useSession();
  const stages = usePipelineStages();
  const [list, setList] = React.useState<string[]>(stages);
  React.useEffect(() => { if (open) setList(stages); }, [open, stages]);
  const move = (i: number, d: number) => { const l = [...list]; const j = i + d; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; setList(l); };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>Pipeline stages</DialogTitle><DialogDescription>Rename, reorder, add, or remove stages. Deals in a removed stage move to the first stage.</DialogDescription></DialogHeader>
        <div className="space-y-1.5">
          {list.map((s, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <GripVertical className="size-4 text-muted-foreground" />
              <Input value={s} onChange={(e) => setList(list.map((x, j) => (j === i ? e.target.value : x)))} className="h-8" />
              <Button size="icon-sm" variant="ghost" onClick={() => move(i, -1)} aria-label="Up"><ArrowUp className="size-3.5" /></Button>
              <Button size="icon-sm" variant="ghost" onClick={() => move(i, 1)} aria-label="Down"><ArrowDown className="size-3.5" /></Button>
              <Button size="icon-sm" variant="ghost" onClick={() => setList(list.filter((_, j) => j !== i))} disabled={list.length <= 2} aria-label="Remove"><Trash2 className="size-3.5" /></Button>
            </div>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setList([...list, "New stage"])}><Plus className="size-3.5" /> Add stage</Button>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={async () => { const clean = list.map((s) => s.trim()).filter(Boolean); await updateBusiness({ settings: { ...business!.settings, pipeline_stages: clean } }); toast.success("Stages saved"); onOpenChange(false); }}>Save stages</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Pipeline({ onOpenClient }: { onOpenClient: (id: string) => void }) {
  const store = useStore();
  const { business, role } = useSession();
  const deals = useTable("deals").data;
  const clients = useTable("clients").data;
  const stages = usePipelineStages();
  const [editing, setEditing] = React.useState<Deal | null>(null);
  const [creating, setCreating] = React.useState<string | null>(null);
  const [stagesOpen, setStagesOpen] = React.useState(false);
  const [dragId, setDragId] = React.useState<string | null>(null);
  const [over, setOver] = React.useState<string | null>(null);
  const cur = business?.currency;
  const openValue = deals.filter((d) => !["Completed", "Lost Opportunity", "Active Client"].includes(d.stage)).reduce((s, d) => s + d.value, 0);
  const byStage = (s: string) => deals.filter((d) => (stages.includes(d.stage) ? d.stage : stages[0]) === s);

  const drop = async (stage: string) => {
    if (!dragId) return;
    const d = deals.find((x) => x.id === dragId);
    setDragId(null);
    setOver(null);
    if (!d || d.stage === stage) return;
    await store.update("deals", d.id, { stage });
    if (stage === "Active Client" && d.client_id) await store.update("clients", d.client_id, { status: "active" });
    toast.success(`Moved to ${stage}`);
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13px] text-muted-foreground">{deals.length} deals · <span className="font-medium text-foreground">{formatMoney(openValue, cur)}</span> open pipeline value</div>
        <div className="flex gap-2">
          {role === "owner" && <Button size="sm" variant="outline" onClick={() => setStagesOpen(true)}><Settings2 className="size-3.5" /> Stages</Button>}
          <Button size="sm" onClick={() => setCreating(stages[0])}><Plus className="size-3.5" /> New deal</Button>
        </div>
      </div>
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-4 scrollbar-thin sm:mx-0 sm:px-0">
        {stages.map((s) => {
          const list = byStage(s);
          const total = list.reduce((a, d) => a + d.value, 0);
          return (
            <div
              key={s}
              onDragOver={(e) => { e.preventDefault(); setOver(s); }}
              onDragLeave={() => setOver((o) => (o === s ? null : o))}
              onDrop={() => drop(s)}
              className={cn("flex w-64 shrink-0 flex-col rounded-xl border bg-muted/40 transition-colors", over === s && "border-brand bg-brand-soft/40")}
            >
              <div className="flex items-center justify-between px-3 pt-3 pb-2">
                <div className="text-[12.5px] font-semibold">{s} <span className="ml-1 font-normal text-muted-foreground">{list.length}</span></div>
                <span className="text-[11px] tabular text-muted-foreground">{formatMoney(total, cur, true)}</span>
              </div>
              <div className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-2">
                {list.map((d) => {
                  const c = clients.find((x) => x.id === d.client_id);
                  return (
                    <div
                      key={d.id}
                      draggable
                      onDragStart={() => setDragId(d.id)}
                      onDragEnd={() => setDragId(null)}
                      onClick={() => setEditing(d)}
                      className={cn("cursor-grab surface rounded-lg border p-3 surface-interactive active:cursor-grabbing", dragId === d.id && "opacity-50")}
                    >
                      <div className="text-[13px] font-medium leading-snug">{d.title}</div>
                      {c && <button onClick={(e) => { e.stopPropagation(); onOpenClient(c.id); }} className="mt-0.5 text-xs text-muted-foreground hover:underline">{c.company ?? c.name}</button>}
                      <div className="mt-2 flex items-center justify-between text-xs">
                        <span className="font-semibold tabular">{formatMoney(d.value, cur)}</span>
                        {d.expected_close && <span className="text-muted-foreground">{format(parseISO(d.expected_close), "MMM d")}</span>}
                      </div>
                      {d.next_action && d.next_action !== "—" && <div className="mt-1.5 truncate border-t pt-1.5 text-[11px] text-muted-foreground">Next: {d.next_action}</div>}
                    </div>
                  );
                })}
                <button onClick={() => setCreating(s)} className="flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs text-muted-foreground hover:bg-card hover:text-foreground">
                  <Plus className="size-3" /> Add
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">Drag cards between stages, or open a card to change its stage.</p>
      <DealForm open={!!editing || !!creating} onOpenChange={(o) => { if (!o) { setEditing(null); setCreating(null); } }} deal={editing} stage={creating ?? undefined} />
      <StagesDialog open={stagesOpen} onOpenChange={setStagesOpen} />
    </div>
  );
}
