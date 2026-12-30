"use client";
import * as React from "react";
import { format, parseISO } from "date-fns";
import { DollarSign, TrendingUp, Receipt, PiggyBank, Percent, Landmark, FileWarning, CreditCard, FileDown, Download, Info } from "lucide-react";
import { StatCard, SectionCard, SourceBadge, EmptyState } from "@/components/app/primitives";
import { TrendChart, BarsChart, BarList, SERIES } from "@/components/app/charts";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip } from "@/components/ui/tooltip";
import { useFinance } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useTable } from "@/lib/data/store";
import { useRouter } from "next/navigation";
import {
  monthlySeries, revenueByClient, revenueByProduct, expenseCategories, forecast, invoiceBalance, invoiceState, daysOverdue, pctChange, type MonthRow,
} from "@/lib/finance";
import { exportPdf } from "@/lib/pdf";
import { cn, downloadFile, formatMoney, formatPercent, toCsv } from "@/lib/utils";

function useCur() {
  const { business } = useSession();
  return business?.currency ?? "USD";
}

function Source() {
  const { mode } = useSession();
  const { invoices, expenses, records } = useFinance();
  if (mode === "demo") return <SourceBadge source="demo" />;
  const rows: { source: string }[] = [...invoices, ...expenses, ...records];
  const synced = rows.some((r) => r.source === "connected");
  const entered = !synced || rows.some((r) => r.source !== "connected");
  return <span className="inline-flex flex-wrap gap-1">{synced && <SourceBadge source="connected" />}{entered && <SourceBadge source="manual" />}</span>;
}

/* ───────────────────────── Overview ───────────────────────── */
export function OverviewPanel() {
  const { summary: s, loading } = useFinance();
  const cur = useCur();
  const full = s.series.slice(0, -1);
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard loading={loading} label="Revenue · last 12 months" icon={DollarSign} value={formatMoney(s.totalRevenue12, cur, true)} hint="invoiced, excl. drafts" />
        <StatCard loading={loading} label="Revenue · last month" icon={TrendingUp} value={formatMoney(s.lastMonthRevenue, cur, true)} delta={s.monthRevenueChange} deltaLabel="vs prior month" />
        <StatCard loading={loading} label="Expenses · last month" icon={Receipt} value={formatMoney(s.lastMonthExpenses, cur, true)} delta={s.monthExpenseChange} invert deltaLabel="vs prior month" />
        <StatCard loading={loading} label="Net profit · last month" icon={PiggyBank} value={formatMoney(s.monthProfit, cur, true)} hint={s.monthMargin == null ? undefined : `${formatPercent(s.monthMargin, 1)} margin`} />
        <StatCard loading={loading} label="Profit margin · 12 months" icon={Percent} value={s.margin12 == null ? "—" : formatPercent(s.margin12, 1)} />
        <StatCard loading={loading} label="Cash balance" icon={Landmark} value={s.cashBalance == null ? "Not connected" : formatMoney(s.cashBalance, cur, true)} hint={s.cashBalance == null ? "Connect a bank or import balances" : s.cashBalanceFrom === "bank" ? "from your bank" : s.cashBalanceFrom === "books" ? "from your accounting software" : "latest recorded"} />
        <StatCard loading={loading} label="Accounts receivable" icon={FileWarning} value={formatMoney(s.receivable, cur, true)} hint={`${formatMoney(s.overdueAmount, cur, true)} overdue`} />
        <StatCard loading={loading} label="Accounts payable" icon={CreditCard} value={s.payable == null ? "—" : formatMoney(s.payable, cur, true)} hint={s.payable == null ? "Import or connect accounting" : "latest recorded"} />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="Revenue vs expenses" description="Monthly, last 12 months" tag={<Source />}>
          <TrendChart data={s.series} currency={cur} series={[{ key: "revenue", label: "Revenue", color: SERIES[0] }, { key: "expenses", label: "Expenses", color: SERIES[1] }]} />
        </SectionCard>
        <SectionCard title="Cash flow" description="Cash collected vs cash spent each month" tag={<Source />}>
          <BarsChart data={s.series} currency={cur} series={[{ key: "collected", label: "Collected", color: SERIES[2] }, { key: "cashOut", label: "Spent", color: SERIES[1] }]} />
        </SectionCard>
      </div>
      <SectionCard title="Monthly comparison" description="Each completed month against the one before it" contentClassName="px-0 pb-2">
        <MonthTable rows={full.slice(-6).reverse()} cur={cur} />
      </SectionCard>
    </div>
  );
}

