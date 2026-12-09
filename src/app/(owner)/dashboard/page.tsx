"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { format } from "date-fns";
import { ArrowDown, ArrowUp, Eye, EyeOff, LayoutGrid, Wallet, TrendingUp, Receipt, PiggyBank, Percent, Landmark, BarChart3, Banknote, RotateCcw } from "lucide-react";
import { useSession } from "@/lib/session";
import { useFinance, useInsights, greeting } from "@/lib/hooks";
import { formatMoney, formatPercent, cn } from "@/lib/utils";
import { StatCard, DemoTag, ErrorState, StatusDot } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Briefing } from "@/components/dashboard/briefing";
import { QUICK_ACTIONS, useQuickActions } from "@/components/forms/quick-actions";
import {
  FinancialWidget, ComparisonWidget, RevenueTrendWidget, ExpenseTrendWidget, InvoicesWidget, ClientActivityWidget,
  EmployeeActivityWidget, ProjectsWidget, DeadlinesWidget, EmailsWidget, GoalsWidget, RecommendationsWidget,
} from "@/components/dashboard/widgets";
import type { Role } from "@/lib/types";

interface WidgetDef { id: string; label: string; span: "full" | "wide" | "half" | "third"; render: () => React.ReactNode; roles: Role[] }
const WIDGETS: WidgetDef[] = [
  { id: "briefing", label: "Your Business Today", span: "full", render: () => <Briefing />, roles: ["owner"] },
  { id: "financial", label: "Financial performance", span: "wide", render: () => <FinancialWidget />, roles: ["owner"] },
  { id: "comparison", label: "Performance comparison", span: "third", render: () => <ComparisonWidget />, roles: ["owner"] },
  { id: "invoices", label: "Outstanding invoices", span: "third", render: () => <InvoicesWidget />, roles: ["owner"] },
  { id: "deadlines", label: "Upcoming deadlines", span: "third", render: () => <DeadlinesWidget />, roles: ["owner", "manager"] },
  { id: "projects", label: "Active projects", span: "third", render: () => <ProjectsWidget />, roles: ["owner", "manager"] },
  { id: "revenue", label: "Revenue trend", span: "half", render: () => <RevenueTrendWidget />, roles: ["owner"] },
  { id: "expenses", label: "Expense trend", span: "half", render: () => <ExpenseTrendWidget />, roles: ["owner"] },
  { id: "employees", label: "Employee activity", span: "third", render: () => <EmployeeActivityWidget />, roles: ["owner", "manager"] },
  { id: "clients", label: "Recent client activity", span: "third", render: () => <ClientActivityWidget />, roles: ["owner", "manager"] },
  { id: "emails", label: "Important emails", span: "third", render: () => <EmailsWidget />, roles: ["owner", "manager"] },
  { id: "goals", label: "Business goals", span: "half", render: () => <GoalsWidget />, roles: ["owner", "manager"] },
  { id: "recommendations", label: "Recommendations", span: "half", render: () => <RecommendationsWidget />, roles: ["owner", "manager"] },
];
const SPAN = { full: "lg:col-span-6", wide: "lg:col-span-4", half: "lg:col-span-3", third: "lg:col-span-2" };

function useLayout(businessId: string, role: Role) {
  const key = `owneros-dashboard-${businessId}-${role}`;
  const allowed = WIDGETS.filter((w) => w.roles.includes(role)).map((w) => w.id);
  const [order, setOrder] = React.useState<string[]>(allowed);
  const [hidden, setHidden] = React.useState<string[]>([]);
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const p = JSON.parse(raw) as { order: string[]; hidden: string[] };
        setOrder([...p.order.filter((id) => allowed.includes(id)), ...allowed.filter((id) => !p.order.includes(id))]);
        setHidden(p.hidden);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const save = (o: string[], h: string[]) => {
    setOrder(o);
    setHidden(h);
    window.localStorage.setItem(key, JSON.stringify({ order: o, hidden: h }));
  };
  return { order, hidden, save, reset: () => save(allowed, []) };
}

