"use client";
import * as React from "react";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Field, EmptyState, LoadingBlock } from "./primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useStore, useTable } from "@/lib/data/store";
import type { TableName, Tables } from "@/lib/types";

export interface CrudField {
  key: string;
  label: string;
  type?: "text" | "number" | "textarea" | "select" | "switch" | "email";
  options?: { value: string; label: string }[];
  required?: boolean;
  render?: (v: unknown) => React.ReactNode;
}

/** Generic, validated list editor for small reference tables (locations, products, vendors…). */
export function SimpleCrud<T extends TableName>({ table, fields, noun, readOnly, columns }: { table: T; fields: CrudField[]; noun: string; readOnly?: boolean; columns?: string[] }) {
  const store = useStore();
  const { data, loading } = useTable(table);
  const [editing, setEditing] = React.useState<Record<string, unknown> | null>(null);
  const [err, setErr] = React.useState("");
  const cols = fields.filter((f) => !columns || columns.includes(f.key));
  const save = async () => {
    const missing = fields.find((f) => f.required && !String(editing?.[f.key] ?? "").trim());
    if (missing) return setErr(`${missing.label} is required.`);
    const payload: Record<string, unknown> = {};
    for (const f of fields) {
      const v = editing?.[f.key];
      payload[f.key] = f.type === "number" ? (v === "" || v == null ? null : Number(v)) : f.type === "switch" ? !!v : v === "" ? null : v ?? null;
    }
    try {
      if (editing?.id) await store.update(table, editing.id as string, payload as Partial<Tables[T]>);
      else await store.insert(table, payload as never);
      toast.success(`${noun} saved`);
      setEditing(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div>
      {!readOnly && <div className="mb-3 flex justify-end"><Button size="sm" variant="outline" onClick={() => { setErr(""); setEditing({}); }}><Plus className="size-3.5" /> Add {noun.toLowerCase()}</Button></div>}
      {loading ? <LoadingBlock /> : data.length === 0 ? <EmptyState title={`No ${noun.toLowerCase()}s yet`} className="py-8" /> : (
        <div className="divide-y surface rounded-xl border">
          {(data as unknown as Record<string, unknown>[]).map((row) => (
            <div key={row.id as string} className="flex items-center gap-4 px-4 py-3 text-[13px]">
              <div className="grid grid-cols-1 min-w-0 flex-1 gap-x-6 gap-y-0.5 sm:grid-cols-3">
                {cols.map((f, i) => (
                  <div key={f.key} className={i === 0 ? "font-medium" : "truncate text-muted-foreground"}>
                    {f.render ? f.render(row[f.key]) : f.type === "switch" ? (row[f.key] ? f.label : "") : String(row[f.key] ?? (i === 0 ? "" : "—"))}
                  </div>
                ))}
              </div>
              {!readOnly && (
                <div className="flex shrink-0 gap-0.5">
                  <Button size="icon-sm" variant="ghost" onClick={() => { setErr(""); setEditing(row); }} aria-label="Edit"><Pencil className="size-3.5" /></Button>
                  <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label="Delete"><Trash2 className="size-3.5" /></Button>} title={`Delete this ${noun.toLowerCase()}?`} destructive confirmLabel="Delete" onConfirm={async () => { await store.remove(table, row.id as string); toast.success("Deleted"); }} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing?.id ? `Edit ${noun.toLowerCase()}` : `Add ${noun.toLowerCase()}`}</DialogTitle></DialogHeader>
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            {fields.map((f) => (
              <Field key={f.key} label={f.label}>
                {f.type === "textarea" ? <Textarea value={String(editing?.[f.key] ?? "")} onChange={(e) => setEditing({ ...editing, [f.key]: e.target.value })} className="min-h-16" />
                  : f.type === "select" ? <SimpleSelect value={(editing?.[f.key] as string) ?? undefined} onChange={(v) => setEditing({ ...editing, [f.key]: v })} options={f.options ?? []} />
                  : f.type === "switch" ? <Switch checked={!!editing?.[f.key]} onCheckedChange={(c) => setEditing({ ...editing, [f.key]: c })} />
                  : <Input type={f.type === "number" ? "number" : f.type === "email" ? "email" : "text"} value={String(editing?.[f.key] ?? "")} onChange={(e) => setEditing({ ...editing, [f.key]: e.target.value })} />}
              </Field>
            ))}
            {err && <p className="text-sm text-destructive">{err}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button type="submit">Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
