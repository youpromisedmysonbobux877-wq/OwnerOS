"use client";
import * as React from "react";
import { UploadCloud } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/app/primitives";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { DOC_CATEGORIES, type DocumentRecord, type Role } from "@/lib/types";
import { SimpleSelect, useSubmit } from "./form-utils";

const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.md,.png,.jpg,.jpeg,.webp,.gif";
const MAX_MB = 25;

/** Keyword-based category suggestion. Shown as a suggestion the user can change. */
export function suggestCategory(name: string): string {
  const n = name.toLowerCase();
  const rules: [RegExp, string][] = [
    [/contract|agreement|msa|sow|lease/, "Contracts"],
    [/vendor|supplier/, "Vendor agreements"],
    [/invoice|inv[-_ ]?\d/, "Invoices"],
    [/receipt/, "Receipts"],
    [/tax|w-?9|1099|return/, "Tax documents"],
    [/license|permit/, "Licenses and permits"],
    [/business plan|plan/, "Business plans"],
    [/proposal|quote|estimate/, "Proposals"],
    [/handbook|offer letter|employee|i-?9|payroll/, "Employee documents"],
    [/insurance|policy|coverage/, "Insurance documents"],
    [/brand|marketing|deck|brochure/, "Marketing materials"],
  ];
  return rules.find(([r]) => r.test(n))?.[1] ?? "Other";
}

export function DocumentForm({ open, onOpenChange, doc, defaults }: { open: boolean; onOpenChange: (o: boolean) => void; doc?: DocumentRecord | null; defaults?: { client_id?: string | null; project_id?: string | null } }) {
  const store = useStore();
  const { business, profile, mode } = useSession();
  const clients = useTable("clients").data;
  const projects = useTable("projects").data;
  const [files, setFiles] = React.useState<File[]>([]);
  const [v, setV] = React.useState<Partial<DocumentRecord>>({});
  const [tags, setTags] = React.useState("");
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    if (!open) return;
    setFiles([]);
    setError("");
    setV(doc ?? { category: "Other", access: ["owner", "manager"], client_id: defaults?.client_id ?? null, project_id: defaults?.project_id ?? null });
    setTags((doc?.tags ?? []).join(", "));
  }, [open, doc, defaults]);
  const set = (k: keyof DocumentRecord, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const access = (v.access ?? []) as Role[];

  const onFiles = (list: FileList | null) => {
    const arr = Array.from(list ?? []);
    const big = arr.find((f) => f.size > MAX_MB * 1024 * 1024);
    if (big) return setError(`${big.name} is larger than ${MAX_MB} MB.`);
    setError("");
    setFiles(arr);
    if (arr[0] && (!v.category || v.category === "Other")) set("category", suggestCategory(arr[0].name));
  };

  const { pending, run } = useSubmit(async () => {
    const meta = {
      folder: v.folder || null,
      category: v.category ?? "Other",
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      notes: v.notes || null,
      expires_at: v.expires_at || null,
      client_id: v.client_id ?? null,
      project_id: v.project_id ?? null,
      access: access.includes("owner") ? access : (["owner", ...access] as Role[]),
    };
    if (doc) {
      await store.update("documents", doc.id, meta);
      return;
    }
    for (const f of files) {
      const path = await store.adapter.uploadFile(business!.id, f, "vault");
      const text = /\.(txt|md|csv)$/i.test(f.name) ? (await f.text()).slice(0, 200000) : null;
      await store.insert("documents", {
        ...meta,
        name: f.name,
        storage_path: path,
        mime_type: f.type || null,
        size_bytes: f.size,
        extracted_text: text,
        summary: null,
        uploaded_by: profile?.full_name ?? null,
      });
    }
  }, doc ? "Document updated" : files.length > 1 ? `${files.length} documents uploaded` : "Document uploaded");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc && !files.length) return setError("Choose a file to upload.");
    if (await run(undefined)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{doc ? "Document details" : "Upload to Business Vault"}</DialogTitle>
          <DialogDescription>
            {mode === "demo" ? "Demo mode keeps uploaded files only in this browser tab." : "Files are stored privately and only visible to the roles you allow."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          {!doc && (
            <label
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                onFiles(e.dataTransfer.files);
              }}
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-8 text-center transition hover:bg-muted/50"
            >
              <UploadCloud className="size-6 text-muted-foreground" />
              <span className="text-sm font-medium">{files.length ? files.map((f) => f.name).join(", ") : "Drop files or click to browse"}</span>
              <span className="text-xs text-muted-foreground">PDF, Word, Excel, images · up to {MAX_MB} MB each</span>
              <input type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => onFiles(e.target.files)} />
            </label>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Category" hint={!doc && files.length ? "Suggested from the file name — change if needed" : undefined}>
              <SimpleSelect value={v.category} onChange={(c) => set("category", c)} options={DOC_CATEGORIES.map((c) => ({ value: c, label: c }))} />
            </Field>
            <Field label="Folder"><Input value={v.folder ?? ""} onChange={(e) => set("folder", e.target.value)} placeholder="e.g. Clients, HR" /></Field>
            <Field label="Expiration / renewal date" hint="You'll get a reminder before it expires"><Input type="date" value={v.expires_at ?? ""} onChange={(e) => set("expires_at", e.target.value)} /></Field>
            <Field label="Tags"><Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="lease, 2026" /></Field>
            <Field label="Related client"><SimpleSelect value={v.client_id} allowNone="None" onChange={(c) => set("client_id", c)} options={clients.map((c) => ({ value: c.id, label: c.company ?? c.name }))} /></Field>
            <Field label="Related project"><SimpleSelect value={v.project_id} allowNone="None" onChange={(c) => set("project_id", c)} options={projects.map((p) => ({ value: p.id, label: p.name }))} /></Field>
          </div>
          <Field label="Who can access">
            <div className="flex gap-4 text-sm">
              {(["owner", "manager", "employee"] as Role[]).map((r) => (
                <label key={r} className="flex items-center gap-2 capitalize">
                  <Checkbox checked={access.includes(r) || r === "owner"} disabled={r === "owner"} onCheckedChange={(c) => set("access", c ? [...access, r] : access.filter((x) => x !== r))} />
                  {r}s
                </label>
              ))}
            </div>
          </Field>
          <Field label="Notes"><Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} className="min-h-14" /></Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{doc ? "Save" : "Upload"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
