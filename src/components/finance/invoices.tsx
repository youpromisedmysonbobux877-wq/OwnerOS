"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { Plus, Search, FileDown, Download, MoreHorizontal, Pencil, Send, Ban, Wallet, Trash2, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { EmptyState, Field, LoadingBlock, SourceBadge } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { InvoiceForm } from "@/components/forms/invoice-form";
import { InvoiceOnline, useSendInvoice } from "./online-payments";
import { syncedFrom } from "@/lib/bank-link";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { invoiceBalance, invoiceState, daysOverdue, type InvoiceState } from "@/lib/finance";
import { exportPdf } from "@/lib/pdf";
import { cn, downloadFile, formatMoney, toCsv } from "@/lib/utils";
import type { Invoice } from "@/lib/types";

export const STATE_BADGE: Record<InvoiceState, { label: string; variant: "outline" | "success" | "danger" | "warning" | "brand" | "default" }> = {
  draft: { label: "Draft", variant: "outline" },
  open: { label: "Open", variant: "brand" },
  partial: { label: "Partially paid", variant: "warning" },
  overdue: { label: "Overdue", variant: "danger" },
  paid: { label: "Paid", variant: "success" },
  void: { label: "Void", variant: "outline" },
};

const FILTERS: { id: "all" | InvoiceState | "outstanding"; label: string }[] = [
  { id: "all", label: "All" }, { id: "outstanding", label: "Outstanding" }, { id: "overdue", label: "Overdue" }, { id: "draft", label: "Drafts" }, { id: "paid", label: "Paid" },
];

