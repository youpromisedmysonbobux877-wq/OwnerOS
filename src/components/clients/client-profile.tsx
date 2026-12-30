"use client";
import * as React from "react";
import Link from "next/link";
import { format, parseISO, formatDistanceToNow, differenceInCalendarDays } from "date-fns";
import { Mail, Phone, Globe, Pencil, CalendarPlus, ListPlus, Receipt, FileText, Plus, Star, TrendingUp, TrendingDown, Minus, Info, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { relationshipHealth, clientRevenue, clientTrend, taskDisplayStatus, STATUS_LABEL } from "@/lib/insights";
import { invoiceState, invoiceBalance } from "@/lib/finance";
import { formatMoney, cn } from "@/lib/utils";
import { ClientForm } from "@/components/forms/client-form";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useQuickActions } from "@/components/forms/quick-actions";
import { EmptyState } from "@/components/app/primitives";
import { ClientPortalPanel } from "@/components/client-portal/owner-panel";
import type { Client, ClientInteraction } from "@/lib/types";

export function HealthPill({ score, band }: { score: number; band: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium", band === "strong" ? "bg-success-soft text-success" : band === "steady" ? "bg-secondary text-muted-foreground" : "bg-warning-soft text-warning")}>
      <span className={cn("size-1.5 rounded-full", band === "strong" ? "bg-[#0aac23]" : band === "steady" ? "bg-muted-foreground/60" : "bg-[#fbb315]")} />
      {score} · {band}
    </span>
  );
}

/** Suggests the single most useful next step from the client's actual records. */
export function nextAction(c: Client, ctx: { overdue: number; days: number | null; openDeal?: { title: string; stage: string } | null; upcoming?: string | null; stale: number }) {
  if (ctx.overdue > 0) return { label: "Check on the outstanding invoice", kind: "invoice" as const };
  if (ctx.openDeal?.stage === "Proposal Sent") return { label: `Follow up on the proposal: ${ctx.openDeal.title}`, kind: "task" as const };
  if (c.next_follow_up && differenceInCalendarDays(parseISO(c.next_follow_up), new Date()) <= 0) return { label: "Follow-up is due — reach out", kind: "task" as const };
  if (ctx.days != null && ctx.days > ctx.stale) return { label: `Reconnect — last contact ${ctx.days} days ago`, kind: "meeting" as const };
  if (c.status === "lead") return { label: "Schedule a discovery call", kind: "meeting" as const };
  if (ctx.upcoming) return { label: `Prepare for ${ctx.upcoming}`, kind: "task" as const };
  return { label: "Relationship is on track — no action needed", kind: null };
}

