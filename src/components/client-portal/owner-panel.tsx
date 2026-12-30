"use client";
import * as React from "react";
import Link from "next/link";
import { addDays, format, formatDistanceToNow, parseISO } from "date-fns";
import { Copy, ExternalLink, MoreHorizontal, Plus, Receipt, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ErrorState, LoadingBlock, Spinner } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { getSupabase } from "@/lib/data/supabase-client";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/api-client";
import { exactMoney, livePortalApi, nextNumber, quoteExpired } from "@/lib/client-portal";
import type { Client, ClientPortalUser, Quote } from "@/lib/types";
import { errorText, FileShare, LineItems, MessageThread, quoteBadge, shortDate, usePoll } from "./shared";
import { QuoteForm } from "./quote-form";

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex min-h-7 items-center justify-between gap-2"><h3 className="text-[13px] font-semibold">{title}</h3>{action}</div>
      {children}
    </section>
  );
}

/** Tells the client by email that something is waiting. The item is already in their portal either way. */
function useNotifyClient() {
  const api = useApi();
  const { mode } = useSession();
  return React.useCallback(async (kind: "quote" | "message" | "file", id: string) => {
    if (mode === "demo") return void (kind === "quote" && toast.success("Quote sent to the demo client"));
    const r = await api<{ emailed?: number; reason?: string }>("/api/client-portal/notify", { body: { kind, id } });
    if (r.ok && r.body.emailed && !r.body.reason) { if (kind === "quote") toast.success("Quote sent. The client got an email."); return; }
    if (r.body.reason === "recent") return;
    if (r.body.reason === "no_access") return void toast.warning("It's saved, but nobody at this client has portal access yet. Invite them to let them see it.");
    if (r.body.reason === "not_configured") return void (kind === "quote" && toast.warning("It's in their portal. Email isn't set up yet, so let the client know yourself."));
    toast.warning("It's in their portal, but the email to the client couldn't be sent.");
  }, [api, mode]);
}

function Access({ client, people }: { client: Client; people: ClientPortalUser[] }) {
  const store = useStore();
  const api = useApi();
  const { mode, role, business } = useSession();
  const [email, setEmail] = React.useState(people.length ? "" : client.email ?? "");
  const [busy, setBusy] = React.useState(false);
  const [link, setLink] = React.useState<{ email: string; url: string } | null>(null);
  const isOwner = role === "owner";
  const [now] = React.useState(() => Date.now());

  const invite = async (to: string) => {
    if (mode === "demo") return void toast.info("Invitations need a real account. In the demo, use Preview as client.");
    setBusy(true);
    try {
      const r = await api<{ link: string; emailed: boolean; emailError: string | null }>("/api/client-portal/invite", { body: { clientId: client.id, email: to } });
      if (!r.ok) return void toast.error(r.body.error ?? "Couldn't create the invitation.");
      setLink({ email: to, url: r.body.link });
      setEmail("");
      await store.refresh("client_portal_users");
      if (r.body.emailed) toast.success(`Invitation emailed to ${to}`);
      else toast.warning(r.body.emailError ?? "Email isn't set up yet. Copy the link and send it yourself.");
    } finally { setBusy(false); }
  };
  const revoke = async (p: ClientPortalUser) => {
    try {
      if (mode === "demo") await store.update("client_portal_users", p.id, { status: "revoked" });
      else {
        const { error } = await getSupabase().rpc("client_portal_revoke", { p_access: p.id });
        if (error) throw new Error(error.message);
        await store.refresh("client_portal_users");
      }
      toast.success("Access removed");
    } catch (e) { toast.error(errorText(e)); }
  };

  return (
    <Section title="Who has access" action={mode === "demo" && client.id === "c-northwind" ? <Button size="xs" variant="outline" asChild><Link href="/client"><ExternalLink className="size-3" /> Preview as client</Link></Button> : undefined}>
      {people.length > 0 && (
        <div className="mb-3 divide-y rounded-xl border text-[13px]">
          {people.map((p) => {
            const lapsed = p.status === "invited" && !!p.token_expires_at && parseISO(p.token_expires_at).getTime() < now;
            return (
              <div key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.email}</div>
                  <div className="text-xs text-muted-foreground">{p.status === "active" ? (p.last_seen_at ? `Last seen ${formatDistanceToNow(parseISO(p.last_seen_at), { addSuffix: true })}` : "Has access") : p.status === "invited" ? (lapsed ? "The invitation expired" : "Hasn't accepted yet") : "Can't open the portal"}</div>
                </div>
                <Badge variant={p.status === "active" ? "success" : p.status === "invited" && !lapsed ? "brand" : "outline"}>{p.status === "active" ? "Active" : p.status === "invited" ? (lapsed ? "Expired" : "Invited") : "Removed"}</Badge>
                {isOwner && p.status !== "active" && <Button size="xs" variant="outline" disabled={busy} onClick={() => void invite(p.email)}>New invitation</Button>}
                {isOwner && p.status !== "revoked" && <ConfirmDialog trigger={<Button size="xs" variant="ghost" className="text-destructive">Remove</Button>} title={`Remove access for ${p.email}?`} description="They can't open this portal any more. Messages, files and quotes stay." destructive confirmLabel="Remove access" onConfirm={() => revoke(p)} />}
              </div>
            );
          })}
        </div>
      )}
      {isOwner ? (
        <>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void invite(email.trim()); }}>
            <Input type="email" required aria-label="Email to invite" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="client@example.com" className="h-8" />
            <Button type="submit" size="sm" disabled={busy || !email.trim()}>{busy ? <Spinner /> : <UserPlus className="size-3.5" />} Invite</Button>
          </form>
          <p className="mt-1.5 text-xs text-muted-foreground">They&apos;ll see this client&apos;s sent and paid invoices, quotes, files and messages. They never see your notes, drafts or anything else in {business?.name ?? "your business"}.</p>
          {link && (
            <div className="mt-3 rounded-xl border bg-brand-soft/40 p-3">
              <div className="text-[13px] font-medium">Invitation link for {link.email}</div>
              <div className="mt-2 flex gap-2">
                <Input readOnly aria-label="Invitation link" value={link.url} className="h-8 text-xs" onFocus={(e) => e.target.select()} />
                <Button size="sm" variant="outline" onClick={() => navigator.clipboard.writeText(link.url).then(() => toast.success("Link copied"), () => toast.error("Couldn't copy. Select the link and copy it."))}><Copy className="size-3.5" /> Copy</Button>
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">Works for 14 days, only for that email address, and is shown only once.</p>
            </div>
          )}
        </>
      ) : people.length === 0 && <p className="text-[13px] text-muted-foreground">Nobody yet. The owner can invite this client.</p>}
    </Section>
  );
}

