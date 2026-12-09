"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { format, parseISO, differenceInCalendarDays } from "date-fns";
import { Plus, ExternalLink, Pencil, Trash2, Telescope, Sparkles, Database, Globe, Lightbulb, ListPlus, Search, BookOpen } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SectionCard, EmptyState, Field } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { RequireRole } from "@/components/providers/guards";
import { useQuickActions } from "@/components/forms/quick-actions";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useFinance } from "@/lib/hooks";
import { revenueByClient, revenueByProduct, invoiceState, invoiceBalance } from "@/lib/finance";
import { clientTrend } from "@/lib/insights";
import { formatMoney, formatPercent } from "@/lib/utils";
import type { Competitor } from "@/lib/types";

/* ───────── Opportunities derived from the business's own data ───────── */
interface Opp { id: string; title: string; detail: string; evidence: string; action?: { label: string; task: string; href?: string } }

function useOpportunities(): Opp[] {
  const { invoices, summary } = useFinance();
  const clients = useTable("clients").data;
  const products = useTable("products").data;
  const deals = useTable("deals").data;
  const { business } = useSession();
  const cur = business?.currency;
  return React.useMemo(() => {
    const out: Opp[] = [];
    const byClient = revenueByClient(invoices, clients);
    const total = byClient.reduce((s, c) => s + c.value, 0);
    if (total > 0 && byClient[0] && byClient[0].value / total > 0.25) {
      out.push({ id: "concentration", title: "Reduce dependence on your largest client", detail: `${byClient[0].name} is ${formatPercent((byClient[0].value / total) * 100, 0)} of the last 12 months' revenue. Winning two or three similar clients would lower the risk if that relationship changes.`, evidence: `Revenue by client, last 12 months`, action: { label: "Plan outreach", task: `Identify 5 prospects similar to ${byClient[0].name}` } });
    }
    const growing = clients.filter((c) => c.status === "active").map((c) => ({ c, t: clientTrend(c.id, invoices) ?? { recent: 0, prior: 0 } })).filter((x) => x.t.prior > 0 && x.t.recent > x.t.prior * 1.2).sort((a, b) => b.t.recent - a.t.recent)[0];
    if (growing) out.push({ id: "expand", title: `Offer ${growing.c.company ?? growing.c.name} a retainer`, detail: `Their spend grew from ${formatMoney(growing.t.prior, cur)} to ${formatMoney(growing.t.recent, cur)} over the last two 90-day periods. A retainer could lock in that demand.`, evidence: "Client revenue trend (90 days vs prior 90)", action: { label: "Create task", task: `Propose a retainer to ${growing.c.company ?? growing.c.name}` } });
    const dormant = clients.filter((c) => ["inactive", "former"].includes(c.status)).map((c) => ({ c, v: invoices.filter((i) => i.client_id === c.id && i.status !== "void").reduce((s, i) => s + i.total, 0) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 3);
    if (dormant.length) out.push({ id: "reactivate", title: "Reconnect with past clients", detail: `${dormant.map((d) => `${d.c.company ?? d.c.name} (${formatMoney(d.v, cur, true)} lifetime)`).join(", ")} have bought before. Past clients are usually the cheapest new revenue.`, evidence: "Inactive and former clients with invoice history", action: { label: "Create task", task: `Check in with ${dormant[0].c.company ?? dormant[0].c.name}` } });
    const open = deals.filter((d) => !["Completed", "Lost Opportunity", "Active Client"].includes(d.stage));
    const stale = open.filter((d) => d.expected_close && differenceInCalendarDays(new Date(), parseISO(d.expected_close)) > 0);
    if (open.length) out.push({ id: "pipeline", title: stale.length ? `Revive ${stale.length} stalled deal${stale.length > 1 ? "s" : ""}` : "Push your open pipeline forward", detail: `${open.length} open deals are worth ${formatMoney(open.reduce((s, d) => s + d.value, 0), cur, true)}.${stale.length ? ` ${stale.map((d) => d.title).slice(0, 2).join(" and ")} passed their expected close date.` : ""}`, evidence: "Sales pipeline", action: { label: "Open pipeline", task: "", href: "/clients?tab=pipeline" } });
    const byProduct = revenueByProduct(invoices, products).filter((p) => p.id !== "other");
    const recurring = products.filter((p) => p.kind === "subscription");
    const recurringRev = byProduct.filter((p) => recurring.some((r) => r.id === p.id)).reduce((s, p) => s + p.value, 0);
    const prodTotal = byProduct.reduce((s, p) => s + p.value, 0);
    if (prodTotal > 0 && recurring.length && recurringRev / prodTotal < 0.5) out.push({ id: "recurring", title: "Grow recurring revenue", detail: `Subscriptions and retainers are ${formatPercent((recurringRev / prodTotal) * 100, 0)} of revenue. Recurring revenue smooths cash flow and raises the value of the business.`, evidence: "Revenue by product, last 12 months", action: { label: "Create task", task: "Design a retainer package for project clients" } });
    if (summary.margin12 != null && summary.margin12 < 20) out.push({ id: "pricing", title: "Review pricing and utilization", detail: `Your 12-month profit margin is ${formatPercent(summary.margin12, 1)}. A small price increase on new work, or fewer unbilled hours, usually moves margin faster than cutting costs.`, evidence: "Profit & loss, last 12 months", action: { label: "Create task", task: "Review rates and unbilled hours by project" } });
    const overdue = invoices.filter((i) => invoiceState(i) === "overdue");
    if (overdue.length) out.push({ id: "collect", title: "Collect overdue invoices", detail: `${formatMoney(overdue.reduce((s, i) => s + invoiceBalance(i), 0), cur)} is overdue across ${overdue.length} invoice${overdue.length > 1 ? "s" : ""}. That's cash you've already earned.`, evidence: "Accounts receivable", action: { label: "View invoices", task: "", href: "/financials?tab=invoices" } });
    return out;
  }, [invoices, clients, products, deals, summary, cur]);
}

const AI_PROMPTS = [
  "What new services could a business like mine add, based on my current clients and revenue mix?",
  "Which customer segments should I target next, and why?",
  "Draft a 90-day plan to grow monthly revenue by 20%.",
  "What pricing changes could improve my margin without losing clients?",
];

function Opportunities() {
  const opps = useOpportunities();
  const qa = useQuickActions();
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_340px]">
      <div className="grid content-start gap-3">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground"><Database className="size-3.5" />From your data. Each card shows the numbers it's based on.</div>
        {opps.length === 0 ? <EmptyState icon={Lightbulb} title="No opportunities detected yet" description="As you add clients, invoices, and deals, OwnerOS spots openings here." /> : opps.map((o) => (
          <div key={o.id} className="surface rounded-xl border p-4">
            <div className="flex flex-wrap items-start gap-2"><Lightbulb className="mt-0.5 size-4 text-brand" /><div className="min-w-0 flex-1"><div className="text-[14px] font-semibold">{o.title}</div><p className="mt-1 text-[13px] text-muted-foreground">{o.detail}</p><div className="mt-2 flex flex-wrap items-center gap-2"><Badge variant="outline"><Database className="size-2.5" />{o.evidence}</Badge>{o.action && (o.action.href ? <Button size="xs" variant="outline" asChild><Link href={o.action.href}>{o.action.label}</Link></Button> : <Button size="xs" variant="outline" onClick={() => qa.open("task", { task: { title: o.action!.task, description: o.detail } })}><ListPlus className="size-3" />{o.action.label}</Button>)}</div></div></div>
          </div>
        ))}
      </div>
      <SectionCard title="Explore with AI" description="AI suggestions are ideas to evaluate, not research. They're labeled as such in the chat." tag={<Badge variant="brand"><Sparkles className="size-3" />AI</Badge>}>
        <div className="grid gap-2">
          {AI_PROMPTS.map((p) => <Link key={p} href={`/ai?prompt=${encodeURIComponent(p)}`} className="rounded-lg border px-3 py-2 text-[13px] transition hover:bg-accent/50">{p}</Link>)}
        </div>
      </SectionCard>
    </div>
  );
}

