"use client";
import * as React from "react";
import { formatDistanceToNow } from "date-fns";
import { CheckCircle2, ExternalLink, KeyRound, Lock, RefreshCw, ShieldCheck, Unplug, AlertTriangle, Info } from "lucide-react";
import { toast } from "sonner";
import { SectionCard, Field, Spinner } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { SimpleSelect } from "@/components/forms/form-utils";
import { BrandLogo } from "./brand-logo";
import { useSession } from "@/lib/session";
import { useStore, useTable } from "@/lib/data/store";
import { useApi } from "@/lib/api-client";
import { AI_CHOICE_LABEL, AI_PROVIDERS, AI_TASKS, SHARE_AREAS, shareDefaults, type AiChoice, type AiProviderDef } from "@/lib/ai/providers";
import type { AiPreferences, AiProviderConnection } from "@/lib/types";

const money = (n: number) => (n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`);

/** This person's AI preferences, with safe defaults when none are saved yet. */
export function useAiPreferences() {
  const store = useStore();
  const { profile } = useSession();
  const { data } = useTable("ai_preferences");
  const row = data.find((p) => !profile || p.user_id === profile.id) ?? null;
  const prefs = {
    default_provider: (row?.default_provider ?? "owneros") as AiChoice,
    task_providers: row?.task_providers ?? {},
    shared_data: { ...shareDefaults(), ...(row?.shared_data ?? {}) } as Record<string, boolean>,
  };
  const save = React.useCallback(async (patch: Partial<Pick<AiPreferences, "default_provider" | "task_providers" | "shared_data">>) => {
    if (row) await store.update("ai_preferences", row.id, { ...patch, updated_at: new Date().toISOString() });
    else await store.insert("ai_preferences", { user_id: profile?.id ?? "", default_provider: "owneros", task_providers: {}, shared_data: shareDefaults(), ...patch });
  }, [row, store, profile?.id]);
  return { prefs, save };
}

/** Connected provider rows for this person. */
export function useAiConnections() {
  const { profile } = useSession();
  const { data } = useTable("ai_provider_connections");
  return data.filter((c) => (!profile || c.user_id === profile.id) && c.status !== "disconnected");
}

function useMonthUsage() {
  const { data } = useTable("ai_usage");
  const { profile } = useSession();
  return React.useMemo(() => {
    const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
    const out: Record<string, { requests: number; tokens: number; cost: number; errors: number; unpriced: boolean }> = {};
    for (const u of data) {
      if (profile && u.user_id !== profile.id) continue;
      if (new Date(u.created_at) < start) continue;
      const o = (out[u.provider] ??= { requests: 0, tokens: 0, cost: 0, errors: 0, unpriced: false });
      if (u.status === "ok") { o.requests++; o.tokens += u.input_tokens + u.output_tokens; if (u.cost_usd == null) o.unpriced = true; else o.cost += Number(u.cost_usd); }
      else o.errors++;
    }
    return out;
  }, [data, profile]);
}

function ProviderCard({ def, conn, usage }: { def: AiProviderDef; conn?: AiProviderConnection; usage?: ReturnType<typeof useMonthUsage>[string] }) {
  const { mode } = useSession();
  const api = useApi();
  const store = useStore();
  const [open, setOpen] = React.useState(false);
  const [key, setKey] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [limit, setLimit] = React.useState<string>(conn?.monthly_limit_usd != null ? String(conn.monthly_limit_usd) : "");
  React.useEffect(() => setLimit(conn?.monthly_limit_usd != null ? String(conn.monthly_limit_usd) : ""), [conn?.monthly_limit_usd]);
  const connected = conn?.status === "connected";
  const invalid = conn?.status === "invalid" || conn?.status === "error";
  const models = ((conn?.models?.length ? conn.models : def.models) as { id: string; name?: string }[]).map((m) => ({ value: m.id, label: def.models.find((k) => k.id === m.id)?.label ?? m.name ?? m.id }));

  const call = async (label: string, method: string, body?: unknown) => {
    setBusy(label); setError(null);
    try {
      const r = await api<{ connection?: AiProviderConnection }>(`/api/ai/providers/${def.id}`, { method, body: body ?? {} });
      if (!r.ok) { setError(r.body.missing?.length ? `${r.body.error} Missing: ${r.body.missing.join(", ")}.` : r.body.error ?? "Something went wrong."); return false; }
      await store.refresh("ai_provider_connections");
      return true;
    } finally { setBusy(null); }
  };

  const connect = async () => {
    if (await call("connect", "POST", { apiKey: key.trim() })) { setKey(""); setOpen(false); toast.success(`${def.product} connected. The key was verified and stored encrypted.`); }
  };

  return (
    <div className="flex flex-col gap-3 surface rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <BrandLogo id={def.id} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[14px] font-semibold">{def.product}</span>
            <span className="text-xs text-muted-foreground">by {def.vendor}</span>
            {connected ? <Badge variant="success">Connected</Badge> : invalid ? <Badge variant="danger">Key rejected</Badge> : <Badge variant="outline">Not connected</Badge>}
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{def.description}</p>
        </div>
      </div>

      {conn && (
        <div className="grid gap-2 rounded-lg bg-secondary/50 px-3 py-2.5 text-[12.5px]">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            <span className="inline-flex items-center gap-1"><Lock className="size-3" /> Key ••••{conn.key_hint}</span>
            {Object.entries(conn.account_info ?? {}).map(([k, v]) => <span key={k} className="capitalize">{k.replace("_", " ")}: <span className="font-mono text-foreground/80 normal-case">{v}</span></span>)}
            {conn.last_verified_at && <span>Checked {formatDistanceToNow(new Date(conn.last_verified_at), { addSuffix: true })}</span>}
          </div>
          {invalid && conn.last_error && <div className="flex items-start gap-1.5 text-destructive"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{conn.last_error}</div>}
          <div className="text-muted-foreground">
            This month through OwnerOS: <span className="font-medium text-foreground">{usage?.requests ?? 0} requests</span> · {(usage?.tokens ?? 0).toLocaleString()} tokens · est. <span className="font-medium text-foreground">{money(usage?.cost ?? 0)}</span>
            {usage?.unpriced && " (some models have no published price, so they aren't in the estimate)"}
            {usage?.errors ? ` · ${usage.errors} failed` : ""}
          </div>
        </div>
      )}

      {connected && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={`Preferred model (${conn!.models.length || def.models.length} available)`}>
            <SimpleSelect value={conn!.default_model} options={models} onChange={async (v) => { if (v && (await call("model", "PATCH", { default_model: v }))) toast.success("Preferred model saved"); }} />
          </Field>
          <Field label="Monthly limit in OwnerOS (USD)" hint="OwnerOS stops sending requests once its estimate reaches this. Set a hard cap at the provider too.">
            <div className="flex gap-2">
              <Input inputMode="decimal" placeholder="No limit" value={limit} onChange={(e) => setLimit(e.target.value.replace(/[^\d.]/g, ""))} />
              <Button size="sm" variant="outline" disabled={busy === "limit" || limit === (conn!.monthly_limit_usd != null ? String(conn!.monthly_limit_usd) : "")} onClick={async () => { if (await call("limit", "PATCH", { monthly_limit_usd: limit === "" ? null : Number(limit) })) toast.success(limit ? `Limit set to $${Number(limit).toFixed(2)} a month` : "Limit removed"); }}>Save</Button>
            </div>
          </Field>
        </div>
      )}

      {error && <p className="text-[12.5px] text-destructive">{error}</p>}

      <div className="mt-auto flex flex-wrap gap-2">
        {conn ? (
          <>
            <Button size="xs" variant="outline" onClick={() => setOpen(true)}><KeyRound className="size-3" /> {invalid ? "Replace key" : "Update key"}</Button>
            <Button size="xs" variant="outline" disabled={!!busy} onClick={async () => { if (await call("verify", "PUT")) toast.success("Key checked. Model list refreshed."); }}>{busy === "verify" ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />} Re-check</Button>
            <ConfirmDialog trigger={<Button size="xs" variant="ghost"><Unplug className="size-3" /> Disconnect</Button>} title={`Disconnect ${def.product}?`} description={`OwnerOS deletes the stored key right away. To make sure it can't be used anywhere, also revoke it in your ${def.vendor} console.`} confirmLabel="Disconnect" destructive onConfirm={async () => { if (await call("disconnect", "DELETE")) toast.success(`${def.product} disconnected. The stored key was deleted.`); }} />
          </>
        ) : (
          <Button size="xs" onClick={() => setOpen(true)}><KeyRound className="size-3" /> Connect</Button>
        )}
        <Button size="xs" variant="ghost" asChild><a href={def.limitsUrl} target="_blank" rel="noreferrer">Usage & limits at {def.vendor} <ExternalLink className="size-3" /></a></Button>
      </div>

      <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setKey(""); setError(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Connect {def.product}</DialogTitle>
            <DialogDescription>{def.vendor} doesn&apos;t offer account sign-in for other apps, so this connection uses an API key from your {def.vendor} developer account.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 text-[13px]">
            <div className="flex gap-2 rounded-lg border border-warning/30 bg-warning-soft px-3 py-2 text-[12.5px] text-warning"><Info className="mt-0.5 size-3.5 shrink-0" />{def.billingNote}</div>
            <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground">
              <li>Open the <a className="text-brand underline-offset-2 hover:underline" href={def.consoleUrl} target="_blank" rel="noreferrer">{def.vendor} API keys page</a> and create a key just for OwnerOS.</li>
              <li>Make sure billing is set up at <a className="text-brand underline-offset-2 hover:underline" href={def.billingUrl} target="_blank" rel="noreferrer">{def.vendor} billing</a>. Usage is charged there, not by OwnerOS.</li>
              <li>Paste the key below. OwnerOS checks it with {def.vendor}, then stores it encrypted on the server. It&apos;s never shown again or sent to your browser.</li>
            </ol>
            {mode === "demo" ? (
              <p className="rounded-lg bg-secondary px-3 py-2 text-[12.5px] text-muted-foreground">This is the demo workspace, so keys can&apos;t be stored. Create an account to connect {def.product}.</p>
            ) : (
              <Field label={def.keyLabel} error={error ?? undefined}>
                <Input type="password" autoComplete="off" spellCheck={false} placeholder={def.keyPlaceholder} value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && key.trim()) void connect(); }} />
              </Field>
            )}
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="size-3.5 text-success" /> OwnerOS never asks for your {def.vendor} account password.</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            {mode !== "demo" && <Button disabled={!key.trim() || busy === "connect"} onClick={connect}>{busy === "connect" ? <><Spinner className="size-3.5" /> Checking key…</> : "Verify and connect"}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function AiProviders() {
  const conns = useAiConnections();
  const usage = useMonthUsage();
  const { prefs, save } = useAiPreferences();
  const connected = conns.filter((c) => c.status === "connected").map((c) => c.provider);
  const choices: { value: string; label: string }[] = [{ value: "owneros", label: "OwnerOS AI (built in)" }, ...AI_PROVIDERS.filter((p) => connected.includes(p.id)).map((p) => ({ value: p.id, label: `${p.product} (${p.vendor})` }))];

  return (
    <div className="grid gap-5">
      <div className="flex items-start gap-3 surface rounded-xl border px-4 py-3 text-[13px]">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
        <p className="text-muted-foreground">
          Use your own ChatGPT, Claude or Grok API access inside OwnerOS. Each connection is <span className="font-medium text-foreground">yours alone</span>: keys are encrypted on the server, requests are made from the server, and usage is billed by the provider to your account. Consumer subscriptions don&apos;t include API access.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        {AI_PROVIDERS.map((p) => <ProviderCard key={p.id} def={p} conn={conns.find((c) => c.provider === p.id)} usage={usage[p.id]} />)}
      </div>
      <p className="text-xs text-muted-foreground">More providers can be added later without changing how OwnerOS AI works.</p>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="Which AI handles what" description="Switch any time from the selector in OwnerOS AI. These are your own defaults.">
          <div className="grid gap-3">
            <Field label="Default AI">
              <SimpleSelect value={choices.some((c) => c.value === prefs.default_provider) ? prefs.default_provider : "owneros"} options={choices} onChange={async (v) => { await save({ default_provider: v ?? "owneros" }); toast.success(`Default AI: ${AI_CHOICE_LABEL[(v ?? "owneros") as AiChoice]}`); }} />
            </Field>
            {AI_TASKS.map((t) => (
              <Field key={t.id} label={t.label} hint={t.desc}>
                <SimpleSelect value={prefs.task_providers[t.id] && choices.some((c) => c.value === prefs.task_providers[t.id]) ? prefs.task_providers[t.id] : null} allowNone="Use my default" options={choices}
                  onChange={async (v) => { const next = { ...prefs.task_providers }; if (v) next[t.id] = v; else delete next[t.id]; await save({ task_providers: next }); toast.success("Saved"); }} />
              </Field>
            ))}
          </div>
        </SectionCard>

        <SectionCard title="Data sharing with external AI" description="What ChatGPT, Claude or Grok may read when you use them. OwnerOS AI keeps its usual access. Your role's permissions always apply on top.">
          <div className="divide-y">
            {SHARE_AREAS.map((a) => (
              <label key={a.id} className="flex items-center gap-3 py-2 text-[13px]">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">{a.label} {a.sensitive && <Badge variant="outline" className="ml-1 h-4 px-1.5 text-[10px]">Sensitive</Badge>}</div>
                  <div className="text-xs text-muted-foreground">{a.desc}</div>
                </div>
                <Switch checked={!!prefs.shared_data[a.id]} onCheckedChange={async (v) => { await save({ shared_data: { ...prefs.shared_data, [a.id]: v } }); }} aria-label={`Share ${a.label}`} />
              </label>
            ))}
          </div>
          <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground"><CheckCircle2 className="mt-0.5 size-3.5 shrink-0" /> Only the data a question needs is sent, through tools the AI calls. Each answer shows what it read.</p>
        </SectionCard>
      </div>
    </div>
  );
}