export default function DashboardPage() {
  const { business, profile, role } = useSession();
  const router = useRouter();
  const { summary: s, loading, error } = useFinance();
  const { insights } = useInsights();
  const { open } = useQuickActions();
  const { order, hidden, save, reset } = useLayout(business!.id, role);
  const [customizing, setCustomizing] = React.useState(false);
  const cur = business?.currency ?? "USD";
  const critical = insights.filter((i) => i.severity === "critical").length;
  const warnings = insights.filter((i) => i.severity === "warning").length;
  const health = critical > 1 || (s.monthRevenueChange ?? 0) < -15 ? "Needs attention" : warnings > 4 ? "Steady, with items to review" : "Healthy";
  const healthTone = health === "Healthy" ? "good" : health === "Needs attention" ? "critical" : "warning";
  const isOwner = role === "owner";

  const move = (id: string, dir: -1 | 1) => {
    const i = order.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const o = [...order];
    [o[i], o[j]] = [o[j], o[i]];
    save(o, hidden);
  };

  return (
    <div>
      {/* Header */}
      <div className="mb-7 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex items-center gap-4">
          {business?.logo_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={business.logo_url} alt="" className="size-12 rounded-xl object-cover ring-1 ring-border" />
          ) : (
            <span className="flex size-12 items-center justify-center rounded-xl bg-[linear-gradient(145deg,color-mix(in_oklab,var(--brand)_75%,var(--aurora)),color-mix(in_oklab,var(--brand)_60%,#1a1840))] text-lg font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_8px_24px_-8px_color-mix(in_oklab,var(--brand)_60%,transparent)]">{business?.name[0]}</span>
          )}
          <div>
            <div className="text-xs font-medium text-muted-foreground">{business?.name} · {format(new Date(), "EEEE, MMMM d, yyyy")}</div>
            <h1 className="text-gradient mt-0.5 text-[26px] leading-tight font-semibold tracking-[-0.035em]">{greeting()}, {profile?.full_name.split(" ")[0]}.</h1>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5"><StatusDot tone={healthTone} /> Business health: <span className="font-medium text-foreground">{health}</span></span>
              <Link href="/briefing" className="hover:text-foreground">{critical + warnings} item{critical + warnings === 1 ? "" : "s"} need attention</Link>
              <DemoTag />
            </div>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => setCustomizing(true)}><LayoutGrid className="size-3.5" /> Customize</Button>
      </div>

      {error && <div className="mb-6"><ErrorState message={error} /></div>}

      {/* KPI row */}
      {isOwner && (
        <div className="stagger mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
          <StatCard loading={loading} label="Total revenue (12 mo)" icon={BarChart3} value={formatMoney(s.totalRevenue12, cur, true)} hint="invoiced, trailing 12 months" />
          <StatCard loading={loading} label="Monthly revenue" icon={TrendingUp} value={formatMoney(s.lastMonthRevenue, cur)} delta={s.monthRevenueChange} deltaLabel="vs prior month" />
          <StatCard loading={loading} label="Monthly expenses" icon={Wallet} value={formatMoney(s.lastMonthExpenses, cur)} delta={s.monthExpenseChange} invert deltaLabel="vs prior month" />
          <StatCard loading={loading} label="Net profit (last month)" icon={PiggyBank} value={formatMoney(s.monthProfit, cur)} hint={`MTD revenue ${formatMoney(s.mtdRevenue, cur, true)}`} />
          <StatCard loading={loading} label="Profit margin" icon={Percent} value={formatPercent(s.monthMargin)} hint={`12-mo ${formatPercent(s.margin12)}`} />
          <StatCard loading={loading} label="Cash balance" icon={Landmark} value={s.cashBalance == null ? "Not connected" : formatMoney(s.cashBalance, cur)} hint={s.cashBalance == null ? "Connect a bank or add a balance" : "latest recorded balance"} />
          <StatCard loading={loading} label="Revenue growth (QTD)" icon={Banknote} value={formatPercent(s.quarterChange, 1, true)} hint="vs last quarter, to date" />
          <StatCard loading={loading} label="Outstanding invoices" icon={Receipt} value={formatMoney(s.receivable, cur)} hint={s.overdueCount ? `${s.overdueCount} overdue · ${formatMoney(s.overdueAmount, cur, true)}` : `${s.openCount} open`} />
        </div>
      )}

      {/* Quick actions */}
      <Card className="mb-6 flex gap-1 overflow-x-auto p-1.5 scrollbar-thin">
        {QUICK_ACTIONS.filter((a) => !a.ownerOnly || isOwner).map((a) => (
          <button
            key={a.kind}
            onClick={() => (a.kind === "ai" ? router.push("/ai") : open(a.kind))}
            className={cn("flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium text-muted-foreground transition hover:bg-accent hover:text-foreground", a.kind === "ai" && "ml-auto text-brand hover:text-brand")}
          >
            <a.icon className="size-4" /> {a.label}
          </button>
        ))}
      </Card>

      {/* Widgets */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-6">
        {order.filter((id) => !hidden.includes(id)).map((id) => {
          const w = WIDGETS.find((x) => x.id === id);
          if (!w) return null;
          return <div key={id} className={cn("min-w-0 [&>*]:h-full", SPAN[w.span])}>{w.render()}</div>;
        })}
      </div>

      <Sheet open={customizing} onOpenChange={setCustomizing}>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Customize dashboard</SheetTitle>
            <SheetDescription>Reorder, show, or hide widgets. Saved for this business.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 space-y-1 p-4">
            {order.map((id, i) => {
              const w = WIDGETS.find((x) => x.id === id)!;
              const isHidden = hidden.includes(id);
              return (
                <div key={id} className={cn("flex items-center gap-2 surface rounded-lg border px-3 py-2", isHidden && "opacity-55")}>
                  {isHidden ? <EyeOff className="size-4 text-muted-foreground" /> : <Eye className="size-4 text-muted-foreground" />}
                  <span className="flex-1 text-sm">{w.label}</span>
                  <Button size="icon-sm" variant="ghost" onClick={() => move(id, -1)} disabled={i === 0} aria-label="Move up"><ArrowUp className="size-3.5" /></Button>
                  <Button size="icon-sm" variant="ghost" onClick={() => move(id, 1)} disabled={i === order.length - 1} aria-label="Move down"><ArrowDown className="size-3.5" /></Button>
                  <Switch checked={!isHidden} onCheckedChange={(c) => save(order, c ? hidden.filter((h) => h !== id) : [...hidden, id])} aria-label={`Show ${w.label}`} />
                </div>
              );
            })}
          </div>
          <div className="border-t p-4"><Button variant="ghost" size="sm" onClick={reset}><RotateCcw className="size-3.5" /> Reset to default</Button></div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
