"use client";
import * as React from "react";
import Link from "next/link";
import { formatDistanceToNow, parseISO } from "date-fns";
import { ArrowRight, Pencil, Plus, RotateCcw, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DemoTag, EmptyState, ErrorState, LoadingBlock, PageHeader, SectionCard } from "@/components/app/primitives";
import { usePipelineStages } from "@/components/clients/pipeline";
import { useStore, useTable } from "@/lib/data/store";
import { RECIPES, describeAction, describeTrigger, wonStage, type AutomationDraft } from "@/lib/automations";
import type { Automation, AutomationResult, AutomationRun } from "@/lib/types";
import { AutomationEditor, type EditorTarget } from "./automation-editor";

const RESULT_LINK: Partial<Record<AutomationResult["type"], (id: string) => string>> = {
  project: () => "/tasks?view=projects",
  task: (id) => `/tasks?task=${id}`,
  invoice: () => "/financials?tab=invoices",
  client: (id) => `/clients?client=${id}`,
};

function Steps({ a }: { a: Pick<Automation, "trigger_type" | "trigger_config" | "actions"> }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span>{describeTrigger(a)}</span>
      <ArrowRight className="size-3" />
      {a.actions.map((x, i) => <Badge key={i} variant="outline">{describeAction(x)}</Badge>)}
    </div>
  );
}

