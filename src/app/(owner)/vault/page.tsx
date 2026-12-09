"use client";
import * as React from "react";
import Link from "next/link";
import { differenceInCalendarDays, format, parseISO, subDays } from "date-fns";
import { FileText, FileSpreadsheet, FileImage, Folder, FolderOpen, Search, Upload, CalendarClock, Download, Pencil, Trash2, Lock, Sparkles, ListPlus, Tag, LayoutGrid, List as ListIcon } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, EmptyState, LoadingBlock, SourceBadge } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { DocumentForm } from "@/components/forms/document-form";
import { useQuickActions } from "@/components/forms/quick-actions";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { extractFacts, prettySize } from "@/lib/doc-intel";
import { cn } from "@/lib/utils";
import { DOC_CATEGORIES, type DocumentRecord } from "@/lib/types";

function DocIcon({ mime, className }: { mime: string | null; className?: string }) {
  const Icon = mime?.startsWith("image/") ? FileImage : mime && /sheet|excel|csv/.test(mime) ? FileSpreadsheet : FileText;
  return <Icon className={className} />;
}

function expiry(d: DocumentRecord) {
  if (!d.expires_at) return null;
  const days = differenceInCalendarDays(parseISO(d.expires_at), new Date());
  return { days, tone: days < 0 ? "danger" : days <= 30 ? "danger" : days <= 60 ? "warning" : "outline", label: days < 0 ? `Expired ${-days}d ago` : days === 0 ? "Expires today" : `Expires in ${days}d` } as const;
}

