"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { format, formatDistanceToNow } from "date-fns";
import { AlertTriangle, CalendarDays, ExternalLink, Eye, FileText, History, KeyRound, Link2, MessagesSquare, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { EmptyState, Spinner } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { BrandLogo } from "./brand-logo";
import { AiProviders, useAiConnections } from "./ai-providers";
import { useSession } from "@/lib/session";
import { useStore, useTable } from "@/lib/data/store";
import { FINANCE_TABLES, isFinance, useBankLink } from "@/lib/bank-link";
import { useApi } from "@/lib/api-client";
import { HUB_CATEGORIES, INTEGRATIONS, type HubCategory, type IntegrationDef } from "@/lib/integrations";
import { AI_PROVIDERS } from "@/lib/ai/providers";
import { cn } from "@/lib/utils";
import type { Integration, IntegrationItem } from "@/lib/types";

const defOf = (id: string) => INTEGRATIONS.find((d) => d.id === id);
const ago = (iso?: string | null) => (iso ? formatDistanceToNow(new Date(iso), { addSuffix: true }) : null);
const live = (r: Integration) => r.status !== "disconnected";

function AvailabilityBadge({ d }: { d: IntegrationDef }) {
  if (d.availability === "planned") return <Badge variant="outline">Planned</Badge>;
  if (d.availability === "connect_only") return <Badge variant="warning" title="The connection works, but OwnerOS doesn't import this service's data yet.">Connects · sync not built yet</Badge>;
  return null;
}

function StatusBadge({ row }: { row: Integration }) {
  if (row.status === "expired") return <Badge variant="danger">Reconnect needed</Badge>;
  if (row.status === "error" || row.sync_status === "error") return <Badge variant="warning">Sync error</Badge>;
  if (row.sync_status === "running") return <Badge variant="brand">Syncing…</Badge>;
  if (row.status === "connected") return <Badge variant="success">Connected</Badge>;
  return <Badge variant="outline">{row.status}</Badge>;
}

/** Starts the provider's official OAuth sign-in. */
function useConnect() {
  const { mode } = useSession();
  const api = useApi();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [setup, setSetup] = React.useState<IntegrationDef | null>(null);
  const openBank = useBankLink();
  const connect = async (d: IntegrationDef, row?: Integration) => {
    if (mode === "demo") { setSetup(d); return; }
    setBusy(d.id);
    try {
      if (d.auth === "link") { if ((await openBank(row?.id)).missing) setSetup(d); return; }
      const r = await api<{ url?: string }>(`/api/integrations/${d.id}/connect`, { body: { returnTo: "hub" } });
      if (r.ok && r.body.url) { window.location.href = r.body.url; return; }
      if (r.body.missing?.length) { setSetup(d); toast.error(`${d.name} isn't configured on the server yet.`); }
      else toast.error(r.body.error ?? `Couldn't start the ${d.name} connection.`);
    } finally { setBusy(null); }
  };
  return { connect, busy, setup, setSetup };
}

function SetupDialog({ d, onClose }: { d: IntegrationDef | null; onClose: () => void }) {
  const { mode } = useSession();
  return (
    <Dialog open={!!d} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {d && (
          <>
            <DialogHeader>
              <DialogTitle>{d.name}</DialogTitle>
              <DialogDescription>
                {d.availability === "planned" ? "This integration is planned and not built yet. Nothing can be connected." : mode === "demo" ? "This is the demo workspace, so no real account is connected. In your live workspace, Connect opens the provider's official sign-in." : "What this connection asks for, and the server settings it needs."}
              </DialogDescription>
            </DialogHeader>
            {d.availability !== "planned" && (
              <div className="grid gap-4 text-[13px]">
                {!!d.capabilities?.length && (
                  <div><div className="mb-1 font-medium">What OwnerOS does with it</div><ul className="grid list-disc gap-0.5 pl-5 text-muted-foreground">{d.capabilities.map((c) => <li key={c}>{c}</li>)}</ul></div>
                )}
                <div>
                  <div className="mb-1 font-medium">Permissions requested</div>
                  {d.permissions?.length ? <ul className="grid list-disc gap-0.5 pl-5 text-muted-foreground">{d.permissions.map((c) => <li key={c}>{c}</li>)}</ul> : <p className="text-muted-foreground">{d.access}</p>}
                  <div className="mt-2 flex flex-wrap gap-1">{d.scopes.map((s) => <code key={s} className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{s.replace("https://www.googleapis.com/auth/", "")}</code>)}</div>
                </div>
                <div>
                  <div className="mb-1 font-medium">Server environment variables</div>
                  <ul className="grid gap-1.5">{d.env.map((e) => <li key={e.name} className="flex flex-wrap items-baseline gap-2"><code className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{e.name}</code><span className="text-xs text-muted-foreground">{e.note}</span></li>)}</ul>
                  {d.auth === "oauth2" && <p className="mt-2 text-xs text-muted-foreground">Redirect URL to register with the provider: <code className="rounded bg-secondary px-1 text-[11px]">{"<your site>"}/api/integrations/{d.id}/callback</code></p>}
                </div>
              </div>
            )}
            <DialogFooter>
              <Button variant="outline" asChild><a href={d.docs} target="_blank" rel="noreferrer">Provider docs <ExternalLink className="size-3" /></a></Button>
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------ Catalog tab ------------------------------ */

function Catalog({ onManage }: { onManage: (provider?: string) => void }) {
  const { role } = useSession();
  const router = useRouter();
  const rows = useTable("integrations").data.filter(live);
  const ai = useAiConnections();
  const { connect, busy, setup, setSetup } = useConnect();
  const [q, setQ] = React.useState("");
  const [cat, setCat] = React.useState<HubCategory | "all">("all");
  const term = q.trim().toLowerCase();
  const match = (s: string) => !term || s.toLowerCase().includes(term);
  const isOwner = role === "owner";

  return (
    <div className="grid gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:w-72">
          <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search integrations" className="pl-8" aria-label="Search integrations" />
        </div>
        <div className="-mx-1 flex gap-1 overflow-x-auto px-1 scrollbar-thin" role="tablist" aria-label="Categories">
          {[{ id: "all" as const, label: "All" }, ...HUB_CATEGORIES].map((c) => (
            <button key={c.id} role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)} className={cn("h-8 shrink-0 rounded-full border px-3 text-[12.5px] transition-colors", cat === c.id ? "border-brand/40 bg-brand-soft text-brand" : "text-muted-foreground hover:bg-accent hover:text-foreground")}>{c.label}</button>
          ))}
        </div>
      </div>

      {HUB_CATEGORIES.filter((c) => cat === "all" || cat === c.id).map((c) => {
        if (c.id === "ai") {
          const list = AI_PROVIDERS.filter((p) => match(`${p.product} ${p.vendor} ${p.description} ai chatgpt claude grok`));
          if (!list.length) return null;
          return (
            <section key={c.id}>
              <h2 className="mb-2 text-xs font-medium text-muted-foreground">{c.label}</h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {list.map((p) => {
                  const conn = ai.find((x) => x.provider === p.id);
                  return (
                    <div key={p.id} className="flex gap-3 surface rounded-xl border p-4">
                      <BrandLogo id={p.id} />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2"><span className="text-[13.5px] font-medium">{p.product}</span>{conn?.status === "connected" ? <Badge variant="success">Connected</Badge> : conn ? <Badge variant="danger">Key rejected</Badge> : <Badge variant="outline">Not connected</Badge>}</div>
                        <p className="mt-0.5 text-[12.5px] text-muted-foreground">{p.description}</p>
                        <p className="mt-1 text-xs text-muted-foreground">Connects with your {p.vendor} API key · your own connection</p>
                        <div className="mt-3"><Button size="xs" variant={conn ? "outline" : "default"} onClick={() => router.replace("/integrations?tab=ai", { scroll: false })}><Sparkles className="size-3" /> {conn ? "Manage" : "Connect"}</Button></div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        }
        const list = INTEGRATIONS.filter((d) => d.hub === c.id && match(`${d.name} ${d.description} ${d.category}`));
        if (!list.length) return null;
        return (
          <section key={c.id}>
            <h2 className="mb-2 text-xs font-medium text-muted-foreground">{c.label}</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {list.map((d) => {
                const accounts = rows.filter((r) => r.provider === d.id);
                const attention = accounts.some((a) => a.status === "expired" || a.status === "error" || a.sync_status === "error");
                const lastSync = accounts.map((a) => a.last_synced_at).filter(Boolean).sort().at(-1);
                const planned = d.availability === "planned";
                return (
                  <div key={d.id} className={cn("flex gap-3 surface rounded-xl border p-4", planned && "opacity-75")}>
                    <BrandLogo id={d.id} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13.5px] font-medium">{d.name}</span>
                        {accounts.length ? (attention ? <Badge variant="danger">Needs attention</Badge> : <Badge variant="success">{accounts.length > 1 ? `${accounts.length} accounts` : "Connected"}</Badge>) : !planned && <Badge variant="outline">Not connected</Badge>}
                        <AvailabilityBadge d={d} />
                      </div>
                      <p className="mt-0.5 text-[12.5px] text-muted-foreground">{d.description}</p>
                      {!planned && <p className="mt-1 text-xs text-muted-foreground">{d.access}{lastSync ? ` · synced ${ago(lastSync)}` : ""}</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        {planned ? null : !isOwner ? (accounts.length ? null : <span className="text-xs text-muted-foreground">Only the owner can connect accounts.</span>) : accounts.length && !d.multiAccount ? null : (
                          <Button size="xs" variant={accounts.length ? "outline" : "default"} onClick={() => connect(d)} disabled={busy === d.id}>
                            {accounts.length ? <Plus className="size-3" /> : <Link2 className="size-3" />} {busy === d.id ? "Opening…" : accounts.length ? "Add account" : "Connect"}
                          </Button>
                        )}
                        {accounts.length > 0 && <Button size="xs" variant="outline" onClick={() => onManage(d.id)}>Manage</Button>}
                        <Button size="xs" variant="ghost" onClick={() => setSetup(d)}><KeyRound className="size-3" /> {planned ? "Details" : "Permissions & setup"}</Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      <SetupDialog d={setup} onClose={() => setSetup(null)} />
    </div>
  );
}

/* ------------------------- Connected accounts tab ------------------------ */

function SyncHistory({ row, onClose }: { row: Integration | null; onClose: () => void }) {
  const runs = useTable("integration_sync_runs").data.filter((r) => r.integration_id === row?.id).sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(0, 25);
  return (
    <Dialog open={!!row} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Sync history</DialogTitle><DialogDescription>{row?.account_label ?? defOf(row?.provider ?? "")?.name}</DialogDescription></DialogHeader>
        {runs.length === 0 ? <p className="text-[13px] text-muted-foreground">No syncs yet.</p> : (
          <div className="max-h-[50vh] divide-y overflow-y-auto text-[12.5px]">
            {runs.map((r) => (
              <div key={r.id} className="flex items-start gap-3 py-2">
                <Badge variant={r.status === "success" ? "success" : r.status === "error" ? "danger" : "outline"} className="w-16 justify-center capitalize">{r.status}</Badge>
                <div className="min-w-0 flex-1">
                  <div>{format(new Date(r.started_at), "MMM d, h:mm a")} · <span className="capitalize">{r.trigger}</span></div>
                  {r.status === "success" && <div className="text-muted-foreground">{r.items_added} new · {r.items_updated} updated{r.items_removed ? ` · ${r.items_removed} removed` : ""}</div>}
                  {r.error && <div className="text-destructive">{r.error}</div>}
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ConnectedAccounts({ filter, onClear }: { filter?: string; onClear: () => void }) {
  const { role, mode, profile } = useSession();
  const store = useStore();
  const api = useApi();
  const rows = useTable("integrations").data.filter(live).filter((r) => !filter || r.provider === filter);
  const { connect, setup, setSetup } = useConnect();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [history, setHistory] = React.useState<Integration | null>(null);
  const isOwner = role === "owner";

  const sync = async (r: Integration) => {
    setBusy(r.id);
    try {
      const res = await api<{ status?: string; error?: string; added?: number; more?: boolean }>("/api/integrations/sync", { body: { integrationId: r.id } });
      await store.refresh(...(isFinance(r.provider) ? FINANCE_TABLES : ["integrations", "integration_sync_runs", "integration_items", "emails"] as const));
      if (!res.ok) toast.error(res.body.error ?? "Couldn't sync.");
      else if (res.body.status === "success") toast.success(`Synced. ${res.body.added ?? 0} new item${res.body.added === 1 ? "" : "s"}${res.body.more ? "; more will follow on the next sync" : ""}.`);
      else if (res.body.status === "skipped") toast.info(res.body.error ?? "Nothing to sync for this service yet.");
      else toast.error(res.body.error ?? "Sync failed.");
    } finally { setBusy(null); }
  };
  const disconnect = async (r: Integration, removeData = false) => {
    const d = defOf(r.provider);
    if (mode === "live") {
      const res = await api(`/api/integrations/${r.provider}/disconnect`, { body: { integrationId: r.id, removeData } });
      if (!res.ok) return void toast.error("Couldn't disconnect. Try again.");
      await store.refresh(...(isFinance(r.provider) ? FINANCE_TABLES : ["integrations"] as const));
      toast.success(`${d?.name ?? "Account"} disconnected. ${(res.body as { revoked?: boolean }).revoked ? "Access was revoked at the provider." : "Stored access was deleted."}`);
    } else {
      await store.update("integrations", r.id, { status: "disconnected" });
      toast.success(`${d?.name ?? "Account"} disconnected.`);
    }
  };
  const countExpenses = async (r: Integration, on: boolean) => {
    setBusy(r.id);
    const res = await api("/api/integrations/bank/settings", { body: { integrationId: r.id, countExpenses: on } });
    if (res.ok) { await store.refresh("integrations", "expenses"); toast.success("Saved"); } else toast.error(res.body.error ?? "Couldn't save that.");
    setBusy(null);
  };
  const toggle = async (r: Integration, patch: Partial<Integration>) => { await store.update("integrations", r.id, patch); toast.success("Saved"); };

  if (!rows.length) {
    return <EmptyState icon={Link2} title={filter ? "No accounts for this service" : "Nothing connected yet"} description="Connect Gmail, Google Drive, Outlook, OneDrive and more from the integrations list. Each account is connected through the provider's own sign-in." action={filter ? <Button size="sm" variant="outline" onClick={onClear}>Show all</Button> : undefined} />;
  }
  return (
    <div className="grid gap-3">
      {filter && <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">Showing {defOf(filter)?.name} <button className="text-brand underline-offset-2 hover:underline" onClick={onClear}>Show all</button></div>}
      {rows.map((r) => {
        const d = defOf(r.provider);
        const canSync = d?.availability === "available" && r.status === "connected";
        const mine = isOwner || r.connected_by === profile?.id;
        return (
          <div key={r.id} className="surface rounded-xl border p-4">
            <div className="flex flex-wrap items-start gap-3">
              <BrandLogo id={r.provider} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] font-medium">{r.account_label ?? "Account"}</span>
                  <span className="text-xs text-muted-foreground">{d?.name ?? r.provider}</span>
                  <StatusBadge row={r} />
                  {d && <AvailabilityBadge d={d} />}
                </div>
                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span>Last successful sync: {r.last_synced_at ? ago(r.last_synced_at) : d?.availability === "available" ? "not yet" : "—"}</span>
                  <span>Connected {ago(r.created_at)}</span>
                </div>
                {(r.status === "expired" || r.last_error) && (
                  <div className="mt-2 flex items-start gap-1.5 rounded-md bg-danger-soft px-2.5 py-1.5 text-[12.5px] text-destructive">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                    <span className="flex-1">{r.last_error ?? "This connection needs to be set up again."}{r.last_error_at ? ` (${ago(r.last_error_at)})` : ""}</span>
                    {isOwner && d && d.availability !== "planned" && <button className="font-medium underline underline-offset-2" onClick={() => connect(d, r)}>Reconnect</button>}
                  </div>
                )}
                <details className="mt-2 text-xs text-muted-foreground">
                  <summary className="cursor-pointer select-none">Authorized permissions ({r.scopes.length})</summary>
                  <div className="mt-1.5 flex flex-wrap gap-1">{r.scopes.map((s) => <code key={s} className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{s.replace("https://www.googleapis.com/auth/", "")}</code>)}</div>
                  {d?.permissions && <ul className="mt-1.5 grid list-disc gap-0.5 pl-5">{d.permissions.map((p) => <li key={p}>{p}</li>)}</ul>}
                </details>
              </div>
              <div className="flex flex-wrap gap-2">
                {canSync && <Button size="xs" variant="outline" disabled={busy === r.id || mode === "demo"} onClick={() => sync(r)}>{busy === r.id ? <Spinner className="size-3" /> : <RefreshCw className="size-3" />} Sync now</Button>}
                {canSync && <Button size="xs" variant="ghost" onClick={() => setHistory(r)}><History className="size-3" /> History</Button>}
                {isOwner && <ConfirmDialog trigger={<Button size="xs" variant="ghost"><Unplug className="size-3" /> Disconnect</Button>} title={`Disconnect ${r.account_label ?? d?.name}?`} description="OwnerOS revokes access where the provider allows it and deletes the stored tokens. Data already synced stays, labeled as previously synced." confirmLabel="Disconnect" destructive onConfirm={() => disconnect(r)} />}
                {isOwner && isFinance(r.provider) && mode === "live" && <ConfirmDialog trigger={<Button size="xs" variant="ghost">Disconnect and remove data</Button>} title={`Remove everything from ${r.account_label ?? d?.name}?`} description="This disconnects the account and deletes the invoices, payments, expenses, balances and transactions it brought into OwnerOS. Nothing changes at the provider. Choose this if you're switching to another accounting service, so nothing is counted twice. Clients stay." confirmLabel="Disconnect and remove" destructive onConfirm={() => disconnect(r, true)} />}
              </div>
            </div>
            {isOwner && r.provider === "plaid" && (
              <div className="mt-3 border-t pt-3 text-[12.5px]">
                <label className="flex items-center gap-2"><Switch checked={!!r.import_expenses} disabled={busy === r.id || mode === "demo"} onCheckedChange={(v) => countExpenses(r, v)} aria-label="Count this bank's spending as expenses" /> Count this bank&apos;s spending as expenses</label>
              </div>
            )}
            {mine && d?.availability === "available" && !isFinance(r.provider) && (
              <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 border-t pt-3 text-[12.5px]">
                <label className="flex items-center gap-2"><Switch checked={r.ai_access !== false} onCheckedChange={(v) => toggle(r, { ai_access: v })} aria-label="OwnerOS AI can read this account" /> OwnerOS AI can read this account</label>
                {isOwner && <label className="flex items-center gap-2"><Switch checked={!!r.share_with_managers} onCheckedChange={(v) => toggle(r, { share_with_managers: v })} aria-label="Managers can see this account's content" /> Managers can see its content</label>}
              </div>
            )}
          </div>
        );
      })}
      <SyncHistory row={history} onClose={() => setHistory(null)} />
      <SetupDialog d={setup} onClose={() => setSetup(null)} />
    </div>
  );
}

/* ------------------------------ Synced data ------------------------------ */

function Preview({ item, onClose }: { item: IntegrationItem | null; onClose: () => void }) {
  const api = useApi();
  const [state, setState] = React.useState<{ loading: boolean; text?: string; error?: string; truncated?: boolean }>({ loading: false });
  React.useEffect(() => {
    if (!item) return;
    let alive = true;
    setState({ loading: true });
    void api<{ text?: string; truncated?: boolean }>(`/api/integrations/items/${item.id}`).then((r) => { if (alive) setState(r.ok ? { loading: false, text: r.body.text, truncated: r.body.truncated } : { loading: false, error: r.body.error ?? "Couldn't load a preview." }); });
    return () => { alive = false; };
  }, [item, api]);
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader><DialogTitle className="truncate">{item?.title}</DialogTitle><DialogDescription>{defOf(item?.provider ?? "")?.name} · read live from the provider, not stored by OwnerOS</DialogDescription></DialogHeader>
        {state.loading ? <div className="flex items-center gap-2 py-6 text-[13px] text-muted-foreground"><Spinner /> Loading…</div>
          : state.error ? <p className="text-[13px] text-destructive">{state.error}</p>
          : <pre className="max-h-[55vh] overflow-auto rounded-lg bg-secondary/60 p-3 text-[12px] whitespace-pre-wrap">{state.text || "(empty)"}{state.truncated ? "\n\n… preview shortened" : ""}</pre>}
        <DialogFooter>{item?.url && <Button variant="outline" asChild><a href={item.url} target="_blank" rel="noreferrer">Open in {defOf(item.provider)?.name} <ExternalLink className="size-3" /></a></Button>}<Button onClick={onClose}>Close</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SyncedData() {
  const store = useStore();
  const { mode } = useSession();
  const items = useTable("integration_items").data.filter((i) => !i.deleted);
  const clients = useTable("clients").data;
  const projects = useTable("projects").data;
  const [kind, setKind] = React.useState<"file" | "event" | "message">("file");
  const [q, setQ] = React.useState("");
  const [preview, setPreview] = React.useState<IntegrationItem | null>(null);
  const term = q.trim().toLowerCase();
  const [now] = React.useState(() => Date.now());
  const list = items.filter((i) => i.kind === kind && (!term || `${i.title} ${i.snippet ?? ""} ${i.owner_name ?? ""}`.toLowerCase().includes(term)))
    .filter((i) => kind !== "event" || !i.starts_at || new Date(i.starts_at).getTime() > now - 86400_000)
    .sort((a, b) => kind === "event" ? (a.starts_at ?? "").localeCompare(b.starts_at ?? "") : (b.modified_at ?? "").localeCompare(a.modified_at ?? ""))
    .slice(0, 200);
  const link = async (i: IntegrationItem, patch: Partial<IntegrationItem>) => { await store.update("integration_items", i.id, patch); toast.success("Linked"); };
  const kinds = [{ id: "file" as const, label: "Files", icon: FileText }, { id: "event" as const, label: "Upcoming meetings", icon: CalendarDays }, { id: "message" as const, label: "Teams chats", icon: MessagesSquare }];

  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex gap-1">{kinds.map((k) => <Button key={k.id} size="sm" variant={kind === k.id ? "secondary" : "ghost"} onClick={() => setKind(k.id)}><k.icon className="size-3.5" /> {k.label}</Button>)}</div>
        <div className="relative sm:ml-auto sm:w-72"><Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="pl-8" aria-label="Search synced items" /></div>
      </div>
      {list.length === 0 ? (
        <EmptyState icon={kind === "file" ? FileText : kind === "event" ? CalendarDays : MessagesSquare} title={mode === "demo" ? "No connected accounts in the demo" : "Nothing synced yet"} description={kind === "file" ? "Connect Google Drive, Docs, Sheets, OneDrive or Excel. File names are indexed; contents are read only when you open a preview or ask OwnerOS AI." : kind === "event" ? "Connect Google Calendar or Microsoft Calendar to see upcoming meetings, matched to your clients." : "Connect Microsoft Teams to see recent chats."} />
      ) : (
        <div className="divide-y surface rounded-xl border">
          {list.map((i) => (
            <div key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]">
              <BrandLogo id={i.provider} size={26} />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{i.title}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {kind === "event" && i.starts_at ? format(new Date(i.starts_at), "EEE MMM d, h:mm a") : i.modified_at ? `Updated ${ago(i.modified_at)}` : ""}
                  {i.owner_name ? ` · ${i.owner_name}` : ""}{kind === "event" && i.attendees.length ? ` · ${i.attendees.length} attendee${i.attendees.length === 1 ? "" : "s"}` : ""}{kind === "message" && i.snippet ? ` · ${i.snippet}` : ""}
                </div>
              </div>
              <SimpleSelect className="h-8 w-40 text-xs" value={i.client_id} allowNone="No client" options={clients.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => link(i, { client_id: v })} />
              {kind !== "event" && <SimpleSelect className="h-8 w-40 text-xs" value={i.project_id} allowNone="No project" options={projects.map((p) => ({ value: p.id, label: p.name }))} onChange={(v) => link(i, { project_id: v })} />}
              {kind !== "event" && !(i.data as { folder?: boolean })?.folder && <Button size="xs" variant="ghost" onClick={() => setPreview(i)}><Eye className="size-3" /> Preview</Button>}
              {i.url && <Button size="icon-sm" variant="ghost" asChild aria-label="Open in provider"><a href={i.url} target="_blank" rel="noreferrer"><ExternalLink className="size-3.5" /></a></Button>}
            </div>
          ))}
        </div>
      )}
      <Preview item={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

/* --------------------------------- Page ---------------------------------- */

export function IntegrationsHub() {
  const params = useSearchParams();
  const router = useRouter();
  const { mode, role, store } = useSession();
  const api = useApi();
  const tab = params.get("tab") ?? "all";
  const [filter, setFilter] = React.useState<string | undefined>(params.get("service") ?? undefined);
  const rows = useTable("integrations").data.filter(live);
  const go = (t: string) => router.replace(`/integrations?tab=${t}`, { scroll: false });

  React.useEffect(() => {
    const ok = params.get("connected"), err = params.get("error");
    if (!ok && !err) return;
    if (ok) { toast.success(`${defOf(ok)?.name ?? "Account"} connected. The first sync is running.`); void store?.refresh("integrations"); if (isFinance(ok)) for (const ms of [10_000, 45_000]) setTimeout(() => void store?.refresh(...FINANCE_TABLES), ms); }
    if (err) toast.error(err.slice(0, 200));
    router.replace("/integrations?tab=connected", { scroll: false });
  }, [params, router, store]);

  // Catch up accounts that haven't synced in 15 minutes when the page opens (live workspaces only).
  const caughtUp = React.useRef(false);
  React.useEffect(() => {
    if (mode !== "live" || caughtUp.current) return;
    caughtUp.current = true;
    void api("/api/integrations/sync", { body: { stale: true } }).then(() => store?.refresh("integrations", "integration_sync_runs", "integration_items", "emails", ...(role === "owner" ? ["invoices", "payments", "expenses", "financial_records", "bank_accounts", "bank_transactions"] as const : [])));
  }, [mode, role, api, store]);

  const attention = rows.filter((r) => r.status === "expired" || r.sync_status === "error").length;
  return (
    <>
      <div className="mb-4 flex items-start gap-3 surface rounded-xl border px-4 py-3 text-[13px]">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
        <p className="text-muted-foreground">Accounts connect through each provider&apos;s official sign-in. OwnerOS asks only for the permissions listed on each card, keeps tokens encrypted on the server, and never edits documents or moves money without your confirmation. Email goes out only when you send it or switch on a schedule. If you take online bookings, it also adds them to the calendar you choose and sends the client an invitation.</p>
      </div>
      <Tabs value={tab} onValueChange={go}>
        <div className="-mx-1 mb-4 overflow-x-auto px-1 scrollbar-thin">
          <TabsList>
            <TabsTrigger value="all">All integrations</TabsTrigger>
            <TabsTrigger value="connected">Connected accounts{rows.length ? ` (${rows.length})` : ""}{attention ? " ⚠" : ""}</TabsTrigger>
            <TabsTrigger value="ai">AI providers</TabsTrigger>
            <TabsTrigger value="data">Files & calendar</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="all"><Catalog onManage={(p) => { setFilter(p); go("connected"); }} /></TabsContent>
        <TabsContent value="connected"><ConnectedAccounts filter={filter} onClear={() => setFilter(undefined)} /></TabsContent>
        <TabsContent value="ai"><AiProviders /></TabsContent>
        <TabsContent value="data"><SyncedData /></TabsContent>
      </Tabs>
    </>
  );
}
