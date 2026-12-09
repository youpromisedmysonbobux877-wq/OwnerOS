"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, ImagePlus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SectionCard, Field, SourceBadge } from "@/components/app/primitives";
import { SimpleCrud } from "@/components/app/simple-crud";
import { Connections } from "@/components/integrations/connections";
import { DataImport } from "@/components/import/data-import";
import { RequireRole } from "@/components/providers/guards";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useSession } from "@/lib/session";
import { useTable } from "@/lib/data/store";
import { imageToDataUrl } from "@/lib/image";
import { INDUSTRIES, SIZES, REVENUE_MODELS, CURRENCIES } from "@/lib/constants";
import { formatMoney } from "@/lib/utils";
import type { Business } from "@/lib/types";

const TABS = [
  ["profile", "Profile"], ["locations", "Locations"], ["offerings", "Products & services"], ["revenue", "Revenue streams"],
  ["vendors", "Vendors"], ["connections", "Connected apps"], ["import", "Import data"],
] as const;

function ProfileTab() {
  const { business, updateBusiness, mode } = useSession();
  const [v, setV] = React.useState<Partial<Business>>({});
  const [err, setErr] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => { if (business) setV(business); }, [business]);
  const set = (k: keyof Business, val: unknown) => setV((s) => ({ ...s, [k]: val }));
  const dirty = business && JSON.stringify(v) !== JSON.stringify(business);
  const save = async () => {
    if (!v.name?.trim()) return setErr("Business name is required.");
    if (v.website && !/^https?:\/\/\S+\.\S+/.test(v.website)) return setErr("Website should start with http:// or https://");
    setErr(""); setSaving(true);
    try {
      await updateBusiness({ name: v.name.trim(), logo_url: v.logo_url ?? null, industry: v.industry ?? null, website: v.website || null, description: v.description || null, location: v.location || null, employee_count: v.employee_count ?? null, size: v.size ?? null, revenue_model: v.revenue_model ?? null, currency: v.currency ?? "USD", goals_summary: v.goals_summary || null });
      toast.success("Business profile saved");
    } catch (e) { setErr((e as Error).message); } finally { setSaving(false); }
  };
  if (!business) return null;
  return (
    <SectionCard title="Business details" description="Used across your dashboard, reports, and AI answers." tag={mode === "demo" ? <SourceBadge source="demo" /> : undefined}>
      <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="flex items-center gap-4">
          <label className="group relative grid size-16 cursor-pointer place-items-center overflow-hidden rounded-xl border bg-secondary">
            {v.logo_url ? <img src={v.logo_url} alt="" className="size-full object-cover" /> : <Building2 className="size-6 text-muted-foreground" />}
            <span className="absolute inset-0 hidden place-items-center bg-black/40 text-white group-hover:grid"><ImagePlus className="size-4" /></span>
            <input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) try { set("logo_url", await imageToDataUrl(f, 256)); } catch (x) { setErr((x as Error).message); } }} />
          </label>
          <div className="text-xs text-muted-foreground">Logo · PNG, JPG or SVG<br />{v.logo_url && <button type="button" className="text-foreground underline-offset-2 hover:underline" onClick={() => set("logo_url", null)}>Remove logo</button>}</div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Business name"><Input value={v.name ?? ""} onChange={(e) => set("name", e.target.value)} /></Field>
          <Field label="Industry"><SimpleSelect value={v.industry} onChange={(x) => set("industry", x)} options={INDUSTRIES.map((i) => ({ value: i, label: i }))} /></Field>
          <Field label="Website"><Input value={v.website ?? ""} placeholder="https://" onChange={(e) => set("website", e.target.value)} /></Field>
          <Field label="Primary location"><Input value={v.location ?? ""} onChange={(e) => set("location", e.target.value)} /></Field>
          <Field label="Employees"><Input type="number" min={0} value={v.employee_count ?? ""} onChange={(e) => set("employee_count", e.target.value === "" ? null : Number(e.target.value))} /></Field>
          <Field label="Business size"><SimpleSelect value={v.size} onChange={(x) => set("size", x)} options={SIZES.map((i) => ({ value: i, label: i }))} /></Field>
          <Field label="Revenue model"><SimpleSelect value={v.revenue_model} onChange={(x) => set("revenue_model", x)} options={REVENUE_MODELS.map((i) => ({ value: i, label: i }))} /></Field>
          <Field label="Currency" hint="Changes how amounts display. It doesn't convert existing figures."><SimpleSelect value={v.currency} onChange={(x) => set("currency", x ?? "USD")} options={CURRENCIES.map((i) => ({ value: i, label: i }))} /></Field>
        </div>
        <Field label="What the business does"><Textarea value={v.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>
        <Field label="Primary goals" hint="Short summary. Track measurable goals in Goals & Growth."><Textarea value={v.goals_summary ?? ""} onChange={(e) => set("goals_summary", e.target.value)} className="min-h-16" /></Field>
        {err && <p className="text-sm text-destructive">{err}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={!dirty} onClick={() => setV(business)}>Discard</Button>
          <Button type="submit" disabled={!dirty || saving}>{saving ? "Saving…" : "Save changes"}</Button>
        </div>
      </form>
    </SectionCard>
  );
}

