"use client";
import * as React from "react";
import { format } from "date-fns";
import { Paperclip } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Expense } from "@/lib/types";
import { SimpleSelect, useSubmit } from "./form-utils";

export const EXPENSE_CATEGORIES = ["Payroll", "Rent & facilities", "Software", "Contractors", "Marketing", "Travel", "Meals", "Equipment", "Insurance", "Taxes & fees", "Utilities", "Other"];

export function ExpenseForm({ open, onOpenChange, expense }: { open: boolean; onOpenChange: (o: boolean) => void; expense?: Expense | null }) {
  const store = useStore();
  const { mode, business } = useSession();
  const vendors = useTable("vendors").data;
  const [v, setV] = React.useState<Partial<Expense>>({});
  const [file, setFile] = React.useState<File | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (open) {
      setV(expense ?? { date: format(new Date(), "yyyy-MM-dd"), category: "Other", recurring: false, recurrence: null });
      setFile(null);
      setError("");
    }
  }, [open, expense]);
  const set = (k: keyof Expense, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const { pending, run } = useSubmit(async () => {
    let receipt_path = v.receipt_path ?? null;
    if (file) receipt_path = await store.adapter.uploadFile(business!.id, file, "receipts");
    const payload = {
      date: v.date!,
      vendor: v.vendor || null,
      category: v.category!,
      amount: Number(v.amount),
      description: v.description || null,
      recurring: !!v.recurring,
      recurrence: v.recurring ? v.recurrence ?? "monthly" : null,
      receipt_path,
    };
    if (expense) await store.update("expenses", expense.id, payload);
    else await store.insert("expenses", { ...payload, source: mode === "demo" ? "demo" : "manual" });
  }, expense ? "Expense updated" : "Expense added");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!v.amount || Number(v.amount) <= 0) return setError("Enter an amount greater than zero.");
    if (!v.date) return setError("Choose a date.");
    if (await run(undefined)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{expense ? "Edit expense" : "Add an expense"}</DialogTitle>
          <DialogDescription>Categorized expenses power spending trends and unusual-change alerts.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Amount">
              <Input type="number" min={0} step="0.01" value={v.amount ?? ""} onChange={(e) => set("amount", e.target.value)} autoFocus />
            </Field>
            <Field label="Date">
              <Input type="date" value={v.date ?? ""} onChange={(e) => set("date", e.target.value)} />
            </Field>
            <Field label="Category">
              <SimpleSelect value={v.category} onChange={(c) => set("category", c)} options={EXPENSE_CATEGORIES.map((c) => ({ value: c, label: c }))} />
            </Field>
            <Field label="Vendor">
              <Input value={v.vendor ?? ""} list="vendor-list" onChange={(e) => set("vendor", e.target.value)} />
              <datalist id="vendor-list">{vendors.map((x) => <option key={x.id} value={x.name} />)}</datalist>
            </Field>
          </div>
          <Field label="Description">
            <Input value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} />
          </Field>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={!!v.recurring} onCheckedChange={(c) => set("recurring", c)} /> Recurring
            </label>
            {v.recurring && (
              <SimpleSelect className="w-36" value={v.recurrence ?? "monthly"} onChange={(c) => set("recurrence", c)} options={[{ value: "monthly", label: "Monthly" }, { value: "quarterly", label: "Quarterly" }, { value: "yearly", label: "Yearly" }]} />
            )}
          </div>
          <Field label="Receipt" hint={mode === "demo" ? "Demo mode keeps receipts only for this browser tab." : "PDF or image, stored privately."}>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground hover:bg-muted/50">
              <Paperclip className="size-4" />
              <span className="truncate">{file?.name ?? (v.receipt_path ? "Receipt attached — replace" : "Attach a receipt")}</span>
              <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{expense ? "Save" : "Add expense"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
