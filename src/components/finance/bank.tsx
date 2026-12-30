"use client";
import * as React from "react";
import Link from "next/link";
import { format, formatDistanceToNow, parseISO } from "date-fns";
import { AlertTriangle, Landmark, Link2, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState, LoadingBlock } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useApi } from "@/lib/api-client";
import { useBankLink } from "@/lib/bank-link";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { cn, formatMoney } from "@/lib/utils";
import type { BankTransaction } from "@/lib/types";

const label = (c: string | null) => (c ? c.toLowerCase().replace(/_/g, " ").replace(/^./, (x) => x.toUpperCase()) : "Uncategorized");

export function BankPanel() {
  const { mode, business } = useSession();
  const store = useStore();
  const api = useApi();
  const openLink = useBankLink();
  const accounts = useTable("bank_accounts");
  const txns = useTable("bank_transactions");
  const expenses = useTable("expenses").data;
  const banks = useTable("integrations").data.filter((i) => i.provider === "plaid" && i.status !== "disconnected");
  const [account, setAccount] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const cur = business?.currency ?? "USD";
  const counted = React.useMemo(() => new Set(expenses.filter((e) => e.external_id?.startsWith("txn:")).map((e) => `${e.integration_id}:${e.external_id}`)), [expenses]);
  const connect = async (id?: string) => { setBusy(id ?? "new"); try { await openLink(id); } finally { setBusy(null); } };

  if (accounts.loading || txns.loading) return <LoadingBlock />;
  if (!accounts.data.length && !banks.length) {
    return (
      <EmptyState icon={Landmark} title={mode === "demo" ? "No bank in the demo" : "No bank connected"}
        description={mode === "demo" ? "In your live workspace, balances and transactions from your bank appear here." : "Connect a bank to keep your cash balance and transactions up to date. Access is read-only: OwnerOS can never move money."}
        action={mode === "demo" ? undefined : <Button size="sm" disabled={!!busy} onClick={() => connect()}><Link2 className="size-3.5" /> {busy ? "Opening…" : "Connect a bank"}</Button>} />
    );
  }
  const setExpense = async (t: BankTransaction, isExpense: boolean) => {
    setBusy(t.id);
    const r = await api("/api/integrations/bank/settings", { body: { transactionId: t.id, isExpense } });
    if (r.ok) await store.refresh("expenses", "bank_transactions"); else toast.error(r.body.error ?? "Couldn't save that.");
    setBusy(null);
  };
  const byId = new Map(accounts.data.map((a) => [a.id, a]));
  const bank = new Map(banks.map((b) => [b.id, b]));
  const rows = txns.data.filter((t) => (!account || t.account_id === account) && (!q || `${t.name} ${label(t.category)}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="grid gap-4">
      {banks.filter((b) => b.status === "expired" || b.last_error).map((b) => (
        <div key={b.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-[13px]">
          <AlertTriangle className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1"><span className="font-medium">{b.account_label ?? "Bank"}:</span> {b.last_error ?? "This bank needs you to sign in again."}</span>
          {b.status === "expired" && <Button size="xs" disabled={!!busy} onClick={() => connect(b.id)}>Reconnect</Button>}
        </div>
      ))}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {accounts.data.map((a) => {
          const b = bank.get(a.integration_id);
          return (
            <div key={a.id} className={cn("surface rounded-xl border px-4 py-3", !b && "opacity-70")}>
              <div className="truncate text-xs text-muted-foreground">{b?.account_label ?? "Disconnected bank"}{a.mask ? ` ••${a.mask}` : ""}</div>
              <div className="tabular mt-0.5 text-lg font-semibold">{a.current_balance == null ? "—" : formatMoney(a.current_balance, a.currency ?? cur)}</div>
              <div className="text-xs text-muted-foreground">{a.name}{a.type === "credit" ? " · owed" : ""}{a.balance_at ? ` · ${formatDistanceToNow(new Date(a.balance_at), { addSuffix: true })}` : ""}</div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-44 flex-1 sm:max-w-64"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search transactions" className="h-8 pl-8" aria-label="Search transactions" /></div>
        <SimpleSelect className="h-8 w-48" value={account} allowNone="All accounts" onChange={setAccount} options={accounts.data.map((a) => ({ value: a.id, label: `${a.name}${a.mask ? ` ••${a.mask}` : ""}` }))} />
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" asChild><Link href="/integrations?tab=connected&service=plaid">Bank settings</Link></Button>
          <Button size="sm" variant="outline" disabled={!!busy || mode === "demo"} onClick={() => connect()}><Link2 className="size-3.5" /> Add a bank</Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {banks.some((b) => b.import_expenses) ? "Settled spending counts as an expense. Transfers, card payments and deposits don't. Use the switch to correct any of them." : "These transactions update your cash balance only. Expenses come from your accounting service or what you enter."}
      </p>
      {rows.length === 0 ? <EmptyState title={txns.data.length ? "No transactions match" : "Waiting for transactions"} description={txns.data.length ? "Try another search or account." : "Banks can take a few minutes to send history after connecting."} /> : (
        <div className="max-h-[560px] overflow-auto surface rounded-xl border scrollbar-thin">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-card-solid"><TableRow><TableHead>Date</TableHead><TableHead>Transaction</TableHead><TableHead>Account</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="w-24 text-right">Expense</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.slice(0, 300).map((t) => {
                const a = byId.get(t.account_id), b = bank.get(t.integration_id);
                return (
                  <TableRow key={t.id}>
                    <TableCell className="tabular whitespace-nowrap text-muted-foreground">{format(parseISO(t.date), "MMM d, yyyy")}</TableCell>
                    <TableCell className="max-w-64"><div className="flex items-center gap-1.5"><span className="truncate font-medium">{t.name}</span>{t.pending && <Badge variant="outline">Pending</Badge>}</div><div className="truncate text-xs text-muted-foreground">{label(t.category)}</div></TableCell>
                    <TableCell className="max-w-40 truncate text-muted-foreground">{a ? `${a.name}${a.mask ? ` ••${a.mask}` : ""}` : "—"}</TableCell>
                    <TableCell className={cn("tabular text-right", t.amount < 0 && "text-success")}>{t.amount < 0 ? "+" : ""}{formatMoney(Math.abs(t.amount), t.currency ?? cur)}</TableCell>
                    <TableCell className="text-right">{b?.import_expenses && t.amount > 0 && !t.pending && (!t.currency || t.currency === cur) && <Switch checked={counted.has(`${t.integration_id}:txn:${t.external_id}`)} disabled={busy === t.id} onCheckedChange={(v) => setExpense(t, v)} aria-label={`Count ${t.name} as an expense`} />}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {rows.length > 300 && <p className="text-xs text-muted-foreground">Showing the latest 300. Search or pick an account to narrow the list.</p>}
    </div>
  );
}
