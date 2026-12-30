"use client";
import * as React from "react";
import { format, formatDistanceToNow, parseISO } from "date-fns";
import { Download, FileText, MessageSquare, Send, Trash2, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { EmptyState, Spinner } from "@/components/app/primitives";
import { exactMoney, FILE_ACCEPT, fileProblem, MAX_FILE_MB, type PortalFile, type PortalMessage } from "@/lib/client-portal";
import type { InvoiceItem, Quote } from "@/lib/types";
import { cn } from "@/lib/utils";

export const shortDate = (s: string) => format(parseISO(s), "MMM d, yyyy");
export const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export function quoteBadge(status: Quote["status"], expired: boolean) {
  if (status === "sent") return expired ? <Badge variant="outline">Expired</Badge> : <Badge variant="brand">Waiting for approval</Badge>;
  if (status === "approved") return <Badge variant="success">Approved</Badge>;
  if (status === "declined") return <Badge variant="danger">Declined</Badge>;
  return <Badge variant="outline">{status === "draft" ? "Draft" : "Withdrawn"}</Badge>;
}

/** Line items with subtotal, tax and total, in exact amounts. */
export function LineItems({ items, taxRate, total, currency }: { items: InvoiceItem[]; taxRate: number; total: number; currency: string }) {
  const sub = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  return (
    <div className="divide-y rounded-xl border text-[13px]">
      {items.map((it, i) => (
        <div key={i} className="flex items-start justify-between gap-3 px-3 py-2">
          <span className="min-w-0 break-words">{it.description} {it.quantity !== 1 && <span className="text-muted-foreground">× {it.quantity}</span>}</span>
          <span className="tabular shrink-0">{exactMoney(it.quantity * it.unit_price, currency)}</span>
        </div>
      ))}
      {taxRate > 0 && <div className="flex justify-between px-3 py-2 text-muted-foreground"><span>Tax {taxRate}%</span><span className="tabular">{exactMoney(total - sub, currency)}</span></div>}
      <div className="flex justify-between px-3 py-2 font-semibold"><span>Total</span><span className="tabular">{exactMoney(total, currency)}</span></div>
    </div>
  );
}

export function MessageThread({ messages, side, onSend, otherName, className }: {
  messages: PortalMessage[]; side: "client" | "business"; onSend: (body: string) => Promise<void>; otherName: string; className?: string;
}) {
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [messages.length]);
  const send = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    try { await onSend(text); setBody(""); } catch (e) { toast.error(errorText(e)); } finally { setBusy(false); }
  };
  const lastMine = messages.findLast((m) => (side === "client") === m.from_client);
  return (
    <div className={cn("grid gap-3", className)}>
      {messages.length === 0 ? <EmptyState icon={MessageSquare} title="No messages yet" description={`Messages with ${otherName} appear here.`} className="py-8" /> : (
        <div ref={box} className="flex max-h-[420px] flex-col gap-3 overflow-y-auto rounded-xl border p-3 scrollbar-thin" role="log" aria-label="Messages" tabIndex={0}>
          {messages.map((m) => {
            const mine = (side === "client") === m.from_client;
            return (
              <div key={m.id} className={cn("flex max-w-[85%] flex-col", mine ? "items-end self-end" : "items-start self-start")}>
                <div className={cn("rounded-2xl px-3.5 py-2 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap [overflow-wrap:anywhere]", mine ? "rounded-br-md bg-primary text-primary-foreground" : "rounded-bl-md bg-secondary")}>{m.body}</div>
                <div className="mt-1 px-1 text-[11px] text-muted-foreground">
                  {mine && side === "client" ? "You" : m.author_name || otherName} · <span title={format(parseISO(m.created_at), "PPp")}>{formatDistanceToNow(parseISO(m.created_at), { addSuffix: true })}</span>
                  {m.id === lastMine?.id && m.read_at && " · Seen"}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <Textarea aria-label="Message" value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} placeholder={`Write to ${otherName}`} className="min-h-20"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />
        <div className="flex justify-end"><Button type="submit" size="sm" disabled={busy || !body.trim()}>{busy ? <Spinner /> : <Send className="size-3.5" />} Send</Button></div>
      </form>
    </div>
  );
}

const size = (n: number | null) => (n == null ? null : n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function FileShare({ files, onUpload, getUrl, onRemove, emptyText }: {
  files: PortalFile[]; onUpload: (f: File) => Promise<void>; getUrl: (f: PortalFile) => Promise<string | null>; onRemove?: (f: PortalFile) => Promise<void>; emptyText: string;
}) {
  const [busy, setBusy] = React.useState(false);
  const add = async (list: FileList | null) => {
    if (busy) return;
    setBusy(true);
    for (const f of Array.from(list ?? [])) {
      const problem = fileProblem(f);
      if (problem) { toast.error(problem); continue; }
      try { await onUpload(f); toast.success(`${f.name} shared`); } catch (e) { toast.error(`${f.name}: ${errorText(e)}`); }
    }
    setBusy(false);
  };
  const download = async (f: PortalFile) => {
    const url = await getUrl(f);
    if (!url) return void toast.error("This file isn't available. Sample files in the demo can't be downloaded.");
    const a = document.createElement("a");
    a.href = url;
    a.download = f.name;
    a.rel = "noreferrer";
    a.click();
  };
  return (
    <div className="grid gap-3">
      <label onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add(e.dataTransfer.files); }}
        className={cn("flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition focus-within:ring-[3px] focus-within:ring-ring/40 hover:bg-muted/50", busy && "pointer-events-none opacity-60")}>
        {busy ? <Spinner className="size-5" /> : <UploadCloud className="size-5 text-muted-foreground" />}
        <span className="text-[13px] font-medium">{busy ? "Uploading…" : "Drop files or click to browse"}</span>
        <span className="text-xs text-muted-foreground">Documents, images and zip files, up to {MAX_FILE_MB} MB each</span>
        <input type="file" multiple accept={FILE_ACCEPT} className="sr-only" disabled={busy} onChange={(e) => { void add(e.target.files).then(() => { e.target.value = ""; }); }} />
      </label>
      {files.length === 0 ? <p className="text-center text-[13px] text-muted-foreground">{emptyText}</p> : (
        <div className="divide-y rounded-xl border text-[13px]">
          {files.map((f) => (
            <div key={f.id} className="flex items-center gap-3 px-3 py-2.5">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{f.name}</div>
                <div className="truncate text-xs text-muted-foreground">{[f.uploaded_by, shortDate(f.created_at), size(f.size_bytes)].filter(Boolean).join(" · ")}</div>
              </div>
              <Button size="icon-sm" variant="ghost" aria-label={`Download ${f.name}`} onClick={() => void download(f)}><Download className="size-4" /></Button>
              {onRemove && <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label={`Remove ${f.name}`}><Trash2 className="size-4" /></Button>} title={`Remove ${f.name}?`} description="It disappears from the portal for you and the client." destructive confirmLabel="Remove file" onConfirm={() => onRemove(f)} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Refreshes while the tab is visible, so new messages show up without a reload. */
export function usePoll(fn: () => void, ms = 30_000) {
  const ref = React.useRef(fn);
  React.useEffect(() => { ref.current = fn; });
  React.useEffect(() => {
    const run = () => { if (document.visibilityState === "visible") ref.current(); };
    const t = setInterval(run, ms);
    document.addEventListener("visibilitychange", run);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", run); };
  }, [ms]);
}
