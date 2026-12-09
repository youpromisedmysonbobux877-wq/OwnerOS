"use client";
import * as React from "react";
import Link from "next/link";
import { Phone, Mail, Copy, Pin, PinOff, Plus, Search, StickyNote, CalendarPlus, UserRound, Pencil, Trash2, GripVertical } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, EmptyState, Field, DemoTag, LoadingBlock } from "@/components/app/primitives";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar } from "@/components/ui/avatar";
import { Tooltip } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { SimpleSelect, useSubmit } from "@/components/forms/form-utils";
import { useQuickActions } from "@/components/forms/quick-actions";
import { useStore, useTable } from "@/lib/data/store";
import { imageToDataUrl } from "@/lib/image";
import type { Contact } from "@/lib/types";
import { cn } from "@/lib/utils";

const CATEGORIES: Contact["category"][] = ["Client", "Partner", "Supplier", "Investor", "Employee", "Advisor", "Other"];
const CAT_TONE: Record<string, string> = {
  Client: "bg-[#e8eefb] text-[#1b4f9c] dark:bg-[#17233a] dark:text-[#8fb6f0]",
  Partner: "bg-[#e2f6f0] text-[#0b6b55] dark:bg-[#0f2620] dark:text-[#6fd4b8]",
  Supplier: "bg-[#fdeee4] text-[#9a3f10] dark:bg-[#2d1c12] dark:text-[#f0a57a]",
  Investor: "bg-[#f1ecfd] text-[#4b34b0] dark:bg-[#211a36] dark:text-[#b4a6f3]",
  Employee: "bg-secondary text-muted-foreground",
  Advisor: "bg-[#fcebf2] text-[#9b2d5b] dark:bg-[#2c1520] dark:text-[#ee9cc0]",
  Other: "bg-secondary text-muted-foreground",
};