function Quotes({ client }: { client: Client }) {
  const store = useStore();
  const { business, mode } = useSession();
  const notify = useNotifyClient();
  const { data, loading, error, reload } = useTable("quotes");
  const [form, setForm] = React.useState<{ open: boolean; quote?: Quote | null }>({ open: false });
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const cur = business?.currency ?? "USD";
  const quotes = data.filter((q) => q.client_id === client.id).sort((a, b) => b.created_at.localeCompare(a.created_at));

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); if (done) toast.success(done); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
  };
  const toInvoice = (q: Quote) => act(async () => {
    await store.refresh("invoices");
    const today = new Date();
    const inv = await store.insert("invoices", {
      client_id: client.id, project_id: null, number: nextNumber("INV", store.get("invoices").map((i) => i.number)), issue_date: format(today, "yyyy-MM-dd"), due_date: format(addDays(today, 30), "yyyy-MM-dd"),
      status: "draft", items: q.items, tax_rate: q.tax_rate, total: q.total, amount_paid: 0, notes: null, source: mode === "demo" ? "demo" : "manual",
    });
    await store.update("quotes", q.id, { invoice_id: inv.id });
    toast.success(`${inv.number} created as a draft. Review it in Financials, then send it.`);
  });

  return (
    <Section title="Quotes" action={<Button size="xs" variant="outline" onClick={() => setForm({ open: true })}><Plus className="size-3" /> New quote</Button>}>
      {error ? <ErrorState message={error} onRetry={reload} /> : loading ? <LoadingBlock rows={2} /> : quotes.length === 0 ? <p className="text-[13px] text-muted-foreground">No quotes yet. Send one and the client can approve it in their portal.</p> : (
        <div className="divide-y rounded-xl border text-[13px]">
          {quotes.map((q) => (
            <div key={q.id} className="px-3 py-2.5">
              <div className="flex items-center gap-2">
                <button className="min-w-0 flex-1 text-left" aria-expanded={openId === q.id} onClick={() => setOpenId(openId === q.id ? null : q.id)}>
                  <span className="block truncate font-medium">{q.title}</span>
                  <span className="block text-xs text-muted-foreground">{q.number} · {exactMoney(q.total, cur)}{q.valid_until && q.status === "sent" ? ` · valid until ${shortDate(q.valid_until)}` : ""}</span>
                </button>
                {quoteBadge(q.status, quoteExpired(q))}
                {q.status === "approved" ? (q.invoice_id ? <Button size="xs" variant="ghost" asChild><Link href={`/financials?tab=invoices&invoice=${q.invoice_id}`}>View invoice</Link></Button> : <Button size="xs" disabled={busy} onClick={() => void toInvoice(q)}><Receipt className="size-3" /> Create invoice</Button>) : (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button size="icon-sm" variant="ghost" aria-label={`Actions for ${q.number}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => setForm({ open: true, quote: q })}>{q.status === "draft" || q.status === "sent" ? "Edit" : "Revise and resend"}</DropdownMenuItem>
                      {q.status === "draft" && <DropdownMenuItem onSelect={() => void act(async () => { const s = await store.update("quotes", q.id, { status: "sent" }); await notify("quote", s.id); })}>Send to client</DropdownMenuItem>}
                      {q.status === "sent" && <DropdownMenuItem onSelect={() => void act(() => store.update("quotes", q.id, { status: "withdrawn" }), "Quote withdrawn")}>Withdraw</DropdownMenuItem>}
                      {q.status === "draft" && <DropdownMenuItem onSelect={() => void act(() => store.remove("quotes", q.id), "Draft deleted")}>Delete draft</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
              {q.responded_at && <p className="mt-1 text-xs text-muted-foreground">{q.status === "approved" ? "Approved" : "Declined"} by {q.responded_by_name} on {shortDate(q.responded_at)}{q.response_note ? `: “${q.response_note}”` : ""}</p>}
              {openId === q.id && <div className="mt-3"><LineItems items={q.items} taxRate={q.tax_rate} total={q.total} currency={cur} />{q.notes && <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{q.notes}</p>}</div>}
            </div>
          ))}
        </div>
      )}
      <QuoteForm open={form.open} quote={form.quote} client={client} onOpenChange={(o) => setForm((f) => ({ ...f, open: o }))} onSent={(q) => void notify("quote", q.id)} />
    </Section>
  );
}

/** The business side of one client's portal: access, quotes, files and messages. */
export function ClientPortalPanel({ client }: { client: Client }) {
  const store = useStore();
  const { role, profile, mode, business } = useSession();
  const notify = useNotifyClient();
  const access = useTable("client_portal_users");
  const files = useTable("client_files").data.filter((f) => f.client_id === client.id).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const allMessages = useTable("client_messages").data;
  const messages = React.useMemo(() => allMessages.filter((m) => m.client_id === client.id).sort((a, b) => a.created_at.localeCompare(b.created_at)), [allMessages, client.id]);
  const people = access.data.filter((p) => p.client_id === client.id);
  usePoll(() => void store.refresh("client_messages", "client_files", "quotes", "client_portal_users"));

  // Reading the thread marks the client's messages as seen.
  const unread = messages.filter((m) => m.from_client && !m.read_at).map((m) => m.id).join();
  React.useEffect(() => {
    if (!unread) return;
    const t = setTimeout(async () => {
      if (mode === "demo") {
        const at = new Date().toISOString();
        await Promise.all(unread.split(",").map((id) => store.update("client_messages", id, { read_at: at })));
      } else {
        const { error } = await getSupabase().rpc("client_messages_mark_read", { p_client: client.id });
        if (!error) await store.refresh("client_messages");
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [unread, mode, store, client.id]);

  if (access.error) return <ErrorState message={`The client portal isn't available yet: ${access.error}`} onRetry={access.reload} />;
  if (access.loading) return <LoadingBlock rows={4} />;
  return (
    <div className="grid gap-7">
      <Access client={client} people={people} />
      {role === "owner" && <Quotes client={client} />}
      <Section title="Messages">
        <MessageThread side="business" messages={messages} otherName={client.name} onSend={async (body) => {
          const m = await store.insert("client_messages", { client_id: client.id, from_client: false, author_name: profile?.full_name || business?.name || "", body, read_at: null });
          void notify("message", m.id);
        }} />
      </Section>
      <Section title="Files">
        <FileShare files={files} emptyText="Files you or the client share appear here." getUrl={(f) => (mode === "demo" ? store.adapter.fileUrl(f.storage_path) : livePortalApi.fileUrl(f))}
          onUpload={async (f) => {
            const path = await store.adapter.uploadFile(business!.id, f, `client-files/${client.id}`);
            const row = await store.insert("client_files", { client_id: client.id, name: f.name.slice(0, 255), storage_path: path, mime_type: f.type || null, size_bytes: f.size, from_client: false, uploaded_by: profile?.full_name ?? null });
            void notify("file", row.id);
          }}
          onRemove={async (f) => { try { await store.remove("client_files", f.id); toast.success("File removed"); } catch (e) { toast.error(errorText(e)); } }} />
      </Section>
    </div>
  );
}