function OfferingsTab() {
  const { business } = useSession();
  const cur = business?.currency ?? "USD";
  return (
    <SectionCard title="Products & services" description="Used for invoice line items and revenue-by-offering analytics.">
      <SimpleCrud table="products" noun="Product or service" columns={["name", "kind", "price"]} fields={[
        { key: "name", label: "Name", required: true },
        { key: "kind", label: "Type", type: "select", required: true, options: [{ value: "service", label: "Service" }, { value: "product", label: "Product" }, { value: "subscription", label: "Subscription" }], render: (x) => <span className="capitalize">{String(x ?? "")}</span> },
        { key: "price", label: "Standard price", type: "number", render: (x) => (x == null ? "—" : formatMoney(Number(x), cur)) },
        { key: "description", label: "Description", type: "textarea" },
        { key: "active", label: "Active", type: "switch" },
      ]} />
    </SectionCard>
  );
}

function Overview() {
  const locations = useTable("locations").data;
  const products = useTable("products").data;
  const streams = useTable("revenue_streams").data;
  const vendors = useTable("vendors").data;
  const integrations = useTable("integrations").data.filter((i) => i.status === "connected");
  const items = [["Locations", locations.length], ["Offerings", products.filter((p) => p.active).length], ["Revenue streams", streams.length], ["Vendors", vendors.length], ["Connected apps", integrations.length]] as const;
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
      {items.map(([l, n]) => (
        <div key={l} className="surface rounded-xl border px-4 py-3">
          <div className="text-xs text-muted-foreground">{l}</div>
          <div className="tabular mt-0.5 text-lg font-semibold">{n}</div>
        </div>
      ))}
    </div>
  );
}

function BusinessInner() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get("tab") ?? "profile";
  const { business, store } = useSession();
  React.useEffect(() => {
    const ok = params.get("connected"), err = params.get("error");
    if (!ok && !err) return;
    if (ok) { toast.success("Account connected. Data will appear as it syncs."); void store?.refresh("integrations"); }
    if (err) toast.error(err.slice(0, 200));
    router.replace("/business?tab=connections", { scroll: false });
  }, [params, router, store]);
  return (
    <>
      <PageHeader title="My Business" description={`Everything about ${business?.name ?? "your business"} in one place: details, offerings, vendors, and the apps it runs on.`} />
      <Overview />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/business?tab=${t}`, { scroll: false })}>
        <div className="-mx-1 mb-4 overflow-x-auto px-1 scrollbar-thin"><TabsList>{TABS.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList></div>
        <TabsContent value="profile"><ProfileTab /></TabsContent>
        <TabsContent value="locations">
          <SectionCard title="Locations" description="Offices, studios, stores, or job sites.">
            <SimpleCrud table="locations" noun="Location" fields={[{ key: "name", label: "Name", required: true }, { key: "address", label: "Address" }, { key: "is_primary", label: "Primary location", type: "switch" }]} />
          </SectionCard>
        </TabsContent>
        <TabsContent value="offerings"><OfferingsTab /></TabsContent>
        <TabsContent value="revenue">
          <SectionCard title="Revenue streams" description="How the business makes money. Helps the AI and forecasts reason about your mix.">
            <SimpleCrud table="revenue_streams" noun="Revenue stream" fields={[{ key: "name", label: "Name", required: true }, { key: "model", label: "Model", type: "select", options: REVENUE_MODELS.map((m) => ({ value: m, label: m })) }, { key: "notes", label: "Notes", type: "textarea" }]} />
          </SectionCard>
        </TabsContent>
        <TabsContent value="vendors">
          <SectionCard title="Vendors" description="Suppliers, contractors, and software you pay for.">
            <SimpleCrud table="vendors" noun="Vendor" fields={[{ key: "name", label: "Name", required: true }, { key: "category", label: "Category" }, { key: "email", label: "Email", type: "email" }, { key: "phone", label: "Phone" }, { key: "notes", label: "Notes", type: "textarea" }]} />
          </SectionCard>
        </TabsContent>
        <TabsContent value="connections"><Connections /></TabsContent>
        <TabsContent value="import">
          <SectionCard title="Import from a spreadsheet" description="Bring in expenses, invoices, monthly totals, or clients from CSV or Excel. Imported rows are labeled so you can always tell them apart from connected data.">
            <DataImport />
          </SectionCard>
        </TabsContent>
      </Tabs>
    </>
  );
}

export default function BusinessPage() {
  return (
    <RequireRole roles={["owner"]}>
      <React.Suspense><BusinessInner /></React.Suspense>
    </RequireRole>
  );
}