function DocSheet({ doc, onClose, onEdit }: { doc: DocumentRecord | null; onClose: () => void; onEdit: (d: DocumentRecord) => void }) {
  const store = useStore();
  const { mode } = useSession();
  const clients = useTable("clients").data;
  const qa = useQuickActions();
  const [url, setUrl] = React.useState<string | null>(null);
  const [notes, setNotes] = React.useState("");
  React.useEffect(() => {
    setUrl(null);
    setNotes(doc?.notes ?? "");
    if (doc?.storage_path) void store.adapter.fileUrl(doc.storage_path).then(setUrl);
  }, [doc, store]);
  if (!doc) return null;
  const facts = extractFacts(doc.extracted_text);
  const exp = expiry(doc);
  const client = clients.find((c) => c.id === doc.client_id);
  const isImage = doc.mime_type?.startsWith("image/");
  const isPdf = doc.mime_type === "application/pdf";
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="sm:max-w-2xl">
        <SheetHeader className="border-b px-6 py-5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground"><DocIcon mime={doc.mime_type} className="size-3.5" />{doc.category}{doc.folder && ` · ${doc.folder}`}</div>
          <SheetTitle className="mt-1 pr-8 text-lg leading-snug">{doc.name}</SheetTitle>
          <SheetDescription>{prettySize(doc.size_bytes)} · added {format(parseISO(doc.created_at), "MMM d, yyyy")}{doc.uploaded_by && ` by ${doc.uploaded_by}`}</SheetDescription>
          <div className="mt-3 flex flex-wrap gap-2">
            {url && <Button size="sm" variant="outline" asChild><a href={url} target="_blank" rel="noreferrer" download={doc.name}><Download className="size-3.5" /> Download</a></Button>}
            <Button size="sm" variant="outline" onClick={() => onEdit(doc)}><Pencil className="size-3.5" /> Edit details</Button>
            {doc.expires_at && <Button size="sm" variant="outline" onClick={() => qa.open("task", { task: { title: `Renew: ${doc.name.replace(/\.[a-z]+$/i, "")}`, due_date: format(subDays(parseISO(doc.expires_at!), 14), "yyyy-MM-dd"), description: `Expires ${format(parseISO(doc.expires_at!), "MMM d, yyyy")}.` } })}><ListPlus className="size-3.5" /> Renewal task</Button>}
            <ConfirmDialog trigger={<Button size="sm" variant="ghost"><Trash2 className="size-3.5" /> Delete</Button>} title="Delete this document?" description="The file and its details are permanently removed." destructive confirmLabel="Delete" onConfirm={async () => { await store.remove("documents", doc.id); toast.success("Document deleted"); onClose(); }} />
          </div>
        </SheetHeader>
        <div className="grid gap-6 px-6 py-5 text-[13px]">
          <div className="overflow-hidden rounded-xl border bg-muted/40">
            {url && isImage ? <img src={url} alt={doc.name} className="max-h-96 w-full object-contain" /> : url && isPdf ? <iframe src={url} title={doc.name} className="h-96 w-full" /> : (
              <div className="grid place-items-center gap-1 px-6 py-10 text-center text-muted-foreground"><DocIcon mime={doc.mime_type} className="size-8" /><span>{doc.storage_path ? "Preview isn't available for this file type. Download to open it." : mode === "demo" ? "This sample document has no file attached." : "No file attached."}</span></div>
            )}
          </div>
          <div className="grid grid-cols-[130px_1fr] gap-y-2">
            <span className="text-muted-foreground">Expiration</span><span>{exp ? <Badge variant={exp.tone}>{exp.label}</Badge> : "—"}{doc.expires_at && <span className="ml-2 text-muted-foreground">{format(parseISO(doc.expires_at), "MMM d, yyyy")}</span>}</span>
            <span className="text-muted-foreground">Access</span><span className="flex items-center gap-1.5 capitalize"><Lock className="size-3 text-muted-foreground" />{doc.access.join(", ")}</span>
            <span className="text-muted-foreground">Client</span><span>{client ? <Link className="hover:underline" href={`/clients?client=${client.id}`}>{client.company ?? client.name}</Link> : "—"}</span>
            <span className="text-muted-foreground">Tags</span><span className="flex flex-wrap gap-1">{doc.tags.length ? doc.tags.map((t) => <Badge key={t} variant="outline">{t}</Badge>) : "—"}</span>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2 font-medium"><Sparkles className="size-3.5 text-brand" />Document intelligence</div>
            {doc.summary && <div className="mb-3 rounded-lg bg-brand-soft/50 px-3 py-2"><div className="mb-0.5 text-xs font-medium text-brand">AI summary · verify against the original</div>{doc.summary}</div>}
            {facts.length ? (
              <dl className="grid gap-2 rounded-xl border p-3">
                {facts.map((f) => <div key={f.label} className="grid grid-cols-1 gap-0.5 sm:grid-cols-[150px_1fr]"><dt className="text-muted-foreground">{f.label}</dt><dd>{f.value}</dd></div>)}
                <p className="mt-1 text-xs text-muted-foreground">Quoted directly from the document text. Always confirm details in the original before relying on them.</p>
              </dl>
            ) : <p className="text-muted-foreground">{doc.extracted_text ? "No key terms detected." : "Text isn't available for this file yet. Text files are read on upload; PDF and Word text extraction runs when the AI assistant is connected."}</p>}
            {doc.extracted_text && <Button size="xs" variant="ghost" className="mt-2" asChild><Link href={`/ai?prompt=${encodeURIComponent(`Summarize the document "${doc.name}" and list key dates, amounts, and obligations.`)}`}><Sparkles className="size-3" /> Ask AI about this document</Link></Button>}
          </div>
          <div>
            <div className="mb-1.5 font-medium">Notes</div>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Add context for your team" />
            {notes !== (doc.notes ?? "") && <Button size="sm" className="mt-2" onClick={async () => { await store.update("documents", doc.id, { notes: notes || null }); toast.success("Notes saved"); }}>Save notes</Button>}
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export default function VaultPage() {
  const { data: docs, loading } = useTable("documents");
  const [q, setQ] = React.useState("");
  const [folder, setFolder] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState<string | null>(null);
  const [view, setView] = React.useState<"grid" | "list">("grid");
  const [smart, setSmart] = React.useState<"expiring" | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<{ open: boolean; doc?: DocumentRecord | null }>({ open: false });
  const folders = Array.from(new Set(docs.map((d) => d.folder ?? "Unfiled"))).sort();
  const expiring = docs.filter((d) => { const e = expiry(d); return e && e.days <= 60; });
  const ql = q.toLowerCase();
  const rows = docs
    .filter((d) => !folder || (d.folder ?? "Unfiled") === folder)
    .filter((d) => !category || d.category === category)
    .filter((d) => smart !== "expiring" || expiring.includes(d))
    .filter((d) => !q || [d.name, d.notes, d.category, d.folder, d.extracted_text, ...d.tags].some((x) => x?.toLowerCase().includes(ql)))
    .sort((a, b) => (smart === "expiring" ? (a.expires_at ?? "").localeCompare(b.expires_at ?? "") : b.created_at.localeCompare(a.created_at)));
  const navBtn = (active: boolean) => cn("flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] text-muted-foreground transition hover:bg-accent", active && "bg-accent font-medium text-foreground");
  return (
    <>
      <PageHeader title="Business Vault" description="Contracts, licenses, policies, and every important file, organized, searchable, and access-controlled." actions={<Button size="sm" onClick={() => setForm({ open: true, doc: null })}><Upload className="size-3.5" /> Upload</Button>} />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[220px_1fr]">
        <nav className="grid content-start gap-4">
          <div className="grid gap-0.5">
            <button className={navBtn(!folder && !category && !smart)} onClick={() => { setFolder(null); setCategory(null); setSmart(null); }}><FolderOpen className="size-3.5" />All documents <span className="ml-auto tabular text-xs">{docs.length}</span></button>
            <button className={navBtn(smart === "expiring")} onClick={() => { setSmart("expiring"); setFolder(null); setCategory(null); }}><CalendarClock className="size-3.5" />Expiring soon {expiring.length > 0 && <Badge variant="danger" className="ml-auto">{expiring.length}</Badge>}</button>
          </div>
          <div>
            <div className="mb-1 px-2.5 text-xs font-medium text-muted-foreground">Folders</div>
            <div className="grid gap-0.5">{folders.map((f) => <button key={f} className={navBtn(folder === f)} onClick={() => { setFolder(folder === f ? null : f); setSmart(null); }}><Folder className="size-3.5" /><span className="truncate">{f}</span><span className="ml-auto tabular text-xs">{docs.filter((d) => (d.folder ?? "Unfiled") === f).length}</span></button>)}</div>
          </div>
          <div>
            <div className="mb-1 px-2.5 text-xs font-medium text-muted-foreground">Categories</div>
            <div className="grid gap-0.5">{DOC_CATEGORIES.filter((c) => docs.some((d) => d.category === c)).map((c) => <button key={c} className={navBtn(category === c)} onClick={() => { setCategory(category === c ? null : c); setSmart(null); }}><Tag className="size-3.5" /><span className="truncate">{c}</span></button>)}</div>
          </div>
        </nav>
        <div className="grid min-w-0 content-start gap-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1"><Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, tags, notes, and document text" className="h-9 pl-8" /></div>
            <div className="flex surface rounded-lg border p-0.5">
              <button aria-label="Grid view" onClick={() => setView("grid")} className={cn("rounded-md p-1.5 text-muted-foreground", view === "grid" && "bg-secondary text-foreground")}><LayoutGrid className="size-4" /></button>
              <button aria-label="List view" onClick={() => setView("list")} className={cn("rounded-md p-1.5 text-muted-foreground", view === "list" && "bg-secondary text-foreground")}><ListIcon className="size-4" /></button>
            </div>
          </div>
          {loading ? <LoadingBlock /> : rows.length === 0 ? <EmptyState title={docs.length ? "No documents match" : "Your vault is empty"} description={docs.length ? "Try another search or folder." : "Upload contracts, licenses, insurance policies, and other key files."} action={<Button size="sm" onClick={() => setForm({ open: true })}>Upload</Button>} /> : view === "grid" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {rows.map((d) => {
                const e = expiry(d);
                return (
                  <button key={d.id} onClick={() => setOpen(d.id)} className="flex flex-col gap-3 surface rounded-xl border p-4 text-left surface-interactive">
                    <div className="flex items-start gap-3">
                      <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-secondary"><DocIcon mime={d.mime_type} className="size-4 text-muted-foreground" /></div>
                      <div className="min-w-0"><div className="line-clamp-2 text-[13px] font-medium leading-snug">{d.name}</div><div className="mt-0.5 text-xs text-muted-foreground">{d.category}</div></div>
                    </div>
                    <div className="mt-auto flex flex-wrap items-center gap-1.5">
                      {e && <Badge variant={e.tone}>{e.label}</Badge>}
                      {!d.access.includes("manager") && <Badge variant="outline"><Lock className="size-2.5" />Owner only</Badge>}
                      {d.extracted_text && <Badge variant="brand"><Sparkles className="size-2.5" />Key terms</Badge>}
                      <span className="ml-auto text-[11px] text-muted-foreground">{prettySize(d.size_bytes)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="divide-y surface rounded-xl border">
              {rows.map((d) => {
                const e = expiry(d);
                return (
                  <button key={d.id} onClick={() => setOpen(d.id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-[13px] hover:bg-accent/40">
                    <DocIcon mime={d.mime_type} className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-medium">{d.name}</span>
                    <span className="hidden w-40 truncate text-xs text-muted-foreground md:block">{d.category}</span>
                    <span className="hidden w-28 text-xs text-muted-foreground sm:block">{d.folder ?? "—"}</span>
                    <span className="w-28 text-right">{e && <Badge variant={e.tone}>{e.label}</Badge>}</span>
                  </button>
                );
              })}
            </div>
          )}
          <div className="text-xs text-muted-foreground"><SourceBadge source="manual" className="mr-1.5" />Files are stored privately. Each document is visible only to the roles you choose.</div>
        </div>
      </div>
      <DocSheet doc={docs.find((d) => d.id === open) ?? null} onClose={() => setOpen(null)} onEdit={(d) => { setOpen(null); setForm({ open: true, doc: d }); }} />
      <DocumentForm open={form.open} onOpenChange={(o) => setForm({ open: o })} doc={form.doc} />
    </>
  );
}