function RunRow({ run, name }: { run: AutomationRun; name: string }) {
  const store = useStore();
  const [busy, setBusy] = React.useState(false);
  const retry = async () => {
    setBusy(true);
    try { await store.retryAutomation(run.id); toast.success("Ran again. See the latest result below."); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-2 py-3 text-[13px] sm:flex-row sm:items-start">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{run.record_label}</span>
          {run.status === "failed" && <Badge variant="danger">Didn&apos;t finish</Badge>}
          {run.status === "skipped" && <Badge variant="warning">Nothing to do</Badge>}
        </div>
        <div className="text-xs text-muted-foreground">{name} · {formatDistanceToNow(parseISO(run.created_at), { addSuffix: true })}</div>
        {run.error && <p className="mt-1 text-xs text-destructive">Nothing was created. Reason: {run.error}</p>}
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {run.results.map((r, i) => {
            const link = r.id && RESULT_LINK[r.type]?.(r.id);
            return link ? <Link key={i} href={link} className="text-brand hover:underline">{r.label}</Link> : <span key={i} className="text-muted-foreground">{r.label}</span>;
          })}
        </div>
      </div>
      {run.status !== "done" && <Button size="xs" variant="outline" disabled={busy} onClick={retry}><RotateCcw className="size-3" /> Try again</Button>}
    </div>
  );
}

export function AutomationsPanel() {
  const store = useStore();
  const stages = usePipelineStages();
  const { data: automations, loading, error, reload } = useTable("automations");
  const runs = useTable("automation_runs").data;
  const [editing, setEditing] = React.useState<EditorTarget | null>(null);
  const [busy, setBusy] = React.useState(false);
  const list = [...automations].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const history = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30);
  const nameOf = (id: string) => automations.find((a) => a.id === id)?.name ?? "Automation";
  const unused = RECIPES.filter((r) => !automations.some((a) => a.name === r.name));

  const guard = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); toast.success(done); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  const fromRecipe = (r: AutomationDraft): AutomationDraft => {
    const stage = wonStage(stages);
    return { name: r.name, trigger_type: r.trigger_type, trigger_config: r.trigger_type === "deal_stage" && stage ? { stage } : { ...r.trigger_config }, actions: structuredClone(r.actions) };
  };
  const turnOn = (r: AutomationDraft) => {
    const draft = fromRecipe(r);
    // Custom pipelines may not have an obvious "won" stage: let the owner pick it.
    if (draft.trigger_type === "deal_stage" && !draft.trigger_config.stage) return setEditing({ draft });
    void guard(() => store.insert("automations", { ...draft, enabled: true }), `“${draft.name}” is on`);
  };
  const blank = () => setEditing({ draft: { name: "", trigger_type: "deal_stage", trigger_config: {}, actions: [] } });

  return (
    <>
      <PageHeader
        title={<span className="inline-flex items-center gap-2">Automations <DemoTag /></span>}
        description="Let OwnerOS do the routine steps for you. Automations only create records here: they never send email or move money, and invoices always start as drafts."
        actions={<Button onClick={blank} disabled={!!error}><Plus className="size-4" /> New automation</Button>}
      />
      {error ? <ErrorState message={`Automations couldn't be loaded. If this is a new install, run migration 0009_automations.sql in Supabase. (${error})`} onRetry={reload} /> : loading ? <LoadingBlock /> : (
        <div className="grid gap-5">
          <SectionCard title="Your automations" contentClassName="px-0 pb-1">
            {list.length === 0 ? <div className="px-5 pb-4"><EmptyState icon={Zap} title="Nothing automated yet" description="Turn on one of the ideas below, or build your own." /></div> : (
              <div className="divide-y">
                {list.map((a) => {
                  const last = runs.filter((r) => r.automation_id === a.id).map((r) => r.created_at).sort().at(-1);
                  const missingStage = a.trigger_type === "deal_stage" && !stages.includes(a.trigger_config.stage ?? "");
                  return (
                    <div key={a.id} className="flex items-start gap-3 px-5 py-3.5">
                      <Switch className="mt-0.5" checked={a.enabled} aria-label={`${a.name} on or off`} onCheckedChange={(enabled) => guard(() => store.update("automations", a.id, { enabled }), enabled ? `“${a.name}” is on` : `“${a.name}” is off`)} />
                      <div className="grid min-w-0 flex-1 gap-1.5">
                        <div className="text-[13.5px] font-medium">{a.name}</div>
                        <Steps a={a} />
                        {missingStage && <p className="text-xs text-warning">Your pipeline no longer has the stage “{a.trigger_config.stage}”, so this can&apos;t start. Edit it to pick another.</p>}
                        <div className="text-xs text-muted-foreground">{last ? `Last ran ${formatDistanceToNow(parseISO(last), { addSuffix: true })}` : "Hasn't run yet"}</div>
                      </div>
                      <Button size="icon-sm" variant="ghost" aria-label={`Edit ${a.name}`} onClick={() => setEditing({ id: a.id, draft: { name: a.name, trigger_type: a.trigger_type, trigger_config: a.trigger_config, actions: a.actions } })}><Pencil className="size-3.5" /></Button>
                      <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label={`Delete ${a.name}`}><Trash2 className="size-3.5" /></Button>} title={`Delete “${a.name}”?`} description="Its history is deleted too. Projects, tasks and invoices it already created stay." destructive confirmLabel="Delete" onConfirm={() => guard(() => store.remove("automations", a.id), "Automation deleted")} />
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {unused.length > 0 && (
            <section>
              <h2 className="mb-3 text-[14px] font-semibold tracking-[-0.015em]">Ideas to start with</h2>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {unused.map((r) => (
                  <Card key={r.name} className="flex flex-col gap-3 p-4">
                    <div className="flex-1">
                      <div className="text-[13.5px] font-medium">{r.name}</div>
                      <p className="mt-1 text-[13px] text-muted-foreground">{r.description}</p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" disabled={busy} onClick={() => turnOn(r)}>Turn on</Button>
                      <Button size="sm" variant="outline" onClick={() => setEditing({ draft: fromRecipe(r) })}>Customize</Button>
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}

          <SectionCard title="History" description="Each automation runs once per deal, client, project, invoice or person. Bulk imports don't start automations, and automations don't start each other.">
            {history.length === 0 ? <p className="text-[13px] text-muted-foreground">Results appear here after an automation runs.</p> : <div className="divide-y">{history.map((r) => <RunRow key={r.id} run={r} name={nameOf(r.automation_id)} />)}</div>}
          </SectionCard>
        </div>
      )}
      {editing && <AutomationEditor key={editing.id ?? "new"} target={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
