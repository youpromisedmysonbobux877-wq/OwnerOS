"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, FileDown, FlaskConical, FolderOpen, LogOut, MessageSquare, Receipt, FileCheck2, CreditCard } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SimpleSelect } from "@/components/forms/form-utils";
import { ThemeToggle } from "@/components/app/theme-toggle";
import { EmptyState, ErrorState, Spinner } from "@/components/app/primitives";
import { FullScreenLoader } from "@/components/providers/guards";
import { STATE_BADGE } from "@/components/finance/invoices";
import { errorText, FileShare, LineItems, MessageThread, quoteBadge, shortDate, usePoll } from "@/components/client-portal/shared";
import { demoPortalApi, exactMoney, getPendingInvite, livePortalApi, type Portal, type PortalApi, type PortalData, type PortalInvoice, type PortalQuote } from "@/lib/client-portal";
import { invoiceBalance, invoiceState } from "@/lib/finance";
import { exportPdf } from "@/lib/pdf";
import { useSession } from "@/lib/session";
import type { Invoice } from "@/lib/types";

const asInvoice = (i: PortalInvoice) => ({ ...i, notes: null }) as unknown as Invoice;

/** Same layout as the owner's invoice PDF, but with exact amounts: clients pay from this. */
function clientInvoicePdf(inv: PortalInvoice, portal: Portal) {
  const money = (n: number) => exactMoney(n, portal.currency);
  const sub = inv.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  return exportPdf({
    title: `Invoice ${inv.number}`,
    subtitle: `Billed to ${portal.client_name} · Issued ${shortDate(inv.issue_date)} · Due ${shortDate(inv.due_date)}`,
    businessName: portal.business_name,
    filename: `${inv.number}.pdf`,
    sections: [
      { table: { head: ["Description", "Qty", "Unit price", "Amount"], align: ["left", "right", "right", "right"], body: inv.items.map((i) => [i.description, i.quantity, money(i.unit_price), money(i.quantity * i.unit_price)]) } },
      { table: { head: ["", "Amount"], align: ["left", "right"], body: [["Subtotal", money(sub)], [`Tax (${inv.tax_rate}%)`, money(inv.total - sub)], ["Total", money(inv.total)], ["Paid", money(inv.amount_paid)], ["Balance due", money(invoiceBalance(asInvoice(inv)))]] } },
    ],
  });
}

function InvoiceCard({ inv, portal }: { inv: PortalInvoice; portal: Portal }) {
  const [open, setOpen] = React.useState(false);
  const full = asInvoice(inv);
  const state = invoiceState(full);
  const balance = invoiceBalance(full);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-40 flex-1">
          <div className="flex items-center gap-2 text-[14px] font-semibold">{inv.number} <Badge variant={STATE_BADGE[state].variant}>{STATE_BADGE[state].label}</Badge></div>
          <div className="mt-0.5 text-xs text-muted-foreground">Issued {shortDate(inv.issue_date)} · due {shortDate(inv.due_date)}</div>
        </div>
        <div className="text-right">
          <div className="tabular text-[15px] font-semibold">{exactMoney(inv.total, portal.currency)}</div>
          {balance > 0.005 && balance < inv.total && <div className="tabular text-xs text-muted-foreground">{exactMoney(balance, portal.currency)} left to pay</div>}
        </div>
      </div>
      {open && (
        <div className="mt-4 grid gap-3">
          <LineItems items={inv.items} taxRate={inv.tax_rate} total={inv.total} currency={portal.currency} />
          {inv.payments.length > 0 && <div className="text-[13px] text-muted-foreground">{inv.payments.map((p, i) => <div key={i} className="flex justify-between"><span>Paid {shortDate(p.paid_at)}{p.method ? ` · ${p.method}` : ""}</span><span className="tabular">{exactMoney(p.amount, portal.currency)}</span></div>)}</div>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {inv.pay_path && <Button size="sm" asChild><a href={inv.pay_path}><CreditCard className="size-3.5" /> Pay {exactMoney(balance, portal.currency)}</a></Button>}
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "View details"}</Button>
        <Button size="sm" variant="ghost" onClick={() => void clientInvoicePdf(inv, portal).catch(() => toast.error("Couldn't create the PDF."))}><FileDown className="size-3.5" /> PDF</Button>
      </div>
    </Card>
  );
}

function QuoteCard({ quote, portal, onAnswer }: { quote: PortalQuote; portal: Portal; onAnswer: (approve: boolean) => void }) {
  const waiting = quote.status === "sent" && !quote.expired;
  const [open, setOpen] = React.useState(waiting);
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-40 flex-1">
          <div className="text-[14px] font-semibold">{quote.title}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">{quote.number} · {shortDate(quote.issue_date)}{quote.valid_until && quote.status === "sent" ? ` · valid until ${shortDate(quote.valid_until)}` : ""}</div>
        </div>
        {quoteBadge(quote.status, quote.expired)}
        <div className="tabular text-[15px] font-semibold">{exactMoney(quote.total, portal.currency)}</div>
      </div>
      {open && (
        <div className="mt-4 grid gap-3">
          <LineItems items={quote.items} taxRate={quote.tax_rate} total={quote.total} currency={portal.currency} />
          {quote.notes && <p className="text-[13px] whitespace-pre-wrap text-muted-foreground">{quote.notes}</p>}
        </div>
      )}
      {quote.responded_at && <p className="mt-3 text-xs text-muted-foreground">{quote.status === "approved" ? "Approved" : "Declined"} by {quote.responded_by_name} on {shortDate(quote.responded_at)}{quote.response_note ? `: “${quote.response_note}”` : ""}</p>}
      {quote.expired && <p className="mt-3 text-[13px] text-muted-foreground">This quote has expired. Send a message to ask for a new one.</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {waiting && <><Button size="sm" onClick={() => onAnswer(true)}>Approve quote</Button><Button size="sm" variant="outline" onClick={() => onAnswer(false)}>Decline</Button></>}
        {!waiting && <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "View details"}</Button>}
      </div>
    </Card>
  );
}

