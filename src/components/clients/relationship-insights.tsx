"use client";
import * as React from "react";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { CalendarPlus, ListPlus, TrendingDown, TrendingUp, Clock, Wallet, Target, HeartPulse, UserSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { SectionCard, EmptyState, DemoTag } from "@/components/app/primitives";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { relationshipHealth, clientRevenue, clientTrend } from "@/lib/insights";
import { invoiceState, invoiceBalance } from "@/lib/finance";
import { formatMoney } from "@/lib/utils";
import { useQuickActions } from "@/components/forms/quick-actions";
import type { Client } from "@/lib/types";
import { HealthPill } from "./client-profile";

export function RelationshipInsights({ onOpen }: { onOpen: (id: string) => void }) {
  const { business, role } = useSession();
  const settings = useSettings();
  const { open } = useQuickActions();
  const clients = useTable("clients").data;
  const invoices = useTable("invoices").data;
  const interactions = useTable("client_interactions").data;
  const deals = useTable("deals").data;
  const cur = business?.currency;
  const isOwner = role === "owner";
  const today = new Date();
  const days = (c: Client) => (c.last_interaction_at ? differenceInCalendarDays(today, parseISO(c.last_interaction_at)) : 999);
  const scored = clients.map((c) => ({ c, h: relationshipHealth(c, { invoices, interactions, deals }, settings.health_weights, settings.contact_stale_days), rev: clientRevenue(c.id, invoices), trend: clientTrend(c.id, invoices) }));

  const sections: { key: string; title: string; icon: React.ComponentType<{ className?: string }>; desc: string; rows: { c: Client; detail: string; action: "task" | "meeting"; label: string }[] }[] = [
    {
      key: "stale", title: "Important clients not contacted recently", icon: Clock, desc: `Key or high-revenue clients with no logged contact in ${settings.contact_stale_days}+ days`,
      rows: scored.filter(({ c, rev }) => ["active", "prospect"].includes(c.status) && (c.important || rev > 20000) && days(c) > settings.contact_stale_days).map(({ c }) => ({ c, detail: `Last contact ${days(c) === 999 ? "never" : `${days(c)} days ago`}`, action: "meeting" as const, label: "Schedule check-in" })),
    },
    {
      key: "payments", title: "Clients with outstanding payments", icon: Wallet, desc: "Open or overdue invoice balances",
      rows: isOwner ? clients.map((c) => { const open = invoices.filter((i) => i.client_id === c.id && ["open", "overdue", "partial"].includes(invoiceState(i))); const od = open.filter((i) => invoiceState(i) === "overdue"); return { c, open, od }; }).filter((x) => x.od.length > 0).map(({ c, open, od }) => ({ c, detail: `${formatMoney(open.reduce((s, i) => s + invoiceBalance(i), 0), cur)} outstanding · ${od.length} overdue`, action: "task" as const, label: "Create follow-up" })) : [],
    },
    {
      key: "leads", title: "Leads that need follow-up", icon: UserSearch, desc: "Leads and prospects with a due follow-up or no recent contact",
      rows: clients.filter((c) => ["lead", "prospect"].includes(c.status) && ((c.next_follow_up && differenceInCalendarDays(parseISO(c.next_follow_up), today) <= 1) || days(c) > 14)).map((c) => ({ c, detail: c.next_follow_up ? `Follow-up ${differenceInCalendarDays(parseISO(c.next_follow_up), today) < 0 ? "overdue" : "due"} (${c.next_follow_up})` : `No contact in ${days(c)} days`, action: "task" as const, label: "Create follow-up" })),
    },
    {
      key: "opps", title: "Opportunities with existing clients", icon: Target, desc: "Active clients with open deals or growing spend",
      rows: scored.filter(({ c, trend }) => c.status === "active" && (deals.some((d) => d.client_id === c.id && ["New Lead", "Contacted", "Meeting Scheduled", "Proposal Sent", "Negotiation"].includes(d.stage)) || trend?.direction === "up")).map(({ c, trend }) => { const d = deals.find((d) => d.client_id === c.id && !["Completed", "Lost Opportunity", "Active Client"].includes(d.stage)); return { c, detail: d ? `${d.title} · ${d.stage}${isOwner ? ` · ${formatMoney(d.value, cur)}` : ""}` : "Spend is increasing — consider an expanded engagement", action: "meeting" as const, label: "Schedule meeting" }; }),
    },
    {
      key: "attention", title: "Relationships that may need attention", icon: HeartPulse, desc: "Lowest relationship-health scores among active clients and prospects",
      rows: scored.filter(({ c, h }) => ["active", "prospect"].includes(c.status) && h.band === "needs attention").map(({ c, h }) => ({ c, detail: h.signals.filter((s) => s.score < 50).map((s) => s.detail).join(" · "), action: "task" as const, label: "Plan outreach" })),
    },
  ];
  const growing = scored.filter((x) => x.trend?.direction === "up" && x.c.status === "active");
  const shrinking = scored.filter((x) => x.trend?.direction === "down");

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {sections.filter((s) => s.key !== "payments" || isOwner).map((s) => (
        <SectionCard key={s.key} title={<span className="inline-flex items-center gap-2"><s.icon className="size-4 text-muted-foreground" />{s.title}</span>} description={s.desc} tag={<DemoTag />}>
          {s.rows.length === 0 ? <EmptyState title="Nothing here right now" className="py-6" /> : (
            <div className="divide-y">
              {s.rows.map(({ c, detail, action, label }) => {
                const h = scored.find((x) => x.c.id === c.id)!.h;
                return (
                  <div key={c.id} className="flex items-center gap-3 py-2.5">
                    <Avatar name={c.name} size={28} />
                    <button onClick={() => onOpen(c.id)} className="min-w-0 flex-1 text-left">
                      <div className="flex items-center gap-2 truncate text-[13px] font-medium hover:underline">{c.company ?? c.name} <HealthPill score={h.score} band={h.band} /></div>
                      <div className="truncate text-xs text-muted-foreground">{detail}</div>
                    </button>
                    <Button size="xs" variant="outline" onClick={() => action === "meeting" ? open("meeting", { event: { title: `Check-in with ${c.name}`, client_id: c.id } }) : open("task", { task: { title: `${label}: ${c.company ?? c.name}`, client_id: c.id, description: detail } })}>
                      {action === "meeting" ? <CalendarPlus className="size-3" /> : <ListPlus className="size-3" />} {label}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </SectionCard>
      ))}
      {isOwner && (
        <SectionCard title="Business activity trends" description="Invoiced in the last 90 days vs the 90 days before" tag={<DemoTag />}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-success"><TrendingUp className="size-3.5" /> Increasing</div>
              {growing.length ? growing.map(({ c, trend }) => <button key={c.id} onClick={() => onOpen(c.id)} className="flex w-full justify-between py-1 text-[13px] hover:underline"><span>{c.company}</span><span className="tabular text-muted-foreground">{formatMoney(trend!.recent, cur, true)}</span></button>) : <div className="text-xs text-muted-foreground">None</div>}
            </div>
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-destructive"><TrendingDown className="size-3.5" /> Decreasing</div>
              {shrinking.length ? shrinking.map(({ c, trend }) => <button key={c.id} onClick={() => onOpen(c.id)} className="flex w-full justify-between py-1 text-[13px] hover:underline"><span>{c.company}</span><span className="tabular text-muted-foreground">{formatMoney(trend!.recent, cur, true)}</span></button>) : <div className="text-xs text-muted-foreground">None</div>}
            </div>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
