"use client";
import * as React from "react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { MessagesSquare } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { SimpleSelect } from "@/components/forms/form-utils";
import { DemoTag, EmptyState, ErrorState, LoadingBlock } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { quoteExpired } from "@/lib/client-portal";
import { usePoll } from "./shared";

/** Every client with portal activity, the ones waiting on you first. */
export function PortalOverview({ onOpen }: { onOpen: (clientId: string) => void }) {
  const store = useStore();
  const { role } = useSession();
  const clients = useTable("clients").data;
  const { data: people, loading, error, reload } = useTable("client_portal_users");
  const messages = useTable("client_messages").data;
  const quotes = useTable("quotes").data;
  const files = useTable("client_files").data;
  usePoll(() => void store.refresh("client_messages", "quotes", "client_files", "client_portal_users"));

  const rows = clients.map((c) => {
    const mine = people.filter((p) => p.client_id === c.id);
    const seen = mine.map((p) => p.last_seen_at).filter(Boolean).sort().at(-1) ?? null;
    return {
      c, seen,
      active: mine.filter((p) => p.status === "active").length,
      invited: mine.filter((p) => p.status === "invited").length,
      unread: messages.filter((m) => m.client_id === c.id && m.from_client && !m.read_at).length,
      waiting: quotes.filter((q) => q.client_id === c.id && q.status === "sent" && !quoteExpired(q)).length,
      toInvoice: quotes.filter((q) => q.client_id === c.id && q.status === "approved" && !q.invoice_id).length,
      any: mine.length > 0 || [...messages, ...quotes, ...files].some((x) => x.client_id === c.id),
    };
  });
  const shown = rows.filter((r) => r.any).sort((a, b) => b.unread - a.unread || b.toInvoice - a.toInvoice || (b.seen ?? "").localeCompare(a.seen ?? ""));
  const others = rows.filter((r) => !r.any).map(({ c }) => ({ value: c.id, label: c.company ? `${c.company} (${c.name})` : c.name }));

  if (error) return <ErrorState message={`The client portal isn't available yet: ${error}`} onRetry={reload} />;
  if (loading) return <LoadingBlock rows={4} />;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-60 flex-1 text-[13px] text-muted-foreground">A private page for each client to view invoices, approve quotes, share files and message you.</p>
        <DemoTag />
        <SimpleSelect className="h-8 w-60" value={null} placeholder={role === "owner" ? "Set up a client" : "Open a client"} onChange={(id) => id && onOpen(id)} options={others} />
      </div>
      {shown.length === 0 ? <EmptyState icon={MessagesSquare} title="No client portals yet" description="Choose a client above, then invite them by email." /> : (
        <Card className="divide-y">
          {shown.map((r) => (
            <button key={r.c.id} onClick={() => onOpen(r.c.id)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3 text-left transition first:rounded-t-xl last:rounded-b-xl hover:bg-muted/50">
              <Avatar name={r.c.name} size={30} />
              <span className="min-w-40 flex-1">
                <span className="block text-[13.5px] font-medium">{r.c.company ?? r.c.name}</span>
                <span className="block text-xs text-muted-foreground">{r.active ? `${r.active} with access` : r.invited ? "Invited, not accepted yet" : "No access yet"}{r.seen ? ` · last seen ${formatDistanceToNow(parseISO(r.seen), { addSuffix: true })}` : ""}</span>
              </span>
              {r.unread > 0 && <Badge variant="brand">{r.unread} new {r.unread === 1 ? "message" : "messages"}</Badge>}
              {r.toInvoice > 0 && <Badge variant="success">{r.toInvoice} approved, not invoiced</Badge>}
              {r.waiting > 0 && <Badge variant="outline">{r.waiting} waiting for approval</Badge>}
            </button>
          ))}
        </Card>
      )}
    </div>
  );
}