function MonthTable({ rows, cur }: { rows: MonthRow[]; cur: string }) {
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <Table>
        <TableHeader><TableRow><TableHead className="pl-5">Month</TableHead><TableHead className="text-right">Revenue</TableHead><TableHead className="text-right">Expenses</TableHead><TableHead className="text-right">Profit</TableHead><TableHead className="text-right">Margin</TableHead><TableHead className="pr-5 text-right">Collected</TableHead></TableRow></TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key}>
              <TableCell className="pl-5 font-medium">{format(parseISO(r.key + "-01"), "MMMM yyyy")}</TableCell>
              <TableCell className="tabular text-right">{formatMoney(r.revenue, cur)}</TableCell>
              <TableCell className="tabular text-right">{formatMoney(r.expenses, cur)}</TableCell>
              <TableCell className={cn("tabular text-right", r.profit < 0 && "text-danger")}>{formatMoney(r.profit, cur)}</TableCell>
              <TableCell className="tabular text-right">{r.revenue > 0 ? formatPercent((r.profit / r.revenue) * 100, 1) : "—"}</TableCell>
              <TableCell className="pr-5 tabular text-right">{formatMoney(r.collected, cur)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/* ───────────────────────── Analytics ───────────────────────── */
function quarters(series: MonthRow[]) {
  const map = new Map<string, { revenue: number; expenses: number; profit: number }>();
  for (const r of series) {
    const d = parseISO(r.key + "-01");
    const q = `Q${Math.floor(d.getMonth() / 3) + 1} ${d.getFullYear()}`;
    const cur = map.get(q) ?? { revenue: 0, expenses: 0, profit: 0 };
    cur.revenue += r.revenue; cur.expenses += r.expenses; cur.profit += r.profit;
    map.set(q, cur);
  }
  return [...map.entries()].map(([label, v]) => ({ label, ...v }));
}

export function AnalyticsPanel() {
  const { invoices, expenses, payments, records } = useFinance();
  const clients = useTable("clients").data;
  const products = useTable("products").data;
  const router = useRouter();
  const cur = useCur();
  const series24 = React.useMemo(() => monthlySeries(invoices, expenses, payments, records, 24), [invoices, expenses, payments, records]);
  const q = quarters(series24).slice(-5);
  const series = series24.slice(-12);
  const margins = series.map((r) => ({ label: r.label, margin: r.revenue > 0 ? (r.profit / r.revenue) * 100 : 0 }));
  const byClient = revenueByClient(invoices, clients);
  const top3 = byClient.slice(0, 3).reduce((s, c) => s + c.value, 0);
  const total = byClient.reduce((s, c) => s + c.value, 0);
  const lastQ = q[q.length - 2];
  const prevYearQ = q.length >= 5 ? q[0] : null;
  if (!invoices.length && !expenses.length) return <EmptyState title="No financial data yet" description="Add invoices and expenses, import a spreadsheet, or connect your accounting software." />;
  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SectionCard title="Quarterly performance" description="Revenue, expenses, and profit by quarter (current quarter is partial)" tag={<Source />}>
          <BarsChart data={q} currency={cur} series={[{ key: "revenue", label: "Revenue", color: SERIES[0] }, { key: "expenses", label: "Expenses", color: SERIES[1] }, { key: "profit", label: "Profit", color: SERIES[2] }]} />
          {lastQ && prevYearQ && (
            <p className="mt-3 text-xs text-muted-foreground">{lastQ.label} revenue was {formatMoney(lastQ.revenue, cur)}, {formatPercent(pctChange(lastQ.revenue, prevYearQ.revenue) ?? 0, 0, true)} vs {prevYearQ.label}.</p>
          )}
        </SectionCard>
        <SectionCard title="Profit margin trend" description="Net margin each month">
          <TrendChart data={margins} format="percent" area={false} zeroLine series={[{ key: "margin", label: "Margin", color: SERIES[0] }]} />
        </SectionCard>
        <SectionCard title="Revenue by client" description="Last 12 months · click a client to open it">
          <BarList items={byClient} currency={cur} onSelect={(id) => id !== "none" && router.push(`/clients?client=${id}`)} />
          {total > 0 && <p className="mt-3 text-xs text-muted-foreground">Your top 3 clients are {formatPercent((top3 / total) * 100, 0)} of revenue{top3 / total > 0.5 ? ", which is a concentration risk worth watching." : "."}</p>}
        </SectionCard>
        <SectionCard title="Revenue by product or service" description="Last 12 months">
          <BarList items={revenueByProduct(invoices, products)} currency={cur} color="var(--chart-3)" />
        </SectionCard>
        <SectionCard title="Expense categories" description="Last 12 months" className="lg:col-span-2">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <BarList items={expenseCategories(expenses)} currency={cur} color="var(--chart-2)" limit={6} />
            <BarsChart data={series} currency={cur} series={[{ key: "expenses", label: "Expenses", color: SERIES[1] }]} height={200} />
          </div>
        </SectionCard>
      </div>
    </div>
  );
}