function ContactForm({ open, onOpenChange, contact }: { open: boolean; onOpenChange: (o: boolean) => void; contact?: Contact | null }) {
  const store = useStore();
  const clients = useTable("clients").data;
  const contacts = useTable("contacts").data;
  const [v, setV] = React.useState<Partial<Contact>>({});
  const [err, setErr] = React.useState("");
  React.useEffect(() => { if (open) { setV(contact ?? { category: "Client", pinned: true }); setErr(""); } }, [open, contact]);
  const set = (k: keyof Contact, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const { pending, run } = useSubmit(async () => {
    const p = { name: v.name!.trim(), company: v.company || null, phone: v.phone || null, email: v.email || null, category: v.category ?? "Other", notes: v.notes || null, pinned: !!v.pinned, client_id: v.client_id ?? null, avatar_url: v.avatar_url ?? null };
    if (contact) await store.update("contacts", contact.id, p);
    else await store.insert("contacts", { ...p, position: contacts.length });
  }, contact ? "Contact updated" : "Contact added");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{contact ? "Edit contact" : "Add to Quick Dial"}</DialogTitle><DialogDescription>Your most important people, one tap away.</DialogDescription></DialogHeader>
        <form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); if (!v.name?.trim()) return setErr("Name is required."); if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) return setErr("Check the email address."); if (await run(undefined)) onOpenChange(false); }}>
          <div className="flex items-center gap-3">
            <label className="cursor-pointer"><Avatar name={v.name || "?"} src={v.avatar_url} size={48} /><input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { set("avatar_url", await imageToDataUrl(f, 128)); } catch (x) { setErr((x as Error).message); } }} /></label>
            <span className="text-xs text-muted-foreground">Click the circle to add a photo</span>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Name"><Input value={v.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
            <Field label="Company"><Input value={v.company ?? ""} onChange={(e) => set("company", e.target.value)} /></Field>
            <Field label="Phone"><Input value={v.phone ?? ""} onChange={(e) => set("phone", e.target.value)} /></Field>
            <Field label="Email"><Input type="email" value={v.email ?? ""} onChange={(e) => set("email", e.target.value)} /></Field>
            <Field label="Relationship"><SimpleSelect value={v.category} onChange={(c) => set("category", c)} options={CATEGORIES.map((c) => ({ value: c, label: c }))} /></Field>
            <Field label="Linked client profile"><SimpleSelect value={v.client_id} allowNone="None" onChange={(c) => set("client_id", c)} options={clients.map((c) => ({ value: c.id, label: c.company ?? c.name }))} /></Field>
          </div>
          <Field label="Notes"><Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} className="min-h-16" /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!v.pinned} onChange={(e) => set("pinned", e.target.checked)} /> Pin to the top</label>
          {err && <p className="text-sm text-destructive">{err}</p>}
          <DialogFooter>
            {contact && <ConfirmDialog trigger={<Button type="button" variant="ghost" className="mr-auto text-destructive"><Trash2 className="size-3.5" /> Remove</Button>} title={`Remove ${contact.name}?`} destructive confirmLabel="Remove" onConfirm={async () => { await store.remove("contacts", contact.id); onOpenChange(false); }} />}
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NoteDialog({ contact, onClose }: { contact: Contact | null; onClose: () => void }) {
  const store = useStore();
  const [note, setNote] = React.useState("");
  React.useEffect(() => setNote(""), [contact]);
  return (
    <Dialog open={!!contact} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Add a note · {contact?.name}</DialogTitle><DialogDescription>{contact?.client_id ? "Also logged on their client profile." : "Saved on this contact."}</DialogDescription></DialogHeader>
        <Textarea value={note} onChange={(e) => setNote(e.target.value)} autoFocus className="min-h-24" />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button disabled={!note.trim()} onClick={async () => {
            if (!contact) return;
            const stamp = new Date().toLocaleDateString();
            await store.update("contacts", contact.id, { notes: [`${stamp}: ${note.trim()}`, contact.notes].filter(Boolean).join("\n") });
            if (contact.client_id) {
              const now = new Date().toISOString();
              await store.insert("client_interactions", { client_id: contact.client_id, kind: "note", summary: note.trim(), occurred_at: now });
              await store.update("clients", contact.client_id, { last_interaction_at: now });
            }
            toast.success("Note saved");
            onClose();
          }}>Save note</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function QuickDialPage() {
  const store = useStore();
  const { open } = useQuickActions();
  const { data: contacts, loading } = useTable("contacts");
  const [q, setQ] = React.useState("");
  const [cat, setCat] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState<Contact | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [noteFor, setNoteFor] = React.useState<Contact | null>(null);
  const [drag, setDrag] = React.useState<string | null>(null);
  const sorted = [...contacts].sort((a, b) => a.position - b.position);
  const filtered = sorted.filter((c) => (!cat || c.category === cat) && (!q || [c.name, c.company, c.phone, c.email].some((x) => x?.toLowerCase().includes(q.toLowerCase()))));
  const pinned = filtered.filter((c) => c.pinned);
  const others = filtered.filter((c) => !c.pinned);

  const reorder = async (targetId: string) => {
    if (!drag || drag === targetId) return;
    const list = sorted.filter((c) => c.pinned);
    const from = list.findIndex((c) => c.id === drag);
    const to = list.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0) return;
    const [m] = list.splice(from, 1);
    list.splice(to, 0, m);
    await Promise.all(list.map((c, i) => (c.position !== i ? store.update("contacts", c.id, { position: i }) : null)));
    setDrag(null);
  };

  const copy = async (c: Contact) => {
    if (!c.phone) return;
    try { await navigator.clipboard.writeText(c.phone); toast.success(`Copied ${c.phone}`); } catch { toast.error("Couldn't copy — your browser blocked clipboard access."); }
  };

  const Card = ({ c, draggable }: { c: Contact; draggable?: boolean }) => (
    <div
      draggable={draggable}
      onDragStart={() => setDrag(c.id)}
      onDragOver={(e) => draggable && e.preventDefault()}
      onDrop={() => draggable && reorder(c.id)}
      className={cn("group relative flex flex-col surface rounded-2xl border p-4 transition hover:-translate-y-0.5 surface-interactive", drag === c.id && "opacity-50")}
    >
      {draggable && <GripVertical className="absolute top-3 left-2 size-3.5 cursor-grab text-muted-foreground/0 transition group-hover:text-muted-foreground/60" />}
      <div className="flex items-start justify-between">
        <Avatar name={c.name} src={c.avatar_url} size={44} />
        <div className="flex gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
          <Tooltip content={c.pinned ? "Unpin" : "Pin"}><Button size="icon-sm" variant="ghost" onClick={() => store.update("contacts", c.id, { pinned: !c.pinned })}>{c.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}</Button></Tooltip>
          <Tooltip content="Edit"><Button size="icon-sm" variant="ghost" onClick={() => setEditing(c)}><Pencil className="size-3.5" /></Button></Tooltip>
        </div>
      </div>
      <div className="mt-3 min-w-0">
        <div className="truncate text-[15px] font-semibold tracking-tight">{c.name}</div>
        <div className="truncate text-xs text-muted-foreground">{c.company ?? "—"}</div>
        <span className={cn("mt-2 inline-block rounded-md px-1.5 py-0.5 text-[10.5px] font-medium", CAT_TONE[c.category])}>{c.category}</span>
      </div>
      <div className="mt-3 space-y-0.5 text-[12.5px] text-muted-foreground">
        <div className="truncate tabular">{c.phone ?? "No phone"}</div>
        <div className="truncate">{c.email ?? "No email"}</div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-1.5">
        <Button size="sm" asChild disabled={!c.phone}><a href={c.phone ? `tel:${c.phone}` : undefined}><Phone className="size-3.5" /> Call</a></Button>
        <Button size="sm" variant="outline" asChild disabled={!c.email}><a href={c.email ? `mailto:${c.email}` : undefined}><Mail className="size-3.5" /> Email</a></Button>
      </div>
      <div className="mt-1.5 flex justify-between">
        <Tooltip content="Copy phone number"><Button size="icon-sm" variant="ghost" onClick={() => copy(c)} disabled={!c.phone}><Copy className="size-3.5" /></Button></Tooltip>
        <Tooltip content="Add a note"><Button size="icon-sm" variant="ghost" onClick={() => setNoteFor(c)}><StickyNote className="size-3.5" /></Button></Tooltip>
        <Tooltip content="Schedule follow-up"><Button size="icon-sm" variant="ghost" onClick={() => open("meeting", { event: { title: `Follow-up with ${c.name}`, client_id: c.client_id } })}><CalendarPlus className="size-3.5" /></Button></Tooltip>
        <Tooltip content="View full profile">
          {c.client_id ? <Button size="icon-sm" variant="ghost" asChild><Link href={`/clients?client=${c.client_id}`}><UserRound className="size-3.5" /></Link></Button> : <Button size="icon-sm" variant="ghost" onClick={() => setEditing(c)}><UserRound className="size-3.5" /></Button>}
        </Tooltip>
      </div>
    </div>
  );

  return (
    <div>
      <PageHeader title="Quick Dial" description="Your personal business contact hub. Pin, reorder, and reach the people who matter in one tap." actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" /> Add contact</Button>} />
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="relative w-64"><Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search contacts" className="h-8 pl-8" /></div>
        <div className="flex flex-wrap gap-1">
          {[null, ...CATEGORIES].map((c) => (
            <button key={c ?? "all"} onClick={() => setCat(c)} className={cn("rounded-full border px-2.5 py-1 text-xs font-medium transition", cat === c ? "border-foreground bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}>{c ?? "All"}</button>
          ))}
        </div>
        <DemoTag />
      </div>
      {loading ? <LoadingBlock rows={4} /> : contacts.length === 0 ? (
        <EmptyState icon={Phone} title="No contacts yet" description="Add your top clients, partners, suppliers, investors, and advisors." action={<Button size="sm" onClick={() => setCreating(true)}>Add contact</Button>} />
      ) : (
        <>
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Pin className="size-3" /> Pinned · drag to reorder</div>
          <div className="mb-8 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pinned.map((c) => <Card key={c.id} c={c} draggable />)}
            {!pinned.length && <p className="text-sm text-muted-foreground">Nothing pinned{cat || q ? " in this filter" : ""}.</p>}
          </div>
          {others.length > 0 && (
            <>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">All contacts</div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{others.map((c) => <Card key={c.id} c={c} />)}</div>
            </>
          )}
        </>
      )}
      <ContactForm open={creating || !!editing} onOpenChange={(o) => { if (!o) { setCreating(false); setEditing(null); } }} contact={editing} />
      <NoteDialog contact={noteFor} onClose={() => setNoteFor(null)} />
    </div>
  );
}