function AnswerDialog({ quote, approve, portal, onClose, onConfirm }: { quote: PortalQuote; approve: boolean; portal: Portal; onClose: () => void; onConfirm: (note: string) => Promise<void> }) {
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{approve ? "Approve" : "Decline"} {quote.title}?</DialogTitle>
          <DialogDescription>{approve ? `You're approving ${quote.number} for ${exactMoney(quote.total, portal.currency)}. ${portal.business_name} is told right away. Nothing is charged now.` : `${portal.business_name} is told right away and can send you a revised quote.`}</DialogDescription>
        </DialogHeader>
        <Textarea aria-label="Note" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} placeholder={approve ? "Add a note (optional)" : "What would you change? (optional)"} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
          <Button disabled={busy} onClick={async () => { setBusy(true); await onConfirm(note.trim()); setBusy(false); }}>{busy && <Spinner />} {approve ? "Approve quote" : "Decline quote"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PortalView({ api, portal, portals, onSwitch, demo, onExit }: { api: PortalApi; portal: Portal; portals: Portal[]; onSwitch: (id: string) => void; demo: boolean; onExit: () => void }) {
  const [data, setData] = React.useState<PortalData | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState("invoices");
  const [answer, setAnswer] = React.useState<{ quote: PortalQuote; approve: boolean } | null>(null);
  const load = React.useCallback(async () => {
    try { setData(await api.data(portal)); setError(null); } catch (e) { setError(errorText(e)); }
  }, [api, portal]);
  React.useEffect(() => { void load(); }, [load]);
  usePoll(() => void load());

  const unread = data?.messages.filter((m) => !m.from_client && !m.read_at).length ?? 0;
  React.useEffect(() => {
    if (tab !== "messages" || !unread) return;
    void api.markRead(portal).then(load).catch(() => {});
  }, [tab, unread, api, portal, load]);

  const open = data?.invoices.filter((i) => invoiceBalance(asInvoice(i)) > 0.005) ?? [];
  const due = open.reduce((s, i) => s + invoiceBalance(asInvoice(i)), 0);
  const overdue = open.filter((i) => invoiceState(asInvoice(i)) === "overdue").length;
  const waiting = data?.quotes.filter((q) => q.status === "sent" && !q.expired).length ?? 0;

  return (
    <div className="min-h-svh">
      {demo && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b bg-warning-soft px-4 py-1.5 text-center text-[12px] text-warning">
          <span className="inline-flex items-center gap-1.5 font-medium"><FlaskConical className="size-3.5" /> Demo: this is what a client sees. All figures are fictional.</span>
          <Link href="/clients?tab=portal" className="font-semibold underline underline-offset-2">Back to owner view</Link>
        </div>
      )}
      <header className="glass sticky top-0 z-30 border-b bg-[color-mix(in_oklab,var(--field-base)_62%,transparent)]">
        <div className="mx-auto flex h-14 max-w-4xl items-center gap-3 px-4 sm:px-6">
          {portal.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={portal.logo_url} alt="" className="size-7 rounded-md object-cover ring-1 ring-border" />
          ) : <span className="flex size-7 items-center justify-center rounded-md bg-primary text-[12px] font-semibold text-primary-foreground">{portal.business_name[0]}</span>}
          <div className="min-w-0 flex-1">
            {portals.length > 1 ? <SimpleSelect className="h-8 max-w-60" value={portal.id} onChange={(id) => id && onSwitch(id)} options={portals.map((p) => ({ value: p.id, label: `${p.business_name} (${p.client_name})` }))} /> : <div className="truncate text-[14px] font-semibold">{portal.business_name}</div>}
          </div>
          <ThemeToggle />
          <Button size="sm" variant="ghost" onClick={onExit}><LogOut className="size-3.5" /> <span className="hidden sm:inline">{demo ? "Exit demo" : "Sign out"}</span></Button>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.03em]">{portal.client_name}</h1>
        <p className="mt-1.5 text-[14px] text-muted-foreground">
          {!data ? "Loading your portal…" : due > 0 ? <>You have <span className="tabular font-medium text-foreground">{exactMoney(due, portal.currency)}</span> to pay{overdue > 0 && <span className="text-destructive">, {overdue === 1 ? "1 invoice is" : `${overdue} invoices are`} overdue</span>}{waiting > 0 && <>, and {waiting === 1 ? "1 quote" : `${waiting} quotes`} to review</>}.</> : waiting > 0 ? `You have ${waiting === 1 ? "1 quote" : `${waiting} quotes`} to review.` : "You're all caught up."}
        </p>
        {error && <div className="mt-6"><ErrorState message={error} onRetry={() => void load()} /></div>}
        {data && (
          <Tabs value={tab} onValueChange={setTab} className="mt-6">
            <TabsList>
              <TabsTrigger value="invoices"><Receipt className="max-sm:hidden" /> Invoices</TabsTrigger>
              <TabsTrigger value="quotes"><FileCheck2 className="max-sm:hidden" /> Quotes{waiting > 0 && <Badge variant="brand">{waiting}</Badge>}</TabsTrigger>
              <TabsTrigger value="files"><FolderOpen className="max-sm:hidden" /> Files</TabsTrigger>
              <TabsTrigger value="messages"><MessageSquare className="max-sm:hidden" /> Messages{unread > 0 && <Badge variant="brand">{unread}</Badge>}</TabsTrigger>
            </TabsList>
            <TabsContent value="invoices" className="grid gap-3">
              {data.invoices.length ? data.invoices.map((i) => <InvoiceCard key={i.id} inv={i} portal={portal} />) : <EmptyState icon={Receipt} title="No invoices yet" description={`Invoices from ${portal.business_name} appear here.`} />}
            </TabsContent>
            <TabsContent value="quotes" className="grid gap-3">
              {data.quotes.length ? data.quotes.map((q) => <QuoteCard key={q.id} quote={q} portal={portal} onAnswer={(approve) => setAnswer({ quote: q, approve })} />) : <EmptyState icon={FileText} title="No quotes yet" description={`Quotes from ${portal.business_name} appear here for you to approve.`} />}
            </TabsContent>
            <TabsContent value="files">
              <FileShare files={data.files} emptyText={`Files you share with ${portal.business_name} appear here.`} getUrl={api.fileUrl} onUpload={async (f) => { await api.upload(portal, f); await load(); }} />
            </TabsContent>
            <TabsContent value="messages">
              <MessageThread side="client" messages={data.messages} otherName={portal.business_name} onSend={async (b) => { await api.sendMessage(portal, b); await load(); }} />
            </TabsContent>
          </Tabs>
        )}
      </main>
      {answer && <AnswerDialog {...answer} portal={portal} onClose={() => setAnswer(null)} onConfirm={async (note) => {
        try { await api.respond(portal, answer.quote, answer.approve, note); toast.success(answer.approve ? "Quote approved" : "Quote declined"); } catch (e) { toast.error(errorText(e)); }
        setAnswer(null);
        await load();
      }} />}
    </div>
  );
}

