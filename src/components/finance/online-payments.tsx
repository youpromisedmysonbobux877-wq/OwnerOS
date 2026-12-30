"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { Copy, CreditCard, ExternalLink, Mail, Plus, Unplug, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ErrorState, Field, LoadingBlock, SectionCard } from "@/components/app/primitives";
import { useApi } from "@/lib/api-client";
import { useStore } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Invoice } from "@/lib/types";

interface Setup {
  missing: string[]; emailMissing: string[]; cronMissing: boolean;
  account: { status: "connected" | "error"; livemode: boolean; keyHint: string | null; instant: boolean; lastError: string | null; connectedAt: string } | null;
  reminders: { enabled: boolean; daysAfter: number[] };
}

const Vars = ({ names }: { names: string[] }) => <>{names.map((n) => <code key={n} className="mr-1 rounded bg-secondary px-1.5 py-0.5 text-[11px]">{n}</code>)}</>;

function StripeCard({ setup, onChange }: { setup: Setup; onChange: (s: Setup) => void }) {
  const api = useApi();
  const [key, setKey] = React.useState("");
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const a = setup.account;
  const [editing, setEditing] = React.useState(false);

  const connect = async () => {
    setErr("");
    setBusy(true);
    const r = await api<Partial<Setup>>("/api/payments/account", { body: { apiKey: key } });
    setBusy(false);
    if (!r.ok) return setErr(r.body.error ?? "Couldn't connect Stripe.");
    setKey("");
    setEditing(false);
    onChange(r.body as Setup);
    toast.success("Stripe connected. Your open invoices can now be paid online.");
  };
  const disconnect = async () => {
    const r = await api<Partial<Setup>>("/api/payments/account", { method: "DELETE" });
    if (!r.ok) return void toast.error(r.body.error ?? "Couldn't disconnect.");
    onChange(r.body as Setup);
    toast.success("Stripe disconnected");
  };

  return (
    <SectionCard title="Stripe" description="Clients pay by card or bank on Stripe's page. The money goes straight to your Stripe account."
      tag={a ? a.status === "error" ? <Badge variant="danger">Needs attention</Badge> : <Badge variant={a.livemode ? "success" : "warning"}>{a.livemode ? "Connected" : "Connected in test mode"}</Badge> : <Badge variant="outline">Not connected</Badge>}>
      {setup.missing.length > 0 ? (
        <p className="text-[13px] text-muted-foreground">The server needs these settings first: <Vars names={setup.missing} /></p>
      ) : a && !editing ? (
        <div className="grid gap-3 text-[13px]">
          {a.lastError && <p className="text-destructive">{a.lastError}</p>}
          <p className="text-muted-foreground">Key ending in <span className="tabular text-foreground">{a.keyHint}</span>, connected {format(parseISO(a.connectedAt), "MMM d, yyyy")}. {a.instant ? "Payments show up here within seconds." : "Payments are confirmed when the client returns to the pay page, and checked once a day."}{!a.livemode && " No real money moves until you connect a live key, but test payments do mark invoices as paid here."}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{a.livemode ? "Replace key" : "Connect a live key"}</Button>
            <ConfirmDialog trigger={<Button size="sm" variant="ghost"><Unplug className="size-3.5" /> Disconnect</Button>} title="Disconnect Stripe?" description="Pay links stop working until you connect again. Bank payments that are still clearing will reach your Stripe account but won't be recorded here." confirmLabel="Disconnect" destructive onConfirm={disconnect} />
          </div>
        </div>
      ) : (
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
          <ol className="grid list-decimal gap-1.5 pl-4 text-[13px] text-muted-foreground">
            <li>Open <a className="inline-flex items-center gap-0.5 font-medium text-brand hover:underline" href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noreferrer">Stripe API keys <ExternalLink className="size-3" /></a> and choose <b className="text-foreground">Create secret key</b>, then custom permissions.</li>
            <li>Set <b className="text-foreground">Checkout Sessions</b> and <b className="text-foreground">Webhook Endpoints</b> to Write. Leave everything else at None.</li>
            <li>Create the key, copy it and paste it here. It starts with rk_live_.</li>
          </ol>
          <Field label="Stripe key" error={err} hint="Encrypted on the server and never shown again. It can't pay out, refund or see your balance.">
            <Input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder="rk_live_…" />
          </Field>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy || !key.trim()}>{busy ? "Checking with Stripe…" : "Connect Stripe"}</Button>
            {a && <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setErr(""); }}>Cancel</Button>}
          </div>
        </form>
      )}
    </SectionCard>
  );
}