function RecordPayment({ invoice, onClose }: { invoice: Invoice | null; onClose: () => void }) {
  const store = useStore();
  const { business } = useSession();
  const [amount, setAmount] = React.useState("");
  const [date, setDate] = React.useState("");
  const [method, setMethod] = React.useState<string | null>("Bank transfer");
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (invoice) { setAmount(invoiceBalance(invoice).toFixed(2)); setDate(format(new Date(), "yyyy-MM-dd")); setErr(""); } }, [invoice]);
  if (!invoice) return null;
  const bal = invoiceBalance(invoice);
  const save = async () => {
    const a = Number(amount);
    if (!(a > 0)) return setErr("Enter an amount greater than zero.");
    if (a > bal + 0.005) return setErr(`That's more than the balance of ${formatMoney(bal, business?.currency)}.`);
    setBusy(true);
    try {
      // An online payment may have arrived since this page loaded; adding to a stale total would erase it.
      await store.refresh("invoices");
      const current = store.get("invoices").find((i) => i.id === invoice.id) ?? invoice;
      if (a > invoiceBalance(current) + 0.005) return setErr(`A payment just came in. The balance is now ${formatMoney(invoiceBalance(current), business?.currency)}.`);
      await store.insert("payments", { invoice_id: invoice.id, amount: a, paid_at: date, method });
      const paid = current.amount_paid + a;
      await store.update("invoices", invoice.id, { amount_paid: paid, status: paid >= current.total - 0.005 ? "paid" : "partial" });
      toast.success("Payment recorded");
      onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a payment for {invoice.number}</DialogTitle>
          <DialogDescription>Logs money you already received another way. Payments made through a pay link are recorded for you.</DialogDescription>
        </DialogHeader>
        <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <Field label="Amount received" hint={`Balance due ${formatMoney(bal, business?.currency)}`}><Input type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus /></Field>
          <Field label="Date received"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Method" className="sm:col-span-2"><SimpleSelect value={method} onChange={setMethod} options={["Bank transfer", "ACH", "Card", "Check", "Cash", "Other"].map((m) => ({ value: m, label: m }))} /></Field>
          {err && <p className="text-sm text-destructive sm:col-span-2">{err}</p>}
          <DialogFooter className="sm:col-span-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Record payment"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export async function invoicePdf(inv: Invoice, clientName: string, businessName: string, currency: string) {
  const sub = inv.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  await exportPdf({
    title: `Invoice ${inv.number}`,
    subtitle: `Billed to ${clientName} · Issued ${format(parseISO(inv.issue_date), "MMM d, yyyy")} · Due ${format(parseISO(inv.due_date), "MMM d, yyyy")}`,
    businessName,
    filename: `${inv.number}.pdf`,
    sections: [
      { table: { head: ["Description", "Qty", "Unit price", "Amount"], align: ["left", "right", "right", "right"], body: inv.items.map((i) => [i.description, i.quantity, formatMoney(i.unit_price, currency), formatMoney(i.quantity * i.unit_price, currency)]) } },
      { table: { head: ["", "Amount"], align: ["left", "right"], body: [["Subtotal", formatMoney(sub, currency)], [`Tax (${inv.tax_rate}%)`, formatMoney(inv.total - sub, currency)], ["Total", formatMoney(inv.total, currency)], ["Paid", formatMoney(inv.amount_paid, currency)], ["Balance due", formatMoney(invoiceBalance(inv), currency)]] } },
      ...(inv.notes ? [{ heading: "Notes", paragraphs: [inv.notes] }] : []),
    ],
  });
}

function InvoiceDetail({ invoice, onClose, onEdit, onPay }: { invoice: Invoice | null; onClose: () => void; onEdit: (i: Invoice) => void; onPay: (i: Invoice) => void }) {
  const { business } = useSession();
  const clients = useTable("clients").data;
  const payments = useTable("payments").data;
  const cur = business?.currency ?? "USD";
  const integrations = useTable("integrations").data;
  if (!invoice) return null;
  const synced = syncedFrom(invoice, integrations);
  const st = invoiceState(invoice);
  const client = clients.find((c) => c.id === invoice.client_id);
  const pays = payments.filter((p) => p.invoice_id === invoice.id).sort((a, b) => b.paid_at.localeCompare(a.paid_at));
  const sub = invoice.items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-xl">
        <SheetHeader className="border-b px-6 py-5">
          <div className="flex items-center gap-2"><Badge variant={STATE_BADGE[st].variant}>{STATE_BADGE[st].label}</Badge><SourceBadge source={invoice.source} /></div>
          <SheetTitle className="mt-2 text-lg">{invoice.number}</SheetTitle>
          <SheetDescription>{client ? client.company ?? client.name : "No client"} · issued {format(parseISO(invoice.issue_date), "MMM d, yyyy")} · due {format(parseISO(invoice.due_date), "MMM d, yyyy")}{st === "overdue" && ` · ${daysOverdue(invoice)} days overdue`}</SheetDescription>
        </SheetHeader>
        <div className="grid gap-6 px-6 py-5">
          <div className="grid grid-cols-3 gap-3">
            {[["Total", invoice.total], ["Paid", invoice.amount_paid], ["Balance", invoiceBalance(invoice)]].map(([l, v]) => (
              <div key={l as string} className="rounded-xl border px-3 py-2.5"><div className="text-xs text-muted-foreground">{l}</div><div className="tabular mt-0.5 font-semibold">{formatMoney(v as number, cur)}</div></div>
            ))}
          </div>
          <div>
            <div className="mb-2 text-[12.5px] font-medium">Line items</div>
            <div className="divide-y rounded-xl border text-[13px]">
              {invoice.items.map((it, i) => (
                <div key={i} className="flex items-center justify-between gap-3 px-3 py-2"><span className="min-w-0 truncate">{it.description} <span className="text-muted-foreground">× {it.quantity}</span></span><span className="tabular">{formatMoney(it.quantity * it.unit_price, cur)}</span></div>
              ))}
              {invoice.tax_rate > 0 && <div className="flex justify-between px-3 py-2 text-muted-foreground"><span>Tax {invoice.tax_rate}%</span><span className="tabular">{formatMoney(invoice.total - sub, cur)}</span></div>}
            </div>
          </div>
          <div>
            <div className="mb-2 text-[12.5px] font-medium">Payment history</div>
            {pays.length === 0 ? <p className="text-[13px] text-muted-foreground">No payments recorded yet.</p> : (
              <div className="divide-y rounded-xl border text-[13px]">
                {pays.map((p) => <div key={p.id} className="flex justify-between px-3 py-2"><span>{format(parseISO(p.paid_at), "MMM d, yyyy")} <span className="text-muted-foreground">· {p.method ?? "Payment"}</span></span><span className="tabular">{formatMoney(p.amount, cur)}</span></div>)}
              </div>
            )}
          </div>
          <InvoiceOnline key={invoice.id} invoice={invoice} open={["open", "partial", "overdue"].includes(st)} />
          {invoice.notes && <div><div className="mb-1 text-[12.5px] font-medium">Notes</div><p className="text-[13px] text-muted-foreground">{invoice.notes}</p></div>}
          <div className="flex flex-wrap gap-2">
            {synced && <p className="w-full text-xs text-muted-foreground">This invoice comes from {synced}. Change it or record payments there, and OwnerOS updates on the next sync.</p>}
            {!synced && ["open", "partial", "overdue"].includes(st) && <Button size="sm" onClick={() => onPay(invoice)}><Wallet className="size-3.5" /> Record payment</Button>}
            {!synced && st !== "void" && <Button size="sm" variant="outline" onClick={() => onEdit(invoice)}><Pencil className="size-3.5" /> Edit</Button>}
            <Button size="sm" variant="outline" onClick={() => invoicePdf(invoice, client?.company ?? client?.name ?? "Client", business?.name ?? "", cur)}><FileDown className="size-3.5" /> PDF</Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function InvoicesPanel() {
  const store = useStore();
  const { business } = useSession();
  const { data: invoices, loading } = useTable("invoices");
  const clients = useTable("clients").data;
  const integrations = useTable("integrations").data;
  const locked = (i: Invoice) => !!syncedFrom(i, integrations);
  const cur = business?.currency ?? "USD";
  const [filter, setFilter] = React.useState<(typeof FILTERS)[number]["id"]>("all");
  const [q, setQ] = React.useState("");
  const [form, setForm] = React.useState<{ open: boolean; invoice?: Invoice | null }>({ open: false });
  const [detail, setDetail] = React.useState<string | null>(null);
  const [paying, setPaying] = React.useState<Invoice | null>(null);
  const clientName = (id: string | null) => { const c = clients.find((x) => x.id === id); return c ? c.company ?? c.name : "—"; };

  const rows = invoices
    .map((i) => ({ i, st: invoiceState(i) }))
    .filter(({ i, st }) => (filter === "all" ? true : filter === "outstanding" ? ["open", "partial", "overdue"].includes(st) : st === filter))
    .filter(({ i }) => !q || `${i.number} ${clientName(i.client_id)}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.i.issue_date.localeCompare(a.i.issue_date));
  const recentPaid = useRecentPaid();
  const send = useSendInvoice();
  const outstanding = invoices.filter((i) => ["open", "partial", "overdue"].includes(invoiceState(i)));
  const overdue = outstanding.filter((i) => invoiceState(i) === "overdue");

  const exportCsv = () => downloadFile(`invoices-${format(new Date(), "yyyy-MM-dd")}.csv`, toCsv(rows.map(({ i, st }) => ({ Number: i.number, Client: clientName(i.client_id), Issued: i.issue_date, Due: i.due_date, Status: STATE_BADGE[st].label, Total: i.total, Paid: i.amount_paid, Balance: invoiceBalance(i), Source: i.source }))));

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Outstanding", formatMoney(outstanding.reduce((s, i) => s + invoiceBalance(i), 0), cur), `${outstanding.length} invoices`],
          ["Overdue", formatMoney(overdue.reduce((s, i) => s + invoiceBalance(i), 0), cur), `${overdue.length} invoices`],
          ["Paid last 30 days", formatMoney(recentPaid, cur), "cash received"],
          ["Drafts", String(invoices.filter((i) => i.status === "draft").length), "not sent yet"],
        ].map(([l, v, s]) => (
          <div key={l} className="surface rounded-xl border px-4 py-3"><div className="text-xs text-muted-foreground">{l}</div><div className="tabular mt-0.5 text-lg font-semibold">{v}</div><div className="text-xs text-muted-foreground">{s}</div></div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex surface rounded-lg border p-0.5">
          {FILTERS.map((f) => <button key={f.id} onClick={() => setFilter(f.id)} className={cn("rounded-md px-2.5 py-1 text-[12.5px] font-medium text-muted-foreground transition", filter === f.id && "bg-secondary text-foreground")}>{f.label}</button>)}
        </div>
        <div className="relative min-w-48 flex-1 sm:max-w-64"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search invoices" className="h-8 pl-8" /></div>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={exportCsv}><Download className="size-3.5" /> CSV</Button>
          <Button size="sm" onClick={() => setForm({ open: true, invoice: null })}><Plus className="size-3.5" /> New invoice</Button>
        </div>
      </div>
      {loading ? <LoadingBlock /> : rows.length === 0 ? <EmptyState title="No invoices here" description="Create an invoice or import them from a spreadsheet." /> : (
        <div className="overflow-x-auto surface rounded-xl border scrollbar-thin">
          <Table>
            <TableHeader><TableRow><TableHead>Invoice</TableHead><TableHead>Client</TableHead><TableHead>Issued</TableHead><TableHead>Due</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Total</TableHead><TableHead className="text-right">Balance</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
            <TableBody>
              {rows.map(({ i, st }) => (
                <TableRow key={i.id} className="cursor-pointer" onClick={() => setDetail(i.id)}>
                  <TableCell className="font-medium">{i.number}</TableCell>
                  <TableCell className="max-w-48 truncate">{clientName(i.client_id)}</TableCell>
                  <TableCell className="tabular text-muted-foreground">{format(parseISO(i.issue_date), "MMM d")}</TableCell>
                  <TableCell className={cn("tabular", st === "overdue" ? "text-danger" : "text-muted-foreground")}>{format(parseISO(i.due_date), "MMM d")}{st === "overdue" && ` · ${daysOverdue(i)}d`}</TableCell>
                  <TableCell><Badge variant={STATE_BADGE[st].variant}>{STATE_BADGE[st].label}</Badge></TableCell>
                  <TableCell className="tabular text-right">{formatMoney(i.total, cur)}</TableCell>
                  <TableCell className="tabular text-right">{formatMoney(invoiceBalance(i), cur)}</TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label="Invoice actions"><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {!locked(i) && ["open", "partial", "overdue"].includes(st) && <DropdownMenuItem onClick={() => setPaying(i)}><Wallet className="size-3.5" /> Record payment</DropdownMenuItem>}
                        {!["void", "paid"].includes(st) && <DropdownMenuItem onClick={() => void send(i)}><Mail className="size-3.5" /> Email to client</DropdownMenuItem>}
                        {!locked(i) && st === "draft" && <DropdownMenuItem onClick={async () => { await store.update("invoices", i.id, { status: "sent" }); toast.success(`${i.number} marked as sent`); }}><Send className="size-3.5" /> Mark as sent</DropdownMenuItem>}
                        {!locked(i) && st !== "void" && <DropdownMenuItem onClick={() => setForm({ open: true, invoice: i })}><Pencil className="size-3.5" /> Edit</DropdownMenuItem>}
                        <DropdownMenuItem onClick={() => invoicePdf(i, clientName(i.client_id), business?.name ?? "", cur)}><FileDown className="size-3.5" /> Download PDF</DropdownMenuItem>
                        {!locked(i) && <DropdownMenuSeparator />}
                        {!locked(i) && st !== "void" && st !== "paid" && <DropdownMenuItem onClick={async () => { await store.update("invoices", i.id, { status: "void" }); toast.success(`${i.number} voided`); }}><Ban className="size-3.5" /> Void</DropdownMenuItem>}
                        {!locked(i) && st === "draft" && <ConfirmDialog trigger={<DropdownMenuItem destructive onSelect={(e) => e.preventDefault()}><Trash2 className="size-3.5" /> Delete draft</DropdownMenuItem>} title={`Delete ${i.number}?`} destructive confirmLabel="Delete" onConfirm={async () => { await store.remove("invoices", i.id); toast.success("Draft deleted"); }} />}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <InvoiceForm open={form.open} onOpenChange={(o) => setForm({ open: o })} invoice={form.invoice} />
      <InvoiceDetail invoice={invoices.find((i) => i.id === detail) ?? null} onClose={() => setDetail(null)} onEdit={(i) => { setDetail(null); setForm({ open: true, invoice: i }); }} onPay={(i) => setPaying(i)} />
      <RecordPayment invoice={paying} onClose={() => setPaying(null)} />
    </div>
  );
}

function useRecentPaid() {
  const payments = useTable("payments").data;
  const [since] = React.useState(() => Date.now() - 30 * 86400000);
  return payments.filter((p) => parseISO(p.paid_at).getTime() >= since).reduce((s, p) => s + p.amount, 0);
}