export function ClientProfile({ clientId, onClose, startOnPortal }: { clientId: string | null; onClose: () => void; startOnPortal?: boolean }) {
  const store = useStore();
  const { business, role, profile } = useSession();
  const settings = useSettings();
  const { open } = useQuickActions();
  const clients = useTable("clients").data;
  const invoices = useTable("invoices").data;
  const interactions = useTable("client_interactions").data;
  const deals = useTable("deals").data;
  const projects = useTable("projects").data;
  const tasks = useTable("tasks").data;
  const events = useTable("events").data;
  const documents = useTable("documents").data;
  const emails = useTable("emails").data;
  const unread = useTable("client_messages").data.filter((m) => m.client_id === clientId && m.from_client && !m.read_at).length;
  const [editing, setEditing] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [kind, setKind] = React.useState<ClientInteraction["kind"]>("note");
  const c = clients.find((x) => x.id === clientId) ?? null;
  const cur = business?.currency;
  const isOwner = role === "owner";

  if (!c) return <Sheet open={false} onOpenChange={onClose}><SheetContent /></Sheet>;

  const inv = invoices.filter((i) => i.client_id === c.id).sort((a, b) => b.issue_date.localeCompare(a.issue_date));
  const outstanding = inv.filter((i) => ["open", "overdue", "partial"].includes(invoiceState(i)));
  const overdue = inv.filter((i) => invoiceState(i) === "overdue");
  const ints = interactions.filter((i) => i.client_id === c.id).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  const cDeals = deals.filter((d) => d.client_id === c.id);
  const openDeals = cDeals.filter((d) => !["Completed", "Lost Opportunity"].includes(d.stage));
  const cProjects = projects.filter((p) => p.client_id === c.id);
  const cTasks = tasks.filter((t) => t.client_id === c.id || cProjects.some((p) => p.id === t.project_id));
  const upcoming = events.filter((e) => e.client_id === c.id && parseISO(e.start_at) > new Date()).sort((a, b) => a.start_at.localeCompare(b.start_at));
  const docs = documents.filter((d) => d.client_id === c.id);
  const mails = emails.filter((e) => e.client_id === c.id);
  const health = relationshipHealth(c, { invoices, interactions, deals }, settings.health_weights, settings.contact_stale_days);
  const revenue = clientRevenue(c.id, invoices);
  const trend = clientTrend(c.id, invoices);
  const days = c.last_interaction_at ? differenceInCalendarDays(new Date(), parseISO(c.last_interaction_at)) : null;
  const firstInvoice = inv[inv.length - 1];
  const months = firstInvoice ? Math.max(1, differenceInCalendarDays(new Date(), parseISO(firstInvoice.issue_date)) / 30) : 0;
  const ltv = inv.length >= 3 ? revenue : null;
  const action = nextAction(c, { overdue: overdue.length, days, openDeal: openDeals[0], upcoming: upcoming[0]?.title, stale: settings.contact_stale_days });

  const logInteraction = async () => {
    if (!note.trim()) return;
    const now = new Date().toISOString();
    await store.insert("client_interactions", { client_id: c.id, kind, summary: note.trim(), occurred_at: now });
    await store.update("clients", c.id, { last_interaction_at: now });
    setNote("");
    toast.success("Logged");
  };

  const doAction = () => {
    if (action.kind === "meeting") open("meeting", { event: { title: `Meeting with ${c.name}`, client_id: c.id } });
    else if (action.kind === "invoice") open("task", { task: { title: `Check on outstanding invoice — ${c.company ?? c.name}`, client_id: c.id } });
    else if (action.kind === "task") open("task", { task: { title: action.label, client_id: c.id } });
  };

  const TrendIcon = trend?.direction === "up" ? TrendingUp : trend?.direction === "down" ? TrendingDown : Minus;

  return (
    <Sheet open={!!clientId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-2xl">
        <SheetHeader>
          <div className="flex items-start gap-3">
            <Avatar name={c.name} size={44} />
            <div className="min-w-0 flex-1">
              <SheetTitle className="flex items-center gap-2">
                {c.name} {c.important && <Star className="size-3.5 fill-current text-[#c98a00]" />}
              </SheetTitle>
              <SheetDescription>{[c.company, c.category].filter(Boolean).join(" · ")}</SheetDescription>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Badge variant={c.status === "active" ? "success" : c.status === "lead" || c.status === "prospect" ? "brand" : "default"} className="capitalize">{c.status}</Badge>
                <HealthPill score={health.score} band={health.band} />
                {c.tags.map((t) => <Badge key={t} variant="outline">{t}</Badge>)}
              </div>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {c.email && <Button size="xs" variant="outline" asChild><a href={`mailto:${c.email}`}><Mail className="size-3" /> Email</a></Button>}
            {c.phone && <Button size="xs" variant="outline" asChild><a href={`tel:${c.phone}`}><Phone className="size-3" /> Call</a></Button>}
            <Button size="xs" variant="outline" onClick={() => open("meeting", { event: { title: `Meeting with ${c.name}`, client_id: c.id } })}><CalendarPlus className="size-3" /> Schedule</Button>
            <Button size="xs" variant="outline" onClick={() => open("task", { task: { title: `Follow up with ${c.name}`, client_id: c.id } })}><ListPlus className="size-3" /> Task</Button>
            {isOwner && <Button size="xs" variant="outline" onClick={() => open("invoice", { clientId: c.id })}><Receipt className="size-3" /> Invoice</Button>}
            <Button size="xs" variant="ghost" onClick={() => setEditing(true)}><Pencil className="size-3" /> Edit</Button>
          </div>
        </SheetHeader>

        <div className="p-5">
          <div className="mb-5 rounded-xl border bg-brand-soft/40 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-brand">Recommended next action</div>
            <div className="mt-1 flex items-center justify-between gap-3">
              <span className="text-sm font-medium">{action.label}</span>
              {action.kind && <Button size="xs" onClick={doAction}>{action.kind === "meeting" ? "Schedule" : "Create task"}</Button>}
            </div>
            <p className="mt-1.5 text-[11px] text-muted-foreground">Suggested from invoices, interactions, and open deals. It reflects recorded activity only, not anyone&apos;s intentions.</p>
          </div>

          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Total revenue", isOwner ? formatMoney(revenue, cur) : "—"],
              ["Lifetime value", isOwner ? (ltv != null ? formatMoney(ltv, cur) : "Not enough data") : "—"],
              ["Outstanding", isOwner ? formatMoney(outstanding.reduce((s, i) => s + invoiceBalance(i), 0), cur) : "—"],
              ["Last interaction", days == null ? "Never" : days === 0 ? "Today" : `${days}d ago`],
            ].map(([l, v]) => (
              <div key={l} className="rounded-lg border p-3">
                <div className="text-[11px] text-muted-foreground">{l}</div>
                <div className="mt-0.5 text-sm font-semibold tabular">{v}</div>
              </div>
            ))}
          </div>

          <Tabs key={c.id} defaultValue={startOnPortal ? "portal" : "overview"}>
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="activity">Activity</TabsTrigger>
              {isOwner && <TabsTrigger value="invoices">Invoices</TabsTrigger>}
              <TabsTrigger value="work">Projects & tasks</TabsTrigger>
              <TabsTrigger value="docs">Documents</TabsTrigger>
              <TabsTrigger value="portal">Client portal{unread > 0 && <Badge variant="brand">{unread}</Badge>}</TabsTrigger>
            </TabsList>
            <TabsContent value="overview" className="space-y-5">
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">Relationship health <Info className="size-3" /></div>
                <div className="space-y-2.5">
                  {health.signals.map((s) => (
                    <div key={s.key} className="grid grid-cols-[110px_1fr_auto] items-center gap-3 text-[12.5px]">
                      <span className="text-muted-foreground">{s.label}</span>
                      <Progress value={s.score} indicatorClassName={s.score < 40 ? "bg-[#f18a59]" : "bg-foreground/70"} />
                      <span className="w-44 truncate text-right text-xs text-muted-foreground">{s.detail}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">Weights are configurable in Settings → Alerts. The score summarizes recorded signals; it is not a judgment about the client.</p>
              </div>
              {isOwner && trend && (
                <div className="flex items-center gap-2 rounded-lg border p-3 text-[13px]">
                  <TrendIcon className={cn("size-4", trend.direction === "up" ? "text-success" : trend.direction === "down" ? "text-destructive" : "text-muted-foreground")} />
                  Business activity is <b>{trend.direction === "up" ? "increasing" : trend.direction === "down" ? "decreasing" : "steady"}</b>: {formatMoney(trend.recent, cur)} invoiced in the last 90 days vs {formatMoney(trend.prior, cur)} the 90 days before.
                </div>
              )}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Detail label="Email" value={c.email} href={c.email ? `mailto:${c.email}` : undefined} icon={Mail} />
                <Detail label="Phone" value={c.phone} href={c.phone ? `tel:${c.phone}` : undefined} icon={Phone} />
                <Detail label="Website" value={c.website} href={c.website ?? undefined} icon={Globe} />
                <Detail label="Next follow-up" value={c.next_follow_up ? format(parseISO(c.next_follow_up), "MMM d, yyyy") : null} />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Upcoming meetings</div>
                  {upcoming.length ? upcoming.map((e) => <div key={e.id} className="text-[13px]">{format(parseISO(e.start_at), "EEE MMM d, h:mm a")} · {e.title}</div>) : <div className="text-[13px] text-muted-foreground">None scheduled</div>}
                </div>
                <div>
                  <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Open opportunities</div>
                  {openDeals.length ? openDeals.map((d) => <div key={d.id} className="text-[13px]">{d.title} · {d.stage}{isOwner ? ` · ${formatMoney(d.value, cur)}` : ""}</div>) : <div className="text-[13px] text-muted-foreground">None</div>}
                </div>
              </div>
              {(c.notes || c.preferences) && (
                <div className="space-y-2 rounded-lg bg-muted/50 p-3 text-[13px]">
                  {c.notes && <p><span className="font-medium">Notes: </span>{c.notes}</p>}
                  {c.preferences && <p><span className="font-medium">Preferences: </span>{c.preferences}</p>}
                </div>
              )}
            </TabsContent>
            <TabsContent value="activity">
              <div className="mb-4 rounded-lg border p-3">
                <div className="mb-2 flex gap-2">
                  <SimpleSelect className="h-8 w-32" value={kind} onChange={(k) => setKind((k ?? "note") as ClientInteraction["kind"])} options={[{ value: "note", label: "Note" }, { value: "call", label: "Call" }, { value: "meeting", label: "Meeting notes" }, { value: "email", label: "Email" }]} />
                  <span className="self-center text-xs text-muted-foreground">Logged by {profile?.full_name}</span>
                </div>
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="What happened? Decisions, next steps…" className="min-h-16" />
                <div className="mt-2 flex justify-end"><Button size="sm" onClick={logInteraction} disabled={!note.trim()}><Plus className="size-3.5" /> Log activity</Button></div>
              </div>
              <ol className="relative space-y-4 border-l pl-5">
                {[...ints.map((i) => ({ id: i.id, at: i.occurred_at, title: i.kind, body: i.summary })), ...mails.map((m) => ({ id: m.id, at: m.received_at, title: "email received", body: m.subject }))]
                  .sort((a, b) => b.at.localeCompare(a.at))
                  .map((i) => (
                    <li key={i.id} className="relative">
                      <span className="absolute top-1.5 -left-[25px] size-2 rounded-full border-2 border-card bg-muted-foreground/60" />
                      <div className="text-xs text-muted-foreground"><span className="font-medium capitalize text-foreground">{i.title}</span> · {formatDistanceToNow(parseISO(i.at), { addSuffix: true })}</div>
                      <div className="mt-0.5 text-[13px]">{i.body}</div>
                    </li>
                  ))}
                {!ints.length && !mails.length && <li className="text-sm text-muted-foreground">No activity recorded yet.</li>}
              </ol>
            </TabsContent>
            {isOwner && (
              <TabsContent value="invoices">
                {inv.length === 0 ? <EmptyState icon={Receipt} title="No invoices" action={<Button size="sm" onClick={() => open("invoice", { clientId: c.id })}>Create invoice</Button>} /> : (
                  <div className="divide-y rounded-lg border">
                    {inv.map((i) => {
                      const st = invoiceState(i);
                      return (
                        <Link key={i.id} href={`/financials?tab=invoices&invoice=${i.id}`} className="flex items-center justify-between px-3 py-2.5 text-[13px] hover:bg-muted/50">
                          <span><span className="font-medium">{i.number}</span> <span className="text-muted-foreground">· {format(parseISO(i.issue_date), "MMM d, yyyy")}</span></span>
                          <span className="flex items-center gap-2"><span className="tabular">{formatMoney(i.total, cur)}</span><Badge variant={st === "paid" ? "success" : st === "overdue" ? "danger" : "outline"} className="capitalize">{st}</Badge></span>
                        </Link>
                      );
                    })}
                  </div>
                )}
                {months > 0 && <p className="mt-2 text-xs text-muted-foreground">Client for {Math.round(months)} months · {inv.length} invoices · average {formatMoney(revenue / Math.max(1, inv.length), cur)}</p>}
              </TabsContent>
            )}
            <TabsContent value="work" className="space-y-4">
              <div>
                <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Projects</div>
                {cProjects.length ? cProjects.map((p) => <div key={p.id} className="flex justify-between text-[13px]"><span>{p.name}</span><Badge variant="outline" className="capitalize">{p.status.replace("_", " ")}</Badge></div>) : <div className="text-[13px] text-muted-foreground">No projects</div>}
              </div>
              <div>
                <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Tasks & follow-ups</div>
                {cTasks.length ? cTasks.map((t) => {
                  const s = taskDisplayStatus(t);
                  return <Link href={`/tasks?task=${t.id}`} key={t.id} className="flex justify-between py-0.5 text-[13px] hover:underline"><span>{t.title}</span><Badge variant={s === "overdue" ? "danger" : s === "completed" ? "success" : "outline"}>{STATUS_LABEL[s]}</Badge></Link>;
                }) : <div className="text-[13px] text-muted-foreground">No tasks</div>}
              </div>
            </TabsContent>
            <TabsContent value="portal"><ClientPortalPanel client={c} /></TabsContent>
            <TabsContent value="docs">
              {docs.length ? docs.map((d) => <Link key={d.id} href={`/vault?doc=${d.id}`} className="flex items-center gap-2 py-1.5 text-[13px] hover:underline"><FileText className="size-4 text-muted-foreground" />{d.name}</Link>) : <EmptyState icon={FileText} title="No documents linked" description="Upload contracts or proposals and link them to this client in Business Vault." />}
            </TabsContent>
          </Tabs>
          {isOwner && (
            <div className="mt-8 border-t pt-4">
              <ConfirmDialog
                trigger={<Button size="xs" variant="ghost" className="text-destructive"><Trash2 className="size-3" /> Delete client</Button>}
                title={`Delete ${c.name}?`}
                description="Their interactions are deleted too. Invoices and projects are kept but unlinked. This can't be undone."
                destructive
                confirmLabel="Delete client"
                onConfirm={async () => { await store.remove("clients", c.id); toast.success("Client deleted"); onClose(); }}
              />
            </div>
          )}
        </div>
        <ClientForm open={editing} onOpenChange={setEditing} client={c} />
      </SheetContent>
    </Sheet>
  );
}

function Detail({ label, value, href, icon: Icon }: { label: string; value: string | null | undefined; href?: string; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <div>
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="mt-0.5 flex items-center gap-1.5 truncate text-[13px]">
        {Icon && <Icon className="size-3.5 text-muted-foreground" />}
        {value ? href ? <a href={href} className="truncate hover:underline" target={href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">{value}</a> : value : <span className="text-muted-foreground">—</span>}
      </div>
    </div>
  );
}