function RemindersCard({ setup, onChange }: { setup: Setup; onChange: (s: Setup) => void }) {
  const api = useApi();
  const [days, setDays] = React.useState(setup.reminders.daysAfter);
  const [add, setAdd] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const missing = [...setup.emailMissing, ...(setup.cronMissing ? ["CRON_SECRET"] : [])];

  const save = async (next: Setup["reminders"], message: string) => {
    setBusy(true);
    const r = await api<Setup["reminders"]>("/api/payments/reminders", { method: "PUT", body: next });
    setBusy(false);
    if (!r.ok) { setDays(setup.reminders.daysAfter); return void toast.error(r.body.error ?? "Couldn't save."); }
    setDays(r.body.daysAfter);
    onChange({ ...setup, reminders: { enabled: r.body.enabled, daysAfter: r.body.daysAfter } });
    toast.success(message);
  };
  const on = setup.reminders.enabled;
  const change = (d: number[]) => void save({ enabled: on, daysAfter: d }, "Schedule saved");
  const addDay = () => { const n = Number(add); if (!Number.isInteger(n) || n < 1 || n > 90) return void toast.error("Enter a number of days from 1 to 90."); setAdd(""); change([...days, n]); };

  return (
    <SectionCard title="Automatic late reminders" description="Emails the client when an invoice passes its due date, with the pay link."
      action={<Switch checked={on} disabled={busy || (!on && missing.length > 0)} onCheckedChange={(v) => void save({ enabled: v, daysAfter: days }, v ? "Reminders are on" : "Reminders are off")} aria-label="Automatic late reminders" />}>
      <div className="grid gap-3 text-[13px]">
        {missing.length > 0 && <p className="text-muted-foreground">Reminders can&apos;t be {on ? "sent" : "switched on"} until the server has: <Vars names={missing} /></p>}
        <div>
          <div className="mb-1.5 text-[12.5px] font-medium">Days after the due date</div>
          <div className="flex flex-wrap items-center gap-2">
            {days.map((d) => (
              <span key={d} className="tabular inline-flex items-center gap-1 rounded-lg border px-2.5 py-1">{d}
                {days.length > 1 && <button type="button" disabled={busy} onClick={() => change(days.filter((x) => x !== d))} aria-label={`Remove the ${d}-day reminder`} className="text-muted-foreground hover:text-foreground"><X className="size-3" /></button>}
              </span>
            ))}
            {days.length < 6 && (
              <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); addDay(); }}>
                <Input value={add} onChange={(e) => setAdd(e.target.value)} inputMode="numeric" placeholder="Days" aria-label="Add a reminder, in days after the due date" className="h-8 w-18" />
                <Button type="submit" size="icon-sm" variant="outline" disabled={busy || !add} aria-label="Add reminder"><Plus className="size-3.5" /></Button>
              </form>
            )}
          </div>
        </div>
        <p className="text-muted-foreground">Sent once a day. Each reminder goes out once per invoice, and replies come to your email. Invoices already well past the last reminder, synced from accounting software, or for clients without an email address are skipped. You can pause reminders on any invoice.</p>
      </div>
    </SectionCard>
  );
}

/** Financials → Online payments. */
export function OnlinePaymentsPanel() {
  const { mode } = useSession();
  const api = useApi();
  const [setup, setSetup] = React.useState<Setup | null>(null);
  const [error, setError] = React.useState("");
  const load = React.useCallback(async () => {
    setError("");
    const r = await api<Partial<Setup>>("/api/payments/account");
    if (r.ok) setSetup(r.body as Setup); else setError(r.body.error ?? "Couldn't load payment settings.");
  }, [api]);
  React.useEffect(() => { if (mode === "live") void load(); }, [mode, load]);

  if (mode === "demo") {
    return (
      <SectionCard title="Get paid online" description="Not active in the demo.">
        <p className="max-w-2xl text-[13px] text-muted-foreground">In your own workspace you connect your Stripe account here. Each invoice then gets a Pay now link, payments are recorded automatically, and clients can be reminded by email when an invoice is late.</p>
      </SectionCard>
    );
  }
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!setup) return <LoadingBlock />;
  return <div className="grid items-start gap-4 lg:grid-cols-2"><StripeCard setup={setup} onChange={setSetup} /><RemindersCard setup={setup} onChange={setSetup} /></div>;
}

/* Per-invoice actions -------------------------------------------------------- */

