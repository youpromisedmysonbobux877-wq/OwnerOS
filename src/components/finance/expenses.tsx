"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { Plus, Search, Download, Paperclip, Repeat, Pencil, Trash2, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { EmptyState, LoadingBlock, SectionCard, SourceBadge } from "@/components/app/primitives";
import { BarList } from "@/components/app/charts";
import { SimpleSelect } from "@/components/forms/form-utils";
import { ExpenseForm, EXPENSE_CATEGORIES } from "@/components/forms/expense-form";
import { syncedFrom } from "@/lib/bank-link";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { expenseAnomalies, expenseCategories, lastMonths, monthKey, monthLabel } from "@/lib/finance";
import { downloadFile, formatMoney, formatPercent, toCsv } from "@/lib/utils";
import type { Expense } from "@/lib/types";

export function ExpensesPanel() {
  const store = useStore();
  const { business } = useSession();
  const settings = useSettings();
  const { data: expenses, loading } = useTable("expenses");
  const integrations = useTable("integrations").data;
  const cur = business?.currency ?? "USD";
  const months = lastMonths(12).reverse();
  const [month, setMonth] = React.useState<string | null>(null);
  const [cat, setCat] = React.useState<string | null>(null);
  const [recurringOnly, setRecurringOnly] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [form, setForm] = React.useState<{ open: boolean; expense?: Expense | null }>({ open: false });
  const anomalies = expenseAnomalies(expenses, settings.expense_spike_pct);
  const categories = Array.from(new Set([...EXPENSE_CATEGORIES, ...expenses.map((e) => e.category)]));

  const rows = expenses
    .filter((e) => !month || monthKey(e.date) === month)
    .filter((e) => !cat || e.category === cat)
    .filter((e) => !recurringOnly || e.recurring)
    .filter((e) => !q || `${e.vendor ?? ""} ${e.description ?? ""} ${e.category}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));
  const total = rows.reduce((s, e) => s + e.amount, 0);
  const recurring = expenses.filter((e) => e.recurring);
  const recurringMonthly = Array.from(new Map(recurring.map((e) => [`${e.vendor}-${e.category}`, e])).values()).reduce((s, e) => s + (e.recurrence === "yearly" ? e.amount / 12 : e.recurrence === "quarterly" ? e.amount / 3 : e.amount), 0);

  const openReceipt = async (path: string) => {
    const url = await store.adapter.fileUrl(path);
    if (url) window.open(url, "_blank", "noopener"); else toast.error("Receipt not available.");
  };
  const exportCsv = () => downloadFile(`expenses-${format(new Date(), "yyyy-MM-dd")}.csv`, toCsv(rows.map((e) => ({ Date: e.date, Vendor: e.vendor ?? "", Category: e.category, Description: e.description ?? "", Amount: e.amount, Recurring: e.recurring ? e.recurrence ?? "yes" : "", Source: e.source }))));

  return (
    <div className="grid gap-4">
      {anomalies.length > 0 && (
        <div className="rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-[13px]">
          <div className="flex items-center gap-2 font-medium text-warning"><TrendingUp className="size-4" /> Unusual spending in {monthLabel(anomalies[0].month)}</div>
          <ul className="mt-1.5 grid gap-1 text-foreground/80">
            {anomalies.map((a) => <li key={a.category}><button className="underline-offset-2 hover:underline" onClick={() => { setCat(a.category); setMonth(a.month); }}>{a.category}</button>: {formatMoney(a.amount, cur)} vs a 3-month average of {formatMoney(a.average, cur)} ({formatPercent(a.changePct, 0, true)})</li>)}
          </ul>
          <p className="mt-1.5 text-xs text-muted-foreground">Flagged when a category runs {settings.expense_spike_pct}% or more above its trailing average. Change the threshold in Settings.</p>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_320px]">
        <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-44 flex-1 sm:max-w-56"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search expenses" className="h-8 pl-8" /></div>
            <SimpleSelect className="h-8 w-36" value={month} allowNone="All months" onChange={setMonth} options={months.map((m) => ({ value: m, label: monthLabel(m) }))} />
            <SimpleSelect className="h-8 w-40" value={cat} allowNone="All categories" onChange={setCat} options={categories.map((c) => ({ value: c, label: c }))} />
            <Button size="sm" variant={recurringOnly ? "secondary" : "ghost"} onClick={() => setRecurringOnly((r) => !r)}><Repeat className="size-3.5" /> Recurring</Button>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="outline" onClick={exportCsv}><Download className="size-3.5" /> CSV</Button>
              <Button size="sm" onClick={() => setForm({ open: true, expense: null })}><Plus className="size-3.5" /> Add expense</Button>
            </div>
          </div>
          <div className="text-xs text-muted-foreground">{rows.length} expenses · <span className="tabular font-medium text-foreground">{formatMoney(total, cur)}</span></div>
          {loading ? <LoadingBlock /> : rows.length === 0 ? <EmptyState title="No expenses match" description="Try another filter, add an expense, or import a spreadsheet." /> : (
            <div className="max-h-[560px] overflow-auto surface rounded-xl border scrollbar-thin">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-card-solid"><TableRow><TableHead>Date</TableHead><TableHead>Vendor</TableHead><TableHead>Category</TableHead><TableHead className="text-right">Amount</TableHead><TableHead className="w-24" /></TableRow></TableHeader>
                <TableBody>
                  {rows.slice(0, 300).map((e) => (
                    <TableRow key={e.id}>
                      <TableCell className="tabular whitespace-nowrap text-muted-foreground">{format(parseISO(e.date), "MMM d, yyyy")}</TableCell>
                      <TableCell className="max-w-56">
                        <div className="truncate font-medium">{e.vendor ?? "—"}</div>
                        {e.description && <div className="truncate text-xs text-muted-foreground">{e.description}</div>}
                      </TableCell>
                      <TableCell><div className="flex flex-wrap items-center gap-1"><Badge variant="outline">{e.category}</Badge>{e.recurring && <Badge variant="brand"><Repeat className="size-2.5" />{e.recurrence ?? "recurring"}</Badge>}{e.source === "import" && <SourceBadge source="import" />}{syncedFrom(e, integrations) ? <Badge variant="outline" title="Change it there and OwnerOS updates on the next sync.">From {syncedFrom(e, integrations)}</Badge> : e.source === "connected" && <SourceBadge source="connected" />}</div></TableCell>
                      <TableCell className="tabular text-right">{formatMoney(e.amount, cur)}</TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-0.5">
                          {e.receipt_path && <Button size="icon-sm" variant="ghost" aria-label="View receipt" onClick={() => openReceipt(e.receipt_path!)}><Paperclip className="size-3.5" /></Button>}
                          {!syncedFrom(e, integrations) && <>
                          <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setForm({ open: true, expense: e })}><Pencil className="size-3.5" /></Button>
                          <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label="Delete"><Trash2 className="size-3.5" /></Button>} title="Delete this expense?" description="This is recorded in the audit log." destructive confirmLabel="Delete" onConfirm={async () => { await store.remove("expenses", e.id); toast.success("Expense deleted"); }} /></>}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          {rows.length > 300 && <p className="text-xs text-muted-foreground">Showing the latest 300. Narrow the filters or export CSV for the full list.</p>}
        </div>
        <div className="grid content-start gap-4">
          <SectionCard title="By category" description={month ? monthLabel(month) : "Last 12 months"}>
            <BarList items={expenseCategories(month ? expenses.filter((e) => monthKey(e.date) === month) : expenses)} currency={cur} color="var(--chart-2)" onSelect={undefined} />
          </SectionCard>
          <SectionCard title="Recurring costs" description="Estimated monthly run-rate">
            <div className="tabular text-xl font-semibold">{formatMoney(recurringMonthly, cur)}<span className="text-sm font-normal text-muted-foreground"> / mo</span></div>
            <p className="mt-1 text-xs text-muted-foreground">From {new Set(recurring.map((e) => `${e.vendor}-${e.category}`)).size} recurring expenses.</p>
          </SectionCard>
        </div>
      </div>
      <ExpenseForm open={form.open} onOpenChange={(o) => setForm({ open: o })} expense={form.expense} />
    </div>
  );
}
