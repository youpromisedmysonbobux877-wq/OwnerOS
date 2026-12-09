"use client";
import * as React from "react";
import Link from "next/link";
import { format, parseISO, differenceInCalendarDays, isToday } from "date-fns";
import { Sun, Wallet, CalendarClock, MessagesSquare, Lightbulb, ArrowRight, Info } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/session";
import { useFinance, useInsights } from "@/lib/hooks";
import { useTable } from "@/lib/data/store";
import { formatMoney, cn } from "@/lib/utils";
import { taskDisplayStatus, projectBehind, assigneesOf } from "@/lib/insights";
import { InsightRow } from "./insight-row";
import { DemoTag, LoadingBlock } from "@/components/app/primitives";
import { expenseAnomalies } from "@/lib/finance";

function Block({ icon: Icon, title, children, href }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode; href?: string }) {
  return (
    <div className="min-w-0">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">
          <Icon className="size-3.5" /> {title}
        </div>
        {href && <Link href={href} className="text-xs text-muted-foreground hover:text-foreground">Open</Link>}
      </div>
      <ul className="space-y-1.5 text-[13px]">{children}</ul>
    </div>
  );
}
function Item({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <li className={cn("flex gap-2 leading-snug", muted && "text-muted-foreground")}><span className="mt-[7px] size-1 shrink-0 rounded-full bg-muted-foreground/50" /> <span className="min-w-0">{children}</span></li>;
}

/** "Your Business Today": a deterministic summary built from the data in OwnerOS.
 *  Every line is computed from records; nothing is generated or guessed. */
export function Briefing({ full }: { full?: boolean }) {
  const { business } = useSession();
  const cur = business?.currency ?? "USD";
  const { summary: fs, loading: fl, expenses } = useFinance();
  const { insights, loading: il } = useInsights();
  const tasks = useTable("tasks").data;
  const assignments = useTable("task_assignments").data;
  const employees = useTable("employees").data;
  const events = useTable("events").data;
  const projects = useTable("projects").data;
  const clients = useTable("clients").data;
  const emails = useTable("emails").data;
  const deals = useTable("deals").data;
  const integrations = useTable("integrations").data;
  const today = new Date();

  if (fl || il) return <Card className="p-5"><LoadingBlock rows={4} /></Card>;

  const top3 = insights.slice(0, 3);
  const todaysTasks = tasks.filter((t) => t.status !== "completed" && t.due_date && differenceInCalendarDays(parseISO(t.due_date), today) <= 1).sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""));
  const meetings = events.filter((e) => isToday(parseISO(e.start_at))).sort((a, b) => a.start_at.localeCompare(b.start_at));
  const behind = projects.filter((p) => p.status === "active" && projectBehind(p, tasks));
  const review = tasks.filter((t) => t.status === "under_review");
  const newLeads = clients.filter((c) => c.status === "lead" && differenceInCalendarDays(today, parseISO(c.created_at)) <= 14);
  const needFollow = clients.filter((c) => c.next_follow_up && differenceInCalendarDays(parseISO(c.next_follow_up), today) <= 0);
  const actionEmails = emails.filter((e) => e.action_required && e.unread);
  const emailConnected = integrations.some((i) => ["gmail", "outlook"].includes(i.provider) && i.status === "connected");
  const recentExp = expenses.filter((e) => differenceInCalendarDays(today, parseISO(e.date)) <= 7).reduce((s, e) => s + e.amount, 0);
  const spikes = expenseAnomalies(expenses, business?.settings.expense_spike_pct ?? 20);
  const openDeals = deals.filter((d) => ["Negotiation", "Proposal Sent"].includes(d.stage));

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-1 border-b bg-gradient-to-b from-muted/60 to-transparent px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-card shadow-xs ring-1 ring-border"><Sun className="size-4 text-[#c98a00]" /></span>
          <div>
            <div className="flex items-center gap-2"><h2 className="text-[15px] font-semibold tracking-tight">Your Business Today</h2><DemoTag /></div>
            <p className="text-xs text-muted-foreground">{format(today, "EEEE, MMMM d")} · built from your records, refreshed live</p>
          </div>
        </div>
        {!full && <Button variant="ghost" size="sm" asChild><Link href="/briefing">Full briefing <ArrowRight className="size-3.5" /></Link></Button>}
      </div>
      <div className="grid grid-cols-1 gap-6 p-5 lg:grid-cols-[1.1fr_2fr]">
        <div>
          <div className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">Top 3 priorities</div>
          {top3.length ? top3.map((i, n) => <InsightRow key={i.id} insight={i} rank={n + 1} compact />) : <p className="text-sm text-muted-foreground">Nothing urgent. A good day to work on growth.</p>}
          <p className="mt-3 flex items-start gap-1.5 text-[11px] text-muted-foreground"><Info className="mt-px size-3 shrink-0" />Ranked by urgency, amount at stake, and due dates. Rules are transparent — see Settings → Alerts.</p>
        </div>
        <div className={cn("grid gap-6 sm:grid-cols-2", full && "lg:grid-cols-2")}>
          <Block icon={Wallet} title="Financial overview" href="/financials">
            <Item>Collected yesterday: <b className="tabular">{formatMoney(fs.yesterdayRevenue, cur)}</b></Item>
            <Item>Month-to-date invoiced: <b className="tabular">{formatMoney(fs.mtdRevenue, cur)}</b></Item>
            <Item>Expenses in the last 7 days: <b className="tabular">{formatMoney(recentExp, cur)}</b></Item>
            <Item>Outstanding: <b className="tabular">{formatMoney(fs.receivable, cur)}</b> across {fs.openCount} invoice{fs.openCount === 1 ? "" : "s"}{fs.overdueCount ? <> · <span className="text-destructive">{fs.overdueCount} overdue</span></> : null}</Item>
            {spikes.slice(0, full ? 3 : 1).map((s) => <Item key={s.category}>{s.category} spend up {Math.round(s.changePct)}% vs. its 3-month average</Item>)}
            {fs.cashBalance == null && <Item muted>Cash balance unavailable — connect a bank or accounting app, or add a balance.</Item>}
          </Block>
          <Block icon={CalendarClock} title="Today's priorities" href="/tasks">
            {meetings.slice(0, full ? 6 : 3).map((m) => <Item key={m.id}>{format(parseISO(m.start_at), "h:mm a")} · {m.title}</Item>)}
            {todaysTasks.slice(0, full ? 6 : 3).map((t) => (
              <Item key={t.id}>
                <span className={cn(taskDisplayStatus(t) === "overdue" && "text-destructive")}>{t.title}</span>
                <span className="text-muted-foreground"> · {assigneesOf(t.id, assignments, employees).map((e) => e.full_name.split(" ")[0]).join(", ") || "unassigned"}</span>
              </Item>
            ))}
            {review.length > 0 && <Item>{review.length} submission{review.length > 1 ? "s" : ""} waiting for your review</Item>}
            {behind.map((p) => <Item key={p.id}><span className="text-[#c98a00] dark:text-[#fbb315]">Behind:</span> {p.name}</Item>)}
            {!meetings.length && !todaysTasks.length && <Item muted>No meetings or deadlines today.</Item>}
          </Block>
          <Block icon={MessagesSquare} title="Clients & communication" href="/clients">
            {emailConnected || actionEmails.length ? (
              actionEmails.slice(0, full ? 5 : 2).map((e) => <Item key={e.id}><b>{e.from_name}</b>: {e.subject}</Item>)
            ) : (
              <Item muted>Email not connected — important messages will appear here once Gmail or Outlook is linked.</Item>
            )}
            {needFollow.slice(0, full ? 5 : 2).map((c) => <Item key={c.id}>Follow up with {c.name} ({c.company})</Item>)}
            {newLeads.length > 0 && <Item>{newLeads.length} new lead{newLeads.length > 1 ? "s" : ""}: {newLeads.map((c) => c.company ?? c.name).join(", ")}</Item>}
          </Block>
          <Block icon={Lightbulb} title="Opportunities" href="/growth">
            {openDeals.slice(0, full ? 4 : 2).map((d) => <Item key={d.id}>{d.title} — {formatMoney(d.value, cur)} in {d.stage.toLowerCase()}</Item>)}
            {fs.mrr > 0 && <Item>Recurring revenue is {formatMoney(fs.mrr, cur)}/mo — retainers are your steadiest stream.</Item>}
            <Item muted>Industry news appears here when current research is enabled in Growth Intelligence.</Item>
          </Block>
        </div>
      </div>
      {full && insights.length > 3 && (
        <div className="border-t px-5 py-4">
          <div className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-muted-foreground">Everything else needing attention</div>
          {insights.slice(3).map((i) => <InsightRow key={i.id} insight={i} />)}
        </div>
      )}
    </Card>
  );
}