export function useSendInvoice() {
  const api = useApi();
  const store = useStore();
  const { mode } = useSession();
  return React.useCallback(async (inv: Invoice): Promise<boolean> => {
    if (mode === "demo") { toast.info("The demo doesn't send real email. In your own workspace this emails the invoice to the client."); return false; }
    const r = await api<{ to?: string; payLink?: boolean }>(`/api/invoices/${inv.id}/send`, { method: "POST", body: {} });
    if (!r.ok) { toast.error(r.body.error ?? "Couldn't send the invoice."); return false; }
    void store.refresh("invoices");
    toast.success(`${inv.number} emailed to ${r.body.to}`, r.body.payLink ? undefined : { description: "It has no Pay now button, because online payment isn't available for it." });
    return true;
  }, [api, store, mode]);
}

interface Online { url: string | null; emailReady: boolean; emails: { id: string; kind: "invoice" | "reminder"; step: number | null; to_email: string; status: "sending" | "sent" | "failed"; error: string | null; sent_at: string | null; created_at: string }[] }

/** Pay link, email button, reminder pause and email history inside the invoice panel. */
export function InvoiceOnline({ invoice, open: owing }: { invoice: Invoice; open: boolean }) {
  const { mode } = useSession();
  const api = useApi();
  const store = useStore();
  const send = useSendInvoice();
  const [online, setOnline] = React.useState<Online | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const load = React.useCallback(async () => {
    const r = await api<Partial<Online>>(`/api/invoices/${invoice.id}/online`);
    setFailed(!r.ok);
    if (r.ok) setOnline(r.body as Online);
  }, [api, invoice.id]);
  React.useEffect(() => { if (mode === "live") void load(); }, [mode, load, invoice.status, invoice.amount_paid]);

  const canSend = owing || invoice.status === "draft";
  if (!canSend && !online?.emails.length) return null;
  const copy = async () => {
    try { await navigator.clipboard.writeText(online!.url!); toast.success("Pay link copied"); } catch { toast.info(online!.url!); }
  };
  return (
    <div>
      <div className="mb-2 text-[12.5px] font-medium">Get paid online</div>
      <div className="grid gap-3 rounded-xl border px-3 py-3 text-[13px]">
        {canSend && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={busy || (mode === "live" && !online?.emailReady)} onClick={async () => { setBusy(true); await send(invoice); setBusy(false); if (mode === "live") void load(); }}><Mail className="size-3.5" /> {busy ? "Sending…" : "Email to client"}</Button>
            {online?.url && <Button size="sm" variant="outline" onClick={copy}><Copy className="size-3.5" /> Copy pay link</Button>}
          </div>
        )}
        {failed && <p className="text-muted-foreground">Couldn&apos;t load the pay link. <button className="font-medium text-brand hover:underline" onClick={() => void load()}>Try again</button></p>}
        {online && canSend && !online.emailReady && <p className="text-muted-foreground">Email isn&apos;t set up on the server yet.</p>}
        {online && !online.url && owing && <p className="flex items-start gap-2 text-muted-foreground"><CreditCard className="mt-0.5 size-3.5 shrink-0" />{invoice.source === "connected" ? "Synced from your accounting software, so it's paid and tracked there." : <span>No pay link yet. Connect Stripe under Financials, <a className="font-medium text-brand hover:underline" href="/financials?tab=payments">Online payments</a>.</span>}</p>}
        {owing && mode === "live" && invoice.source !== "connected" && (
          <label className="flex items-center justify-between gap-3"><span className="text-muted-foreground">Automatic reminders for this invoice</span>
            <Switch checked={!invoice.reminders_paused} onCheckedChange={(v) => void store.update("invoices", invoice.id, { reminders_paused: !v }).catch((e: Error) => toast.error(e.message))} aria-label="Automatic reminders for this invoice" /></label>
        )}
        {!!online?.emails.length && (
          <ul className={`grid gap-1 text-xs text-muted-foreground ${canSend ? "border-t pt-2.5" : ""}`}>
            {online.emails.map((m) => <li key={m.id} className="flex flex-wrap justify-between gap-x-3"><span>{m.kind === "invoice" ? "Invoice" : `${m.step}-day reminder`} to {m.to_email}{m.status === "failed" && m.error ? `: ${m.error}` : ""}</span><span className={m.status === "failed" ? "text-destructive" : undefined}>{m.status === "sent" ? format(parseISO(m.sent_at ?? m.created_at), "MMM d, h:mm a") : m.status === "failed" ? "Not sent" : "Sending"}</span></li>)}
          </ul>
        )}
      </div>
    </div>
  );
}