export default function ClientPortalPage() {
  const { status, mode, role, store, business, signOut, setDemoRole } = useSession();
  const router = useRouter();
  const [portals, setPortals] = React.useState<Portal[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const demo = mode === "demo";
  const signedIn = ["ready", "client_portal", "needs_onboarding"].includes(status);

  const api = React.useMemo(() => (!demo ? livePortalApi : store && business && role === "owner" ? demoPortalApi(store, business) : null), [demo, store, business, role]);
  const load = React.useCallback(async () => {
    if (!api) return;
    try { setPortals(await api.list()); setError(null); } catch (e) { setError(errorText(e)); }
  }, [api]);

  React.useEffect(() => {
    if (status === "signed_out") router.replace("/login");
    else if (signedIn && !demo && getPendingInvite()) router.replace("/client/accept");
    else if (signedIn && demo && role !== "owner") setDemoRole("owner"); // the client demo reads the full sample workspace
    else if (signedIn) void load();
  }, [status, signedIn, demo, role, setDemoRole, router, load]);

  const exit = async () => { await signOut(); router.push("/login"); };
  if (error) return <div className="mx-auto max-w-md px-4 py-24"><ErrorState message={error} onRetry={() => void load()} /></div>;
  if (!signedIn || !portals || !api) return <FullScreenLoader label="Opening your portal…" />;
  const portal = portals.find((p) => p.id === activeId) ?? portals[0];
  if (!portal) return (
    <div className="mx-auto max-w-md px-4 py-24">
      <EmptyState icon={FolderOpen} title="No client portal for this login" description="Open the link in your invitation, or ask the business to invite this email address." action={<div className="flex gap-2">{status === "ready" && <Button size="sm" asChild><Link href="/dashboard">Go to OwnerOS</Link></Button>}<Button size="sm" variant="outline" onClick={() => void exit()}>Sign out</Button></div>} />
    </div>
  );
  return <PortalView key={portal.id} api={api} portal={portal} portals={portals} onSwitch={setActiveId} demo={demo} onExit={() => void exit()} />;
}
