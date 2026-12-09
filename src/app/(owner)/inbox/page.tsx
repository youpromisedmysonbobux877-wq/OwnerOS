"use client";
import * as React from "react";
import Link from "next/link";
import { format, formatDistanceToNowStrict, parseISO, isToday } from "date-fns";
import { AlertCircle, Inbox as InboxIcon, Users, DollarSign, Sparkles, Building2, Mail, Star, CheckCircle2, ListPlus, Copy, ExternalLink, PenLine, Link2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, EmptyState, SourceBadge, LoadingBlock } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Avatar } from "@/components/ui/avatar";
import { useQuickActions } from "@/components/forms/quick-actions";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";
import type { Email } from "@/lib/types";

const VIEWS = [
  { id: "action", label: "Action required", icon: AlertCircle },
  { id: "client", label: "Clients", icon: Users },
  { id: "financial", label: "Financial", icon: DollarSign },
  { id: "opportunity", label: "Opportunities", icon: Sparkles },
  { id: "internal", label: "Internal", icon: Building2 },
  { id: "all", label: "All highlights", icon: InboxIcon },
] as const;

/** Quick, transparent summary: key sentences plus any amounts, dates, and direct asks found in the text. */
function summarize(e: Email) {
  const text = (e.body ?? e.snippet).replace(/\s+/g, " ").trim();
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const asks = sentences.filter((s) => /\?|please|could you|can you|need|let me know|confirm|send/i.test(s)).slice(0, 2);
  const amounts = Array.from(new Set(text.match(/\$\s?\d[\d,]*(?:\.\d{2})?k?/gi) ?? []));
  const dates = Array.from(new Set(text.match(/\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}\b|\bnext week\b|\btomorrow\b|\bend of (?:the )?(?:week|month)\b/gi) ?? []));
  return { gist: sentences.slice(0, 2).join(" "), asks, amounts, dates };
}

function draftReply(e: Email, sender: string, business: string) {
  const first = e.from_name.split(" ")[0];
  const s = summarize(e);
  const lines = [`Hi ${first},`, "", `Thanks for your note about ${e.subject.replace(/^(re|fwd?):\s*/i, "").toLowerCase()}.`];
  if (e.category === "financial") lines.push("I'm looking into this now and will confirm the details shortly.");
  else if (s.asks.length) lines.push("Happy to help with this. I'll get back to you with specifics shortly.");
  else lines.push("I'll review and follow up with next steps.");
  if (s.dates.length) lines.push(`Noted on timing (${s.dates[0]}).`);
  lines.push("", "Best,", sender, business);
  return lines.join("\n");
}

