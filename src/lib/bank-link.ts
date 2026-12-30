"use client";
import * as React from "react";
import { toast } from "sonner";
import { useApi } from "./api-client";
import { useSession } from "./session";
import type { TableName } from "./types";

/** Tables that change when a bank or accounting account syncs. */
export const FINANCE_TABLES: TableName[] = ["integrations", "integration_sync_runs", "invoices", "payments", "expenses", "financial_records", "bank_accounts", "bank_transactions", "clients"];
export const isFinance = (provider: string) => ["plaid", "quickbooks", "xero"].includes(provider);

interface LinkHandler { open: () => void; destroy: () => void }
interface PlaidLink {
  create(o: {
    token: string;
    onSuccess: (publicToken: string | null, meta: { institution?: { name?: string } | null }) => void;
    onExit: (err: { display_message?: string | null; error_code?: string } | null) => void;
  }): LinkHandler;
}
const SCRIPT = "https://cdn.plaid.com/link/v2/stable/link-initialize.js"; // Plaid requires loading it from their own site
let loading: Promise<PlaidLink> | null = null;
function loadPlaid(): Promise<PlaidLink> {
  const ready = () => (window as unknown as { Plaid?: PlaidLink }).Plaid;
  loading ??= new Promise<PlaidLink>((resolve, reject) => {
    if (ready()) return resolve(ready()!);
    const s = document.createElement("script");
    s.src = SCRIPT; s.async = true;
    s.onload = () => (ready() ? resolve(ready()!) : reject(new Error("unavailable")));
    s.onerror = () => { s.remove(); reject(new Error("unavailable")); };
    document.head.appendChild(s);
  }).catch((e) => { loading = null; throw e; });
  return loading;
}

/** Opens Plaid's own bank sign-in. Bank usernames and passwords go to Plaid or the bank, never to OwnerOS. */
export function useBankLink() {
  const api = useApi();
  const { store } = useSession();
  return React.useCallback(async (reconnectId?: string): Promise<{ missing?: string[] }> => {
    const r = await api<{ linkToken?: string }>("/api/integrations/bank/link-token", { body: { integrationId: reconnectId } });
    if (r.body.missing?.length) { toast.error("Plaid isn't configured on the server yet."); return { missing: r.body.missing }; }
    if (!r.ok || !r.body.linkToken) { toast.error(r.body.error ?? "Couldn't open the bank connection."); return {}; }
    let plaid: PlaidLink;
    try { plaid = await loadPlaid(); } catch { toast.error("Plaid's window didn't load. Check your connection or ad blocker and try again."); return {}; }
    const token = r.body.linkToken;
    await new Promise<void>((done) => {
      const handler = plaid.create({
        token,
        onSuccess: (publicToken, meta) => void (async () => {
          const name = meta.institution?.name ?? undefined;
          const res = await api<{ countsExpenses?: boolean }>("/api/integrations/bank/exchange", { body: reconnectId ? { reconnected: reconnectId } : { publicToken, bankName: name } });
          if (!res.ok) toast.error(res.body.error ?? "Couldn't save the bank connection.");
          else toast.success(reconnectId ? "Bank reconnected. Syncing now." : `${name ?? "Bank"} connected. Transactions arrive over the next few minutes.`);
          await store?.refresh("integrations");
          // The first sync runs in the background; look again shortly so results appear without reloading the page.
          if (res.ok) for (const ms of [8_000, 45_000]) setTimeout(() => void store?.refresh(...FINANCE_TABLES), ms);
          handler.destroy(); done();
        })(),
        onExit: (err) => { if (err) toast.error(err.display_message || "The bank connection didn't finish."); handler.destroy(); done(); },
      });
      handler.open();
    });
    return {};
  }, [api, store]);
}

/** Brings bank and accounting data up to date when a financial page opens (accounts not synced in the last hour). */
export function useFinanceCatchUp() {
  const { mode, role, store } = useSession();
  const api = useApi();
  const started = React.useRef(false);
  React.useEffect(() => {
    if (mode !== "live" || role !== "owner" || started.current) return;
    started.current = true;
    void api<{ outcomes?: Record<string, unknown> }>("/api/integrations/sync", { body: { stale: true, group: "finance" } }).then((r) => {
      if (r.ok && Object.keys(r.body.outcomes ?? {}).length) void store?.refresh(...FINANCE_TABLES);
    });
  }, [mode, role, api, store]);
}

/** True for rows a connected account still controls: a change made here would be undone by the next sync. */
export function syncedFrom(row: { integration_id?: string | null }, integrations: { id: string; provider: string; status: string }[]) {
  const i = row.integration_id ? integrations.find((x) => x.id === row.integration_id && x.status !== "disconnected") : null;
  return i ? ({ quickbooks: "QuickBooks", xero: "Xero", plaid: "your bank" }[i.provider] ?? "a connected account") : null;
}
