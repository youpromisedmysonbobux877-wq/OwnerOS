"use client";
import * as React from "react";
import { Link2, ShieldCheck, ExternalLink, KeyRound, Unplug, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { useSession } from "@/lib/session";
import { FINANCE_TABLES, isFinance, useBankLink } from "@/lib/bank-link";
import { useApi } from "@/lib/api-client";
import { useStore, useTable } from "@/lib/data/store";
import { INTEGRATIONS, LEGACY_CONNECTION_IDS, type IntegrationDef } from "@/lib/integrations";
import Link from "next/link";
import { formatDistanceToNow } from "date-fns";

const MONO: Record<string, string> = { quickbooks: "QB", xero: "X", stripe: "S", plaid: "P", gmail: "G", outlook: "O", google_calendar: "GC", microsoft_calendar: "MC", hubspot: "H" };

export function Connections({ categories }: { categories?: IntegrationDef["category"][] }) {
  const { mode, accessToken, role, business } = useSession();
  const store = useStore();
  const { data: rows } = useTable("integrations");
  const [info, setInfo] = React.useState<IntegrationDef | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const defs = INTEGRATIONS.filter((d) => LEGACY_CONNECTION_IDS.includes(d.id) && (!categories || categories.includes(d.category)));
  const groups = Array.from(new Set(defs.map((d) => d.category)));
  const isOwner = role === "owner";

  const openBank = useBankLink();
  const api = useApi();

  const connect = async (d: IntegrationDef) => {
    if (mode === "demo") { setInfo(d); return; }
    setBusy(d.id);
    try {
      if (d.auth === "link") { if ((await openBank(rows.find((r) => r.provider === d.id && r.status === "expired")?.id)).missing) setInfo(d); return; }
      const token = await accessToken();
      const res = await fetch(`/api/integrations/${d.id}/connect`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "X-Business-Id": business?.id ?? "" } });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.url) { window.location.href = body.url; return; }
      if (body.missing?.length) { setInfo(d); toast.error(`${d.name} isn't configured on the server yet.`); }
      else toast.error(body.error ?? `Couldn't start the ${d.name} connection.`);
    } finally {
      setBusy(null);
    }
  };

  const sync = async (d: IntegrationDef) => {
    setBusy(d.id);
    try {
      for (const r of rows.filter((x) => x.provider === d.id && x.status === "connected")) {
        const res = await api<{ status?: string }>("/api/integrations/sync", { body: { integrationId: r.id } });
        if (!res.ok || res.body.status === "error") toast.error(res.body.error ?? "Sync failed."); else if (res.body.status === "skipped") toast.info(res.body.error ?? "Nothing to sync."); else toast.success(`${r.account_label ?? d.name} is up to date.`);
      }
      await store.refresh(...(isFinance(d.id) ? FINANCE_TABLES : ["integrations"] as const));
    } finally { setBusy(null); }
  };

  const disconnect = async (d: IntegrationDef) => {
    const row = rows.find((r) => r.provider === d.id && r.status !== "disconnected") ?? rows.find((r) => r.provider === d.id);
    if (!row) return;
    if (mode === "live") {
      // With several banks connected, only the one shown here is disconnected.
      const res = await api(`/api/integrations/${d.id}/disconnect`, { body: isFinance(d.id) ? { integrationId: row.id } : {} });
      if (!res.ok) return void toast.error("Couldn't disconnect. Try again.");
      await store.refresh(...(isFinance(d.id) ? FINANCE_TABLES : ["integrations"] as const));
    } else {
      await store.update("integrations", row.id, { status: "disconnected" });
    }
    toast.success(`${d.name} disconnected. Stored access was revoked.`);
  };

  return (
    <div className="grid gap-6">
      <div className="flex items-start gap-3 surface rounded-xl border px-4 py-3 text-[13px]">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
        <p className="text-muted-foreground">
          Connections use each provider&apos;s official sign-in (OAuth). OwnerOS asks for <span className="font-medium text-foreground">read-only access wherever possible</span>, stores tokens encrypted on the server, and never moves money or sends email on its own. You can disconnect at any time.
          {" "}<Link href="/integrations" className="font-medium text-brand underline-offset-2 hover:underline">Open Integrations</Link> for Google Drive, Docs, Sheets, OneDrive, Excel, Teams, extra accounts and AI providers.
        </p>
      </div>
      {groups.map((g) => (
        <div key={g}>
          <div className="mb-2 text-xs font-medium text-muted-foreground">{g}</div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {defs.filter((d) => d.category === g).map((d) => {
              const row = rows.find((r) => r.provider === d.id && r.status !== "disconnected") ?? rows.find((r) => r.provider === d.id);
              const connected = row?.status === "connected";
              return (
                <div key={d.id} className="flex gap-3 surface rounded-xl border p-4">
                  <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-secondary text-[11px] font-semibold text-foreground/80">{MONO[d.id] ?? d.name[0]}</div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-medium">{d.name}</span>
                      {connected ? <Badge variant="success">Connected</Badge> : row?.status === "error" || row?.status === "expired" ? <Badge variant="danger">Needs attention</Badge> : <Badge variant="outline">Not connected</Badge>}
                      {d.readOnly && <Badge variant="outline">Read-only</Badge>}
                    </div>
                    <p className="mt-0.5 text-[12.5px] text-muted-foreground">{d.description}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{d.access}</p>
                    {connected && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {row?.account_label ?? "Account"} · {row?.last_synced_at ? `synced ${formatDistanceToNow(new Date(row.last_synced_at), { addSuffix: true })}` : "not synced yet"}
                      </p>
                    )}
                    <div className="mt-3 flex flex-wrap gap-2">
                      {connected ? (
                        <>
                          {mode === "live" && d.availability === "available" && <Button size="xs" variant="outline" disabled={busy === d.id} onClick={() => sync(d)}><RefreshCw className="size-3" /> {busy === d.id ? "Syncing…" : "Sync"}</Button>}
                          {isOwner && <ConfirmDialog trigger={<Button size="xs" variant="ghost"><Unplug className="size-3" /> Disconnect</Button>} title={`Disconnect ${d.name}?`} description="OwnerOS will delete its stored access token. Data already imported stays, labeled as previously synced." confirmLabel="Disconnect" destructive onConfirm={() => disconnect(d)} />}
                        </>
                      ) : (
                        isOwner ? <Button size="xs" onClick={() => connect(d)} disabled={busy === d.id}><Link2 className="size-3" /> {busy === d.id ? "Opening…" : "Connect"}</Button> : <span className="text-xs text-muted-foreground">Only the owner can connect accounts.</span>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => setInfo(d)}><KeyRound className="size-3" /> Setup details</Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <Dialog open={!!info} onOpenChange={(o) => !o && setInfo(null)}>
        <DialogContent>
          {info && (
            <>
              <DialogHeader>
                <DialogTitle>{info.name} setup</DialogTitle>
                <DialogDescription>
                  {mode === "demo" ? "This is the demo workspace, so no real account is connected. In your live workspace, Connect opens the provider's secure sign-in." : "Your server needs these settings before this connection can be used."}
                </DialogDescription>
              </DialogHeader>
              <div className="grid gap-4 text-[13px]">
                <div>
                  <div className="mb-1 font-medium">Access requested</div>
                  <p className="text-muted-foreground">{info.access}</p>
                  <div className="mt-2 flex flex-wrap gap-1">{info.scopes.map((s) => <code key={s} className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{s}</code>)}</div>
                </div>
                <div>
                  <div className="mb-1 font-medium">Server environment variables</div>
                  <ul className="grid gap-1.5">
                    {info.env.map((e) => <li key={e.name} className="flex flex-wrap items-baseline gap-2"><code className="rounded bg-secondary px-1.5 py-0.5 text-[11px]">{e.name}</code><span className="text-xs text-muted-foreground">{e.note}</span></li>)}
                  </ul>
                  {info.auth === "oauth2" && <p className="mt-2 text-xs text-muted-foreground">Redirect URL to register with the provider: <code className="rounded bg-secondary px-1 text-[11px]">{"<your site>"}/api/integrations/{info.id}/callback</code></p>}
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" asChild><a href={info.docs} target="_blank" rel="noreferrer">Provider docs <ExternalLink className="size-3" /></a></Button>
                <Button onClick={() => setInfo(null)}>Done</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
