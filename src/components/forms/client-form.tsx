"use client";
import * as React from "react";
import { z } from "zod";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Field } from "@/components/app/primitives";
import { useStore } from "@/lib/data/store";
import type { Client } from "@/lib/types";
import { SimpleSelect, useSubmit } from "./form-utils";

const schema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.union([z.literal(""), z.string().email("Enter a valid email")]),
  website: z.union([z.literal(""), z.string().url("Include https://")]),
});

export const CLIENT_STATUSES: { value: Client["status"]; label: string }[] = [
  { value: "lead", label: "Lead" },
  { value: "prospect", label: "Prospect" },
  { value: "active", label: "Active client" },
  { value: "inactive", label: "Inactive" },
  { value: "former", label: "Former" },
];

export function ClientForm({ open, onOpenChange, client }: { open: boolean; onOpenChange: (o: boolean) => void; client?: Client | null }) {
  const store = useStore();
  const [v, setV] = React.useState<Partial<Client>>({});
  const [tags, setTags] = React.useState("");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (open) {
      setV(client ?? { status: "lead", important: false });
      setTags((client?.tags ?? []).join(", "));
      setErrors({});
    }
  }, [open, client]);
  const set = (k: keyof Client, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const { pending, run } = useSubmit(async () => {
    const payload = {
      name: v.name ?? "",
      company: v.company || null,
      email: v.email || null,
      phone: v.phone || null,
      website: v.website || null,
      category: v.category || null,
      status: v.status ?? "lead",
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      notes: v.notes || null,
      preferences: v.preferences || null,
      next_follow_up: v.next_follow_up || null,
      important: !!v.important,
    };
    if (client) await store.update("clients", client.id, payload);
    else await store.insert("clients", { ...payload, last_interaction_at: null });
  }, client ? "Client updated" : "Client added");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = schema.safeParse({ name: v.name ?? "", email: v.email ?? "", website: v.website ?? "" });
    if (!r.success) {
      setErrors(Object.fromEntries(r.error.issues.map((i) => [i.path[0], i.message])));
      return;
    }
    if (await run(undefined)) onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{client ? "Edit client" : "Add a client"}</DialogTitle>
          <DialogDescription>Contact details, relationship status, and notes.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Contact name" error={errors.name}>
              <Input value={v.name ?? ""} onChange={(e) => set("name", e.target.value)} autoFocus />
            </Field>
            <Field label="Company">
              <Input value={v.company ?? ""} onChange={(e) => set("company", e.target.value)} />
            </Field>
            <Field label="Email" error={errors.email}>
              <Input type="email" value={v.email ?? ""} onChange={(e) => set("email", e.target.value)} />
            </Field>
            <Field label="Phone">
              <Input value={v.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
            </Field>
            <Field label="Website" error={errors.website}>
              <Input value={v.website ?? ""} placeholder="https://" onChange={(e) => set("website", e.target.value)} />
            </Field>
            <Field label="Category">
              <Input value={v.category ?? ""} placeholder="e.g. Healthcare, Retail" onChange={(e) => set("category", e.target.value)} />
            </Field>
            <Field label="Relationship status">
              <SimpleSelect value={v.status} onChange={(s) => set("status", s)} options={CLIENT_STATUSES} />
            </Field>
            <Field label="Next follow-up">
              <Input type="date" value={v.next_follow_up ?? ""} onChange={(e) => set("next_follow_up", e.target.value)} />
            </Field>
          </div>
          <Field label="Tags" hint="Comma separated">
            <Input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="retainer, enterprise" />
          </Field>
          <Field label="Notes">
            <Textarea value={v.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          <Field label="Preferences" hint="How they like to work and communicate">
            <Input value={v.preferences ?? ""} onChange={(e) => set("preferences", e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={!!v.important} onCheckedChange={(c) => set("important", c)} /> Key relationship
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={pending}>{client ? "Save changes" : "Add client"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
