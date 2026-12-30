"use client";
import * as React from "react";
import { addDays, format } from "date-fns";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/app/primitives";
import { useSubmit } from "@/components/forms/form-utils";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { exactMoney, nextNumber } from "@/lib/client-portal";
import type { Client, InvoiceItem, Quote } from "@/lib/types";

const blank = (): InvoiceItem => ({ description: "", quantity: 1, unit_price: 0 });

export function QuoteForm({ open, onOpenChange, client, quote, onSent }: { open: boolean; onOpenChange: (o: boolean) => void; client: Client; quote?: Quote | null; onSent: (q: Quote) => void }) {
  const store = useStore();
  const { business, mode } = useSession();
  const products = useTable("products").data;
  const cur = business?.currency ?? "USD";
  const [v, setV] = React.useState({ title: "", number: "", valid_until: "", tax_rate: 0, notes: "" });
  const [items, setItems] = React.useState<InvoiceItem[]>([blank()]);
  const [error, setError] = React.useState("");
  const [wasOpen, setWasOpen] = React.useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setError("");
      setV(quote ? { title: quote.title, number: quote.number, valid_until: quote.valid_until ?? "", tax_rate: quote.tax_rate, notes: quote.notes ?? "" }
        : { title: "", number: nextNumber("Q", store.get("quotes").map((q) => q.number)), valid_until: format(addDays(new Date(), 30), "yyyy-MM-dd"), tax_rate: 0, notes: "" });
      setItems(quote?.items.length ? quote.items : [blank()]);
    }
  }
  const set = (patch: Partial<typeof v>) => setV((s) => ({ ...s, ...patch }));
  const setItem = (i: number, patch: Partial<InvoiceItem>) => setItems((a) => a.map((it, j) => (j === i ? { ...it, ...patch } : it)));
  const filled = items.filter((i) => i.description.trim());
  const total = Math.round(filled.reduce((s, i) => s + i.quantity * i.unit_price, 0) * (1 + v.tax_rate / 100) * 100) / 100;

  const { pending, run } = useSubmit(async (status: "draft" | "sent") => {
    const payload = { title: v.title.trim(), number: v.number.trim(), valid_until: v.valid_until || null, tax_rate: v.tax_rate, notes: v.notes.trim() || null, items: filled, total, status };
    const saved = quote
      ? await store.update("quotes", quote.id, payload)
      : await store.insert("quotes", { ...payload, client_id: client.id, issue_date: format(new Date(), "yyyy-MM-dd"), revision: 1, sent_at: null, responded_at: null, responded_by_name: null, responded_by_email: null, response_note: null, invoice_id: null, source: mode === "demo" ? "demo" : "manual" });
    if (status === "sent") onSent(saved);
  });
  const submit = async (status: "draft" | "sent") => {
    if (!v.title.trim() || !v.number.trim()) return setError("Add a title and a quote number.");
    if (!filled.length || total <= 0) return setError("Add at least one line item with a price.");
    if (filled.some((i) => !(i.quantity >= 0) || !(i.unit_price >= 0))) return setError("Quantities and prices can't be negative.");
    if (v.valid_until && v.valid_until < (quote?.issue_date ?? format(new Date(), "yyyy-MM-dd"))) return setError("The last valid day can't be in the past.");
    setError("");
    if (await run(status)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{quote ? `Edit ${quote.number}` : `New quote for ${client.company ?? client.name}`}</DialogTitle>
          <DialogDescription>Drafts stay private. Once sent, the client can approve or decline it in their portal.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <Field label="Title" className="sm:col-span-4"><Input aria-label="Title" value={v.title} maxLength={200} onChange={(e) => set({ title: e.target.value })} placeholder="Website redesign" /></Field>
          <Field label="Quote #"><Input aria-label="Quote number" value={v.number} onChange={(e) => set({ number: e.target.value })} /></Field>
          <Field label="Valid until" className="sm:col-span-2"><Input aria-label="Valid until" type="date" value={v.valid_until} onChange={(e) => set({ valid_until: e.target.value })} /></Field>
          <Field label="Tax %"><Input aria-label="Tax percent" type="number" min={0} step="0.01" value={v.tax_rate} onChange={(e) => set({ tax_rate: Number(e.target.value) })} /></Field>
        </div>
        <div className="grid gap-2 rounded-lg border p-3">
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_64px_100px_32px] items-center gap-2">
              <Input aria-label="Item description" value={it.description} placeholder="Item" list="quote-products" onChange={(e) => setItem(i, { description: e.target.value })}
                onBlur={(e) => { const p = products.find((x) => x.name === e.target.value); if (p) setItem(i, { product_id: p.id, unit_price: it.unit_price || p.price || 0 }); }} />
              <Input aria-label="Quantity" type="number" min={0} value={it.quantity} onChange={(e) => setItem(i, { quantity: Number(e.target.value) })} />
              <Input aria-label="Unit price" type="number" min={0} step="0.01" value={it.unit_price} onChange={(e) => setItem(i, { unit_price: Number(e.target.value) })} />
              <Button size="icon-sm" variant="ghost" aria-label="Remove line" disabled={items.length === 1} onClick={() => setItems((a) => a.filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></Button>
            </div>
          ))}
          <datalist id="quote-products">{products.map((p) => <option key={p.id} value={p.name} />)}</datalist>
          <div className="flex items-center justify-between">
            <Button size="xs" variant="ghost" onClick={() => setItems((a) => [...a, blank()])}><Plus className="size-3.5" /> Add line</Button>
            <span className="text-sm font-semibold">Total <span className="tabular ml-2">{exactMoney(total, cur)}</span></span>
          </div>
        </div>
        <Field label="Notes for the client"><Textarea aria-label="Notes for the client" value={v.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Scope, timing, payment terms" className="min-h-14" /></Field>
        {quote?.status === "sent" && <p className="text-xs text-muted-foreground">The client sees the new version right away and can only approve this version.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          {quote?.status !== "sent" && <Button variant="secondary" disabled={pending} onClick={() => submit("draft")}>Save as draft</Button>}
          <Button disabled={pending} onClick={() => submit("sent")}>{quote?.status === "sent" ? "Save and resend" : "Send to client"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
