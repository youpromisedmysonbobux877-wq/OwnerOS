"use client";
import * as React from "react";
import { addDays, format } from "date-fns";
import { Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Invoice, InvoiceItem } from "@/lib/types";
import { formatMoney } from "@/lib/utils";
import { SimpleSelect, useSubmit } from "./form-utils";

export function InvoiceForm({ open, onOpenChange, invoice, defaultClientId }: { open: boolean; onOpenChange: (o: boolean) => void; invoice?: Invoice | null; defaultClientId?: string | null }) {
  const store = useStore();
  const { business, mode } = useSession();
  const clients = useTable("clients").data;
  const products = useTable("products").data;
  const projects = useTable("projects").data;
  const invoices = useTable("invoices").data;
  const [v, setV] = React.useState<Partial<Invoice>>({});
  const [items, setItems] = React.useState<InvoiceItem[]>([]);
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!open) return;
    setError("");
    if (invoice) {
      setV(invoice);
      setItems(invoice.items);
    } else {
      const nums = invoices.map((i) => parseInt(i.number.replace(/\D/g, ""), 10)).filter((n) => !Number.isNaN(n));
      const next = (nums.length ? Math.max(...nums) : 1000) + 1;
      setV({ number: `INV-${next}`, issue_date: format(new Date(), "yyyy-MM-dd"), due_date: format(addDays(new Date(), 30), "yyyy-MM-dd"), status: "draft", tax_rate: 0, client_id: defaultClientId ?? null });
      setItems([{ description: "", quantity: 1, unit_price: 0, product_id: null }]);
    }
  }, [open, invoice, invoices, defaultClientId]);

  const subtotal = items.reduce((s, i) => s + (i.quantity || 0) * (i.unit_price || 0), 0);
  const total = Math.round(subtotal * (1 + (v.tax_rate ?? 0) / 100) * 100) / 100;
  const set = (k: keyof Invoice, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const setItem = (i: number, patch: Partial<InvoiceItem>) => setItems((arr) => arr.map((it, j) => (j === i ? { ...it, ...patch } : it)));

  const { pending, run } = useSubmit(async (status: Invoice["status"]) => {
    const payload = {
      client_id: v.client_id ?? null,
      project_id: v.project_id ?? null,
      number: v.number!,
      issue_date: v.issue_date!,
      due_date: v.due_date!,
      status,
      items: items.filter((i) => i.description.trim()),
      tax_rate: v.tax_rate ?? 0,
      total,
      notes: v.notes ?? null,
    };
    if (invoice) await store.update("invoices", invoice.id, payload);
    else await store.insert("invoices", { ...payload, amount_paid: 0, source: mode === "demo" ? "demo" : "manual" });
  }, invoice ? "Invoice updated" : "Invoice created");

  const submit = async (status: Invoice["status"]) => {
    if (!v.number?.trim()) return setError("Invoice number is required.");
    if (!items.some((i) => i.description.trim() && i.unit_price > 0)) return setError("Add at least one line item with a price.");
    if (v.due_date! < v.issue_date!) return setError("Due date can't be before the issue date.");
    if (await run(status)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{invoice ? `Edit ${invoice.number}` : "Create an invoice"}</DialogTitle>
          <DialogDescription>Invoices feed revenue, receivables, and client history automatically. OwnerOS records invoices; it never charges or moves money.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
          <Field label="Client" className="sm:col-span-2">
            <SimpleSelect value={v.client_id} onChange={(c) => set("client_id", c)} placeholder="Select client" options={clients.map((c) => ({ value: c.id, label: c.company ? `${c.company} — ${c.name}` : c.name }))} />
          </Field>
          <Field label="Project" className="sm:col-span-2">
            <SimpleSelect value={v.project_id} allowNone="No project" onChange={(c) => set("project_id", c)} options={projects.filter((p) => !v.client_id || p.client_id === v.client_id).map((p) => ({ value: p.id, label: p.name }))} />
          </Field>
          <Field label="Invoice #">
            <Input value={v.number ?? ""} onChange={(e) => set("number", e.target.value)} />
          </Field>
          <Field label="Issue date">
            <Input type="date" value={v.issue_date ?? ""} onChange={(e) => set("issue_date", e.target.value)} />
          </Field>
          <Field label="Due date">
            <Input type="date" value={v.due_date ?? ""} onChange={(e) => set("due_date", e.target.value)} />
          </Field>
          <Field label="Tax %">
            <Input type="number" min={0} step="0.01" value={v.tax_rate ?? 0} onChange={(e) => set("tax_rate", Number(e.target.value))} />
          </Field>
        </div>
        <div className="rounded-lg border">
          <div className="grid grid-cols-[1fr_70px_110px_100px_32px] gap-2 border-b bg-muted/50 px-3 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            <span>Item</span><span>Qty</span><span>Unit price</span><span className="text-right">Amount</span><span />
          </div>
          {items.map((it, i) => (
            <div key={i} className="grid grid-cols-[1fr_70px_110px_100px_32px] items-center gap-2 border-b px-3 py-2 last:border-0">
              <div className="flex gap-2">
                <Input
                  value={it.description}
                  placeholder="Description"
                  onChange={(e) => setItem(i, { description: e.target.value })}
                  list={`products-${i}`}
                  onBlur={(e) => {
                    const p = products.find((p) => p.name === e.target.value);
                    if (p) setItem(i, { product_id: p.id, unit_price: it.unit_price || p.price || 0 });
                  }}
                />
                <datalist id={`products-${i}`}>
                  {products.map((p) => <option key={p.id} value={p.name} />)}
                </datalist>
              </div>
              <Input type="number" min={0} value={it.quantity} onChange={(e) => setItem(i, { quantity: Number(e.target.value) })} />
              <Input type="number" min={0} step="0.01" value={it.unit_price} onChange={(e) => setItem(i, { unit_price: Number(e.target.value) })} />
              <span className="text-right text-sm tabular">{formatMoney(it.quantity * it.unit_price, business?.currency)}</span>
              <Button size="icon-sm" variant="ghost" onClick={() => setItems((a) => a.filter((_, j) => j !== i))} aria-label="Remove line">
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between px-3 py-2.5">
            <Button size="xs" variant="ghost" onClick={() => setItems((a) => [...a, { description: "", quantity: 1, unit_price: 0, product_id: null }])}>
              <Plus className="size-3.5" /> Add line
            </Button>
            <div className="text-right text-sm">
              <div className="text-muted-foreground">Subtotal <span className="ml-3 tabular text-foreground">{formatMoney(subtotal, business?.currency)}</span></div>
              <div className="mt-0.5 font-semibold">Total <span className="ml-3 tabular">{formatMoney(total, business?.currency)}</span></div>
            </div>
          </div>
        </div>
        <Field label="Notes">
          <Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="Payment terms, bank details, thank-you note…" className="min-h-14" />
        </Field>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="secondary" disabled={pending} onClick={() => submit("draft")}>Save as draft</Button>
          <Button disabled={pending} onClick={() => submit(invoice && invoice.status !== "draft" ? invoice.status : "sent")}>
            {invoice && invoice.status !== "draft" ? "Save" : "Mark as sent"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