function Detail({ e }: { e: Email }) {
  const store = useStore();
  const { mode, profile, business, accessToken } = useSession();
  const clients = useTable("clients").data;
  const integrations = useTable("integrations").data;
  const qa = useQuickActions();
  const [draft, setDraft] = React.useState<string | null>(null);
  const [drafting, setDrafting] = React.useState(false);
  React.useEffect(() => setDraft(null), [e.id]);
  const s = summarize(e);
  const client = clients.find((c) => c.id === e.client_id);
  const mailConnected = integrations.some((i) => ["gmail", "outlook"].includes(i.provider) && i.status === "connected");

  const makeDraft = async () => {
    if (mode === "live") {
      setDrafting(true);
      try {
        const token = await accessToken();
        const res = await fetch("/api/ai/draft", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ emailId: e.id, businessId: business?.id }) });
        const body = await res.json().catch(() => ({}));
        if (res.ok && body.draft) { setDraft(body.draft); return; }
      } catch { /* fall back to a template draft */ } finally { setDrafting(false); }
    }
    setDraft(draftReply(e, profile?.full_name ?? "", business?.name ?? ""));
  };
  const saveToMailbox = async () => {
    const token = await accessToken();
    const res = await fetch("/api/integrations/mail/draft", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ emailId: e.id, body: draft, businessId: business?.id }) });
    if (res.ok) toast.success("Saved as a draft in your mailbox. Review and send it from there.");
    else toast.error("Couldn't save the draft. Check your email connection in My Business.");
  };

  return (
    <div className="flex h-full flex-col">
      <div className="border-b px-5 py-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {e.action_required && <Badge variant="danger"><AlertCircle className="size-3" />Action required</Badge>}
          <Badge variant="outline" className="capitalize">{e.category}</Badge>
          {e.important && <Badge variant="warning"><Star className="size-3" />Important</Badge>}
          <SourceBadge source={e.source} />
        </div>
        <h2 className="mt-2 text-[16px] font-semibold tracking-[-0.01em]">{e.subject}</h2>
        <div className="mt-1.5 flex items-center gap-2 text-[13px]"><Avatar name={e.from_name} size={22} /><span className="font-medium">{e.from_name}</span><span className="text-muted-foreground">{e.from_email} · {format(parseISO(e.received_at), "EEE MMM d, h:mm a")}</span></div>
        <div className="mt-3 flex flex-wrap gap-2">
          {e.action_required && <Button size="sm" variant="outline" onClick={async () => { await store.update("emails", e.id, { action_required: false, unread: false }); toast.success("Marked as handled"); }}><CheckCircle2 className="size-3.5" /> Mark handled</Button>}
          <Button size="sm" variant="outline" onClick={() => qa.open("task", { task: { title: `Follow up: ${e.subject}`, client_id: e.client_id, description: `From ${e.from_name} <${e.from_email}>: ${s.gist}` } })}><ListPlus className="size-3.5" /> Create task</Button>
          {client && <Button size="sm" variant="ghost" asChild><Link href={`/clients?client=${client.id}`}><Users className="size-3.5" /> {client.company ?? client.name}</Link></Button>}
        </div>
      </div>
      <div className="grid flex-1 content-start gap-5 overflow-y-auto px-5 py-4 text-[13.5px] scrollbar-thin">
        <div className="rounded-xl border bg-brand-soft/30 p-3.5">
          <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-brand"><Sparkles className="size-3.5" />Quick summary</div>
          <p>{s.gist}</p>
          {(s.asks.length > 0 || s.amounts.length > 0 || s.dates.length > 0) && (
            <ul className="mt-2 grid gap-1 text-[13px] text-muted-foreground">
              {s.asks.map((a) => <li key={a}>• They&apos;re asking: <span className="text-foreground">{a}</span></li>)}
              {s.amounts.length > 0 && <li>• Amounts mentioned: <span className="text-foreground">{s.amounts.join(", ")}</span></li>}
              {s.dates.length > 0 && <li>• Timing mentioned: <span className="text-foreground">{s.dates.join(", ")}</span></li>}
            </ul>
          )}
          <p className="mt-2 text-[11.5px] text-muted-foreground">Pulled from the email text. Check the original before acting.</p>
        </div>
        <div className="whitespace-pre-wrap leading-relaxed text-foreground/90">{e.body ?? e.snippet}</div>
        <div className="rounded-xl border p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 font-medium"><PenLine className="size-3.5" />Reply draft</span><span className="flex items-center gap-1 text-[11.5px] text-muted-foreground"><ShieldCheck className="size-3" />Never sent automatically</span></div>
          {draft == null ? <Button size="sm" variant="outline" disabled={drafting} onClick={makeDraft}><Sparkles className="size-3.5" /> {drafting ? "Drafting…" : "Draft a reply"}</Button> : (
            <>
              <Textarea value={draft} onChange={(x) => setDraft(x.target.value)} className="min-h-44 font-[inherit]" />
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(draft); toast.success("Copied"); }}><Copy className="size-3.5" /> Copy</Button>
                <Button size="sm" variant="outline" asChild><a href={`mailto:${e.from_email}?subject=${encodeURIComponent(`Re: ${e.subject.replace(/^re:\s*/i, "")}`)}&body=${encodeURIComponent(draft)}`}><ExternalLink className="size-3.5" /> Open in my mail app</a></Button>
                {mode === "live" && mailConnected && <Button size="sm" onClick={saveToMailbox}><Mail className="size-3.5" /> Save as draft in mailbox</Button>}
                <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Discard</Button>
              </div>
              <p className="mt-2 text-[11.5px] text-muted-foreground">Edit freely. OwnerOS doesn&apos;t send email for you. You review and send it yourself.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function InboxPage() {
  const { data: emails, loading } = useTable("emails");
  const integrations = useTable("integrations").data;
  const { mode } = useSession();
  const store = useStore();
  const [view, setView] = React.useState<(typeof VIEWS)[number]["id"]>("action");
  const [sel, setSel] = React.useState<string | null>(null);
  const connected = integrations.filter((i) => ["gmail", "outlook"].includes(i.provider) && i.status === "connected");
  const rows = emails.filter((e) => view === "all" || (view === "action" ? e.action_required : e.category === view)).sort((a, b) => b.received_at.localeCompare(a.received_at));
  const current = emails.find((e) => e.id === sel) ?? rows[0] ?? null;
  const count = (id: string) => emails.filter((e) => (id === "action" ? e.action_required : id === "all" ? true : e.category === id) && (id !== "all" ? true : e.unread)).length;
  React.useEffect(() => { if (current?.unread) void store.update("emails", current.id, { unread: false }); }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <PageHeader
        title="Inbox Highlights"
        description="The emails that need you, sorted and summarized. Read-only, and nothing is ever sent without you."
        actions={connected.length ? <Badge variant="success"><Mail className="size-3" />{connected.map((c) => c.account_label ?? c.provider).join(", ")}</Badge> : <Button size="sm" variant="outline" asChild><Link href="/business?tab=connections"><Link2 className="size-3.5" /> Connect Gmail or Outlook</Link></Button>}
      />
      {mode === "demo" && <p className="mb-3 text-xs text-muted-foreground">These are sample emails for the demo. In your workspace, highlights come from your connected mailbox.</p>}
      <div className="mb-3 flex gap-1 overflow-x-auto scrollbar-thin">
        {VIEWS.map((v) => {
          const n = count(v.id);
          return <button key={v.id} onClick={() => { setView(v.id); setSel(null); }} className={cn("flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] text-muted-foreground transition hover:bg-accent", view === v.id && "bg-card font-medium text-foreground shadow-sm ring-1 ring-border")}><v.icon className="size-3.5" />{v.label}{n > 0 && <span className={cn("tabular rounded-full px-1.5 text-[10.5px]", v.id === "action" ? "bg-danger-soft text-danger" : "bg-secondary")}>{n}</span>}</button>;
        })}
      </div>
      {loading ? <LoadingBlock /> : rows.length === 0 ? <EmptyState icon={InboxIcon} title={view === "action" ? "Nothing needs action" : "No emails here"} description={view === "action" ? "You're caught up." : undefined} /> : (
        <div className="grid grid-cols-1 overflow-hidden surface rounded-xl border lg:h-[calc(100vh-260px)] lg:min-h-[520px] lg:grid-cols-[360px_1fr]">
          <div className="divide-y overflow-y-auto border-b scrollbar-thin lg:border-b-0 lg:border-r">
            {rows.map((e) => (
              <button key={e.id} onClick={() => setSel(e.id)} className={cn("block w-full px-4 py-3 text-left transition hover:bg-accent/40", current?.id === e.id && "bg-accent/60")}>
                <div className="flex items-center gap-2 text-[13px]">
                  {e.unread && <span className="size-1.5 shrink-0 rounded-full bg-brand" />}
                  <span className={cn("truncate", e.unread ? "font-semibold" : "font-medium")}>{e.from_name}</span>
                  <span className="tabular ml-auto shrink-0 text-xs text-muted-foreground">{isToday(parseISO(e.received_at)) ? format(parseISO(e.received_at), "h:mm a") : formatDistanceToNowStrict(parseISO(e.received_at), { addSuffix: false })}</span>
                </div>
                <div className="mt-0.5 truncate text-[13px]">{e.subject}</div>
                <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{e.snippet}</div>
                <div className="mt-1.5 flex gap-1">{e.action_required && <Badge variant="danger" className="text-[10.5px]">Action</Badge>}{e.important && <Star className="size-3 text-[#fbb315]" />}</div>
              </button>
            ))}
          </div>
          <div className="min-h-0 min-w-0">{current && <Detail e={current} />}</div>
        </div>
      )}
    </>
  );
}