/* ───────── Competitors ───────── */
function CompetitorForm({ open, onOpenChange, c }: { open: boolean; onOpenChange: (o: boolean) => void; c?: Competitor | null }) {
  const store = useStore();
  const [v, setV] = React.useState<Partial<Competitor>>({});
  const [srcTitle, setSrcTitle] = React.useState("");
  const [srcUrl, setSrcUrl] = React.useState("");
  const [err, setErr] = React.useState("");
  React.useEffect(() => { if (open) { setV(c ?? { sources: [] }); setErr(""); setSrcTitle(""); setSrcUrl(""); } }, [open, c]);
  const set = <K extends keyof Competitor>(k: K, val: Competitor[K]) => setV((s) => ({ ...s, [k]: val }));
  const addSource = () => {
    if (!/^https?:\/\/\S+\.\S+/.test(srcUrl)) return setErr("Source URL should start with http:// or https://");
    set("sources", [...(v.sources ?? []), { title: srcTitle || srcUrl, url: srcUrl, accessed: format(new Date(), "yyyy-MM-dd") }]);
    setSrcTitle(""); setSrcUrl(""); setErr("");
  };
  const save = async () => {
    if (!v.name?.trim()) return setErr("Name is required.");
    if (v.website && !/^https?:\/\/\S+\.\S+/.test(v.website)) return setErr("Website should start with http:// or https://");
    const sources = v.sources ?? [];
    const p = { name: v.name.trim(), website: v.website || null, products: v.products || null, pricing: v.pricing || null, positioning: v.positioning || null, marketing: v.marketing || null, notes: v.notes || null, sources, researched_at: sources.length ? (c?.researched_at && c.sources.length === sources.length ? c.researched_at : new Date().toISOString()) : null };
    if (c) await store.update("competitors", c.id, p); else await store.insert("competitors", p);
    toast.success("Competitor saved"); onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader><DialogTitle>{c ? `Edit ${c.name}` : "Add a competitor"}</DialogTitle><DialogDescription>Add sources for anything you looked up, so it's clear what's researched and what's your own read.</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={v.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
            <Field label="Website"><Input value={v.website ?? ""} onChange={(e) => set("website", e.target.value)} placeholder="https://" /></Field>
            <Field label="Products & services"><Textarea value={v.products ?? ""} onChange={(e) => set("products", e.target.value)} className="min-h-14" /></Field>
            <Field label="Pricing"><Textarea value={v.pricing ?? ""} onChange={(e) => set("pricing", e.target.value)} className="min-h-14" /></Field>
            <Field label="Positioning"><Textarea value={v.positioning ?? ""} onChange={(e) => set("positioning", e.target.value)} className="min-h-14" /></Field>
            <Field label="Marketing"><Textarea value={v.marketing ?? ""} onChange={(e) => set("marketing", e.target.value)} className="min-h-14" /></Field>
          </div>
          <Field label="Your notes"><Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} className="min-h-14" /></Field>
          <Field label="Sources">
            <div className="grid gap-2">
              {(v.sources ?? []).map((s, i) => <div key={i} className="flex items-center gap-2 text-[13px]"><Globe className="size-3.5 text-muted-foreground" /><a href={s.url} target="_blank" rel="noreferrer" className="truncate hover:underline">{s.title}</a><span className="text-xs text-muted-foreground">accessed {s.accessed}</span><button type="button" className="ml-auto text-muted-foreground hover:text-destructive" onClick={() => set("sources", (v.sources ?? []).filter((_, j) => j !== i))}><Trash2 className="size-3.5" /></button></div>)}
              <div className="flex gap-2"><Input value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} placeholder="Source title" className="h-8" /><Input value={srcUrl} onChange={(e) => setSrcUrl(e.target.value)} placeholder="https://…" className="h-8" /><Button type="button" size="sm" variant="outline" onClick={addSource}>Add</Button></div>
            </div>
          </Field>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit">Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Competitors() {
  const store = useStore();
  const { mode, accessToken, business } = useSession();
  const { data } = useTable("competitors");
  const [form, setForm] = React.useState<{ open: boolean; c?: Competitor | null }>({ open: false });
  const [busy, setBusy] = React.useState<string | null>(null);
  const research = async (c: Competitor) => {
    if (mode === "demo") return toast.info("Web research runs in your live workspace once the AI assistant is connected. Every finding comes with its sources and a research date.");
    setBusy(c.id);
    try {
      const token = await accessToken();
      const res = await fetch("/api/ai/research", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ competitorId: c.id, businessId: business?.id }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Research failed.");
      await store.refresh("competitors");
      toast.success(`Updated ${c.name} with ${body.sources ?? 0} sources`);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(null); }
  };
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2"><p className="text-[13px] text-muted-foreground">Researched findings show their sources and the date they were checked. Anything without sources is your own notes.</p><Button size="sm" className="ml-auto" onClick={() => setForm({ open: true, c: null })}><Plus className="size-3.5" /> Add competitor</Button></div>
      {data.length === 0 ? <EmptyState icon={Telescope} title="No competitors tracked" description="Add the businesses you compete with to compare offers, pricing, and positioning." /> : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.map((c) => (
            <div key={c.id} className="surface rounded-xl border p-4">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="text-[14px] font-semibold">{c.name}</span>{c.sources.length ? <Badge variant="success"><BookOpen className="size-2.5" />Researched {c.researched_at ? format(parseISO(c.researched_at), "MMM d, yyyy") : ""}</Badge> : <Badge variant="outline">Your notes · unverified</Badge>}</div>
                  {c.website && <a href={c.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline">{c.website.replace(/^https?:\/\//, "")}<ExternalLink className="size-3" /></a>}
                </div>
                <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setForm({ open: true, c })}><Pencil className="size-3.5" /></Button>
                <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label="Delete"><Trash2 className="size-3.5" /></Button>} title={`Remove ${c.name}?`} destructive confirmLabel="Remove" onConfirm={async () => { await store.remove("competitors", c.id); }} />
              </div>
              <dl className="mt-3 grid gap-2 text-[13px]">
                {([["Offers", c.products], ["Pricing", c.pricing], ["Positioning", c.positioning], ["Marketing", c.marketing], ["Notes", c.notes]] as const).filter(([, v]) => v).map(([l, v]) => <div key={l} className="grid grid-cols-[90px_1fr] gap-2"><dt className="text-muted-foreground">{l}</dt><dd>{v}</dd></div>)}
              </dl>
              {c.sources.length > 0 && <div className="mt-3 border-t pt-2"><div className="mb-1 text-xs font-medium text-muted-foreground">Sources</div><ol className="grid gap-0.5 text-xs">{c.sources.map((s, i) => <li key={i}><a href={s.url} target="_blank" rel="noreferrer" className="hover:underline">[{i + 1}] {s.title}</a> <span className="text-muted-foreground">· {s.accessed}</span></li>)}</ol></div>}
              <Button size="xs" variant="outline" className="mt-3" disabled={busy === c.id} onClick={() => research(c)}><Search className="size-3" />{busy === c.id ? "Researching…" : "Research with AI"}</Button>
            </div>
          ))}
        </div>
      )}
      <CompetitorForm open={form.open} onOpenChange={(o) => setForm({ open: o })} c={form.c} />
    </div>
  );
}

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "opportunities";
  return (
    <>
      <PageHeader title="Growth Intelligence" description="Openings in your own numbers, how you stack up against competitors, and ideas worth testing. Data-backed findings and AI ideas are always labeled differently." />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/growth?tab=${t}`, { scroll: false })}>
        <TabsList className="mb-4"><TabsTrigger value="opportunities">Opportunities</TabsTrigger><TabsTrigger value="competitors">Competitors</TabsTrigger></TabsList>
        <TabsContent value="opportunities"><Opportunities /></TabsContent>
        <TabsContent value="competitors"><Competitors /></TabsContent>
      </Tabs>
    </>
  );
}

export default function GrowthPage() {
  return <RequireRole roles={["owner"]}><React.Suspense><Inner /></React.Suspense></RequireRole>;
}
