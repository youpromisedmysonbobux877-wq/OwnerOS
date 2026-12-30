"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { formatDistanceToNow, parseISO, format, differenceInCalendarDays } from "date-fns";
import { Plus, Search, Star, Users, ArrowUpDown } from "lucide-react";
import { PageHeader, EmptyState, ErrorState, LoadingBlock, DemoTag } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SimpleSelect } from "@/components/forms/form-utils";
import { CLIENT_STATUSES } from "@/components/forms/client-form";
import { useQuickActions } from "@/components/forms/quick-actions";
import { ClientProfile, HealthPill } from "@/components/clients/client-profile";
import { Pipeline } from "@/components/clients/pipeline";
import { PortalOverview } from "@/components/client-portal/portal-overview";
import { RelationshipInsights } from "@/components/clients/relationship-insights";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { relationshipHealth, clientRevenue } from "@/lib/insights";
import { formatMoney, cn } from "@/lib/utils";

function ClientsInner() {
  const params = useSearchParams();
  const router = useRouter();
  const { business, role } = useSession();
  const settings = useSettings();
  const { open } = useQuickActions();
  const { data: clients, loading, error, reload } = useTable("clients");
  const invoices = useTable("invoices").data;
  const interactions = useTable("client_interactions").data;
  const deals = useTable("deals").data;
  const [q, setQ] = React.useState("");
  const [status, setStatus] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState<string | null>(null);
  const [tag, setTag] = React.useState<string | null>(null);
  const [sort, setSort] = React.useState<"name" | "revenue" | "last" | "health">("revenue");
  const tab = params.get("tab") ?? "directory";
  const clientId = params.get("client");
  const setParam = (k: string, v: string | null) => {
    const p = new URLSearchParams(params.toString());
    if (v) p.set(k, v); else p.delete(k);
    router.replace(`/clients?${p.toString()}`, { scroll: false });
  };
  const isOwner = role === "owner";
  const categories = Array.from(new Set(clients.map((c) => c.category).filter(Boolean))) as string[];
  const tags = Array.from(new Set(clients.flatMap((c) => c.tags)));

  const rows = React.useMemo(() => {
    const s = q.trim().toLowerCase();
    return clients
      .filter((c) => !s || [c.name, c.company, c.email, c.phone, ...c.tags].some((x) => x?.toLowerCase().includes(s)))
      .filter((c) => !status || c.status === status)
      .filter((c) => !category || c.category === category)
      .filter((c) => !tag || c.tags.includes(tag))
      .map((c) => ({ c, rev: clientRevenue(c.id, invoices), h: relationshipHealth(c, { invoices, interactions, deals }, settings.health_weights, settings.contact_stale_days) }))
      .sort((a, b) => sort === "name" ? a.c.name.localeCompare(b.c.name) : sort === "revenue" ? b.rev - a.rev : sort === "health" ? a.h.score - b.h.score : (b.c.last_interaction_at ?? "").localeCompare(a.c.last_interaction_at ?? ""));
  }, [clients, q, status, category, tag, sort, invoices, interactions, deals, settings]);

  const counts = { lead: 0, prospect: 0, active: 0, inactive: 0, former: 0 } as Record<string, number>;
  clients.forEach((c) => counts[c.status]++);

  return (
    <div>
      <PageHeader
        title="Clients & Relationships"
        description="Your CRM: every client, lead, and deal, with relationship intelligence built from real activity."
        actions={<Button onClick={() => open("client")}><Plus className="size-4" /> Add client</Button>}
      />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {CLIENT_STATUSES.map((s) => (
          <button key={s.value} onClick={() => setStatus(status === s.value ? null : s.value)} className={cn("surface rounded-xl border p-3 text-left surface-interactive", status === s.value && "border-brand ring-2 ring-brand/15")}>
            <div className="text-[11px] text-muted-foreground">{s.label}s</div>
            <div className="text-lg font-semibold tabular">{counts[s.value]}</div>
          </button>
        ))}
      </div>
      <Tabs value={tab} onValueChange={(v) => setParam("tab", v === "directory" ? null : v)}>
        <TabsList>
          <TabsTrigger value="directory">Directory</TabsTrigger>
          <TabsTrigger value="pipeline">Sales pipeline</TabsTrigger>
          <TabsTrigger value="portal">Client portal</TabsTrigger>
          <TabsTrigger value="insights">Relationship insights</TabsTrigger>
        </TabsList>
        <TabsContent value="directory">
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b p-3">
              <div className="relative min-w-52 flex-1">
                <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, email, tag…" className="h-8 pl-8" />
              </div>
              <SimpleSelect className="h-8 w-36" value={status} allowNone="All statuses" onChange={setStatus} options={CLIENT_STATUSES} />
              <SimpleSelect className="h-8 w-40" value={category} allowNone="All categories" onChange={setCategory} options={categories.map((c) => ({ value: c, label: c }))} />
              <SimpleSelect className="h-8 w-32" value={tag} allowNone="All tags" onChange={setTag} options={tags.map((c) => ({ value: c, label: c }))} />
              <SimpleSelect className="h-8 w-40" value={sort} onChange={(s) => setSort((s ?? "revenue") as typeof sort)} options={[{ value: "revenue", label: "Sort: revenue" }, { value: "last", label: "Sort: last contact" }, { value: "health", label: "Sort: needs attention" }, { value: "name", label: "Sort: name" }]} />
              <DemoTag />
            </div>
            {error ? <div className="p-4"><ErrorState message={error} onRetry={reload} /></div> : loading ? <div className="p-4"><LoadingBlock rows={6} /></div> : rows.length === 0 ? (
              <div className="p-6"><EmptyState icon={Users} title={clients.length ? "No clients match these filters" : "No clients yet"} description={clients.length ? "Try clearing a filter." : "Add your first client to start tracking relationships."} action={!clients.length && <Button size="sm" onClick={() => open("client")}>Add client</Button>} /></div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Client</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Health</TableHead>
                    {isOwner && <TableHead className="text-right"><span className="inline-flex items-center gap-1">Revenue <ArrowUpDown className="size-3" /></span></TableHead>}
                    <TableHead>Last interaction</TableHead>
                    <TableHead>Next follow-up</TableHead>
                    <TableHead>Tags</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map(({ c, rev, h }) => {
                    const fu = c.next_follow_up ? differenceInCalendarDays(parseISO(c.next_follow_up), new Date()) : null;
                    return (
                      <TableRow key={c.id} className="cursor-pointer" onClick={() => setParam("client", c.id)}>
                        <TableCell>
                          <div className="flex items-center gap-2.5">
                            <Avatar name={c.name} size={28} />
                            <div>
                              <div className="flex items-center gap-1 font-medium">{c.company ?? c.name}{c.important && <Star className="size-3 fill-current text-[#c98a00]" />}</div>
                              <div className="text-xs text-muted-foreground">{c.company ? c.name : c.email}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell><Badge variant={c.status === "active" ? "success" : c.status === "lead" || c.status === "prospect" ? "brand" : "default"} className="capitalize">{c.status}</Badge></TableCell>
                        <TableCell><HealthPill score={h.score} band={h.band} /></TableCell>
                        {isOwner && <TableCell className="text-right tabular">{formatMoney(rev, business?.currency)}</TableCell>}
                        <TableCell className="text-muted-foreground">{c.last_interaction_at ? formatDistanceToNow(parseISO(c.last_interaction_at), { addSuffix: true }) : "—"}</TableCell>
                        <TableCell className={cn(fu != null && fu < 0 && "text-destructive")}>{c.next_follow_up ? format(parseISO(c.next_follow_up), "MMM d") : "—"}</TableCell>
                        <TableCell><div className="flex gap-1">{c.tags.slice(0, 2).map((t) => <Badge key={t} variant="outline">{t}</Badge>)}</div></TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>
        <TabsContent value="pipeline"><Pipeline onOpenClient={(id) => setParam("client", id)} /></TabsContent>
        <TabsContent value="portal"><PortalOverview onOpen={(id) => router.replace(`/clients?tab=portal&client=${id}&portal=1`, { scroll: false })} /></TabsContent>
        <TabsContent value="insights"><RelationshipInsights onOpen={(id) => setParam("client", id)} /></TabsContent>
      </Tabs>
      <ClientProfile clientId={clientId} startOnPortal={params.get("portal") === "1"} onClose={() => {
        const p = new URLSearchParams(params.toString());
        p.delete("client");
        p.delete("portal");
        router.replace(`/clients?${p.toString()}`, { scroll: false });
      }} />
    </div>
  );
}

export default function ClientsPage() {
  return <React.Suspense fallback={<LoadingBlock rows={6} />}><ClientsInner /></React.Suspense>;
}