/* ───────────────────────── Forecast ───────────────────────── */
function Slider({ label, value, onChange, min, max, step, suffix, hint }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; step: number; suffix: string; hint?: string }) {
  return (
    <label className="grid gap-1.5">
      <span className="flex items-baseline justify-between text-[12.5px]"><span className="font-medium">{label}</span><span className="tabular text-muted-foreground">{value > 0 && suffix.includes("%") && !suffix.includes("of") ? "+" : ""}{value}{suffix}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--brand)]" />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function ForecastPanel() {
  const { summary: s } = useFinance();
  const cur = useCur();
  const [a, setA] = React.useState({ revenueGrowthPct: 2, expenseGrowthPct: 1, months: 6, collectionRatePct: 95 });
  const f = React.useMemo(() => forecast(s.series, a, s.cashBalance), [s.series, s.cashBalance, a]);
  if (!s.hasData) return <EmptyState title="Not enough history to forecast" description="Forecasts need at least a few months of revenue and expenses." />;
  const history = s.series.slice(-7, -1).map((r) => ({ label: r.label, actual: r.revenue }));
  const chart = [...history, ...f.rows.map((r) => ({ label: r.label as string, conservative: r.conservativeRevenue, expected: r.expectedRevenue, best: r.bestRevenue }))];
  if (history.length) Object.assign(chart[history.length - 1], { conservative: history[history.length - 1].actual, expected: history[history.length - 1].actual, best: history[history.length - 1].actual });
  const lowCash = s.cashBalance != null ? f.rows.find((r) => (r.expectedCash as number) < 0) : null;
  return (
    <div className="grid gap-4">
      <div className="flex items-start gap-2 rounded-xl border bg-brand-soft/40 px-4 py-3 text-[13px]">
        <Info className="mt-0.5 size-4 shrink-0 text-brand" />
        <p className="text-muted-foreground"><span className="font-medium text-foreground">These are estimates, not predictions.</span> They start from your average of the last three full months ({f.basedOnMonths.join(", ")}: {formatMoney(f.baseRev, cur)} revenue and {formatMoney(f.baseExp, cur)} expenses per month) and apply the assumptions you set. Conservative and best case shift monthly revenue growth by 2 points either way.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[300px_1fr]">
        <SectionCard title="Assumptions" tag={<SourceBadge source="estimate" />}>
          <div className="grid gap-5">
            <Slider label="Monthly revenue growth" value={a.revenueGrowthPct} min={-10} max={15} step={0.5} suffix="%" onChange={(v) => setA({ ...a, revenueGrowthPct: v })} />
            <Slider label="Monthly expense growth" value={a.expenseGrowthPct} min={-10} max={15} step={0.5} suffix="%" onChange={(v) => setA({ ...a, expenseGrowthPct: v })} />
            <Slider label="Collection rate" value={a.collectionRatePct} min={50} max={100} step={1} suffix="% of invoiced" hint="Share of invoiced revenue you expect to collect as cash" onChange={(v) => setA({ ...a, collectionRatePct: v })} />
            <Slider label="Months ahead" value={a.months} min={3} max={12} step={1} suffix=" months" onChange={(v) => setA({ ...a, months: v })} />
            <Button variant="ghost" size="sm" onClick={() => setA({ revenueGrowthPct: 2, expenseGrowthPct: 1, months: 6, collectionRatePct: 95 })}>Reset assumptions</Button>
          </div>
        </SectionCard>
        <div className="grid min-w-0 gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(["conservative", "expected", "best"] as const).map((k) => (
              <div key={k} className={cn("surface rounded-xl border px-4 py-3", k === "expected" && "border-brand/40")}>
                <div className="text-xs text-muted-foreground">{k === "best" ? "Best case" : k === "expected" ? "Expected" : "Conservative"} · next {a.months} months</div>
                <div className="tabular mt-0.5 text-lg font-semibold">{formatMoney(f.totals[k].revenue, cur, true)}</div>
                <div className={cn("text-xs", f.totals[k].profit < 0 ? "text-danger" : "text-muted-foreground")}>{formatMoney(f.totals[k].profit, cur, true)} profit</div>
              </div>
            ))}
          </div>
          <SectionCard title="Revenue projection" description="Last six months actual, then three scenarios" tag={<SourceBadge source="estimate" />}>
            <TrendChart data={chart} currency={cur} area={false} series={[{ key: "actual", label: "Actual", color: SERIES[0] }, { key: "conservative", label: "Conservative", color: SERIES[1], dashed: true }, { key: "expected", label: "Expected", color: SERIES[2], dashed: true }, { key: "best", label: "Best case", color: SERIES[3], dashed: true }]} height={260} />
          </SectionCard>
          <SectionCard title="Cash runway (expected case)" description={s.cashBalance == null ? "Add a cash balance to see projected cash" : `Starting from ${formatMoney(s.cashBalance, cur)} today`} tag={<SourceBadge source="estimate" />}>
            {s.cashBalance == null ? <p className="text-[13px] text-muted-foreground">Connect a bank account with Plaid or import monthly cash balances under My Business → Import data.</p> : (
              <>
                <TrendChart data={f.rows} currency={cur} series={[{ key: "expectedCash", label: "Projected cash", color: SERIES[2] }]} height={180} zeroLine />
                <p className="mt-2 text-xs text-muted-foreground">{lowCash ? `At these assumptions, cash would run below zero around ${lowCash.label}.` : `At these assumptions, cash stays positive through ${f.rows[f.rows.length - 1].label}.`}</p>
              </>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── Reports ───────────────────────── */
export function FinanceReportsPanel() {
  const { summary: s, invoices, expenses } = useFinance();
  const clients = useTable("clients").data;
  const { business, mode } = useSession();
  const cur = useCur();
  const name = business?.name ?? "Business";
  const demoNote = mode === "demo" ? "This report uses fictional demo data." : "Figures come from invoices, expenses, and records in OwnerOS. Verify against your accounting system before filing.";
  const clientName = (id: string | null) => { const c = clients.find((x) => x.id === id); return c ? c.company ?? c.name : "—"; };
  const stamp = format(new Date(), "yyyy-MM-dd");

  const pl = s.series.map((r) => ({ Month: r.label, Revenue: r.revenue.toFixed(2), Expenses: r.expenses.toFixed(2), Profit: r.profit.toFixed(2), Margin: r.revenue ? ((r.profit / r.revenue) * 100).toFixed(1) + "%" : "" }));
  const open = invoices.filter((i) => ["open", "partial", "overdue"].includes(invoiceState(i)));
  const bucket = (d: number) => (d === 0 ? "Current" : d <= 30 ? "1–30 days" : d <= 60 ? "31–60 days" : d <= 90 ? "61–90 days" : "90+ days");
  const aging = open.map((i) => ({ Invoice: i.number, Client: clientName(i.client_id), Due: i.due_date, "Days overdue": daysOverdue(i), Bucket: bucket(daysOverdue(i)), Balance: invoiceBalance(i).toFixed(2) }));
  const cats = expenseCategories(expenses).map((c) => ({ Category: c.name, Amount: c.value.toFixed(2) }));
  const cash = s.series.map((r) => ({ Month: r.label, Collected: r.collected.toFixed(2), Spent: r.cashOut.toFixed(2), Net: r.net.toFixed(2) }));

  const reports = [
    { id: "pl", title: "Profit & loss", desc: "Monthly revenue, expenses, profit, and margin for the last 12 months.", rows: pl, money: ["Revenue", "Expenses", "Profit"] },
    { id: "ar", title: "Accounts receivable aging", desc: "Open invoices grouped by how overdue they are.", rows: aging, money: ["Balance"] },
    { id: "exp", title: "Expenses by category", desc: "Spending by category for the last 12 months.", rows: cats, money: ["Amount"] },
    { id: "cash", title: "Cash flow", desc: "Cash collected from customers vs spent, by month.", rows: cash, money: ["Collected", "Spent", "Net"] },
  ];

  const pdf = (r: (typeof reports)[number]) => {
    const head = r.rows[0] ? Object.keys(r.rows[0]) : [];
    return exportPdf({
      title: r.title, subtitle: r.desc, businessName: name, filename: `${r.id}-${stamp}.pdf`, footnote: demoNote,
      sections: [{ table: { head, align: head.map((h) => (r.money.includes(h) || ["Margin", "Days overdue"].includes(h) ? "right" : "left")), body: r.rows.map((row) => head.map((h) => (r.money.includes(h) ? formatMoney(Number((row as Record<string, unknown>)[h]), cur) : String((row as Record<string, unknown>)[h])))) } }],
    });
  };

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {reports.map((r) => (
        <div key={r.id} className="flex flex-col surface rounded-xl border p-4">
          <div className="text-[13.5px] font-medium">{r.title}</div>
          <p className="mt-0.5 flex-1 text-[12.5px] text-muted-foreground">{r.desc}</p>
          <div className="mt-3 flex items-center gap-2">
            <Button size="sm" variant="outline" disabled={!r.rows.length} onClick={() => pdf(r)}><FileDown className="size-3.5" /> PDF</Button>
            <Button size="sm" variant="outline" disabled={!r.rows.length} onClick={() => downloadFile(`${r.id}-${stamp}.csv`, toCsv(r.rows))}><Download className="size-3.5" /> CSV</Button>
            <Tooltip content={`${r.rows.length} rows`}><span className="ml-auto text-xs text-muted-foreground">{r.rows.length} rows</span></Tooltip>
          </div>
        </div>
      ))}
    </div>
  );
}
