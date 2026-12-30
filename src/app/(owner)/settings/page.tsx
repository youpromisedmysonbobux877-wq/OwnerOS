"use client";
import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTheme } from "next-themes";
import { Check, Minus, Download, RotateCcw, LogOut, KeyRound, ShieldCheck, UserRoundPlus, Building2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader, SectionCard, Field } from "@/components/app/primitives";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Avatar } from "@/components/ui/avatar";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useQuickActions } from "@/components/forms/quick-actions";
import { Connections } from "@/components/integrations/connections";
import { AiProviders } from "@/components/integrations/ai-providers";
import { PoliciesPanel } from "@/components/team/ops";
import { WeeklySummaryCard } from "@/components/settings/weekly-summary";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { DemoAdapter } from "@/lib/data/demo-adapter";
import { imageToDataUrl } from "@/lib/image";
import { downloadFile, toCsv } from "@/lib/utils";
import type { BusinessSettings, TableName } from "@/lib/types";

export const ALERT_TYPES: { key: string; label: string; desc: string }[] = [
  { key: "overdue_invoices", label: "Overdue invoices", desc: "When a client invoice passes its due date" },
  { key: "expense_spikes", label: "Unusual spending", desc: "When a category runs well above its average" },
  { key: "revenue_decline", label: "Revenue decline", desc: "When monthly revenue drops meaningfully" },
  { key: "client_followups", label: "Client follow-ups", desc: "Stale relationships and overdue follow-ups" },
  { key: "task_deadlines", label: "Task deadlines", desc: "Overdue and due-soon tasks, behind-schedule projects" },
  { key: "time_alerts", label: "Time & timesheets", desc: "Missed clock-outs, flagged entries, approvals waiting" },
  { key: "meetings", label: "Upcoming meetings", desc: "Meetings in the next 24 hours" },
  { key: "documents", label: "Expiring documents", desc: "Contracts, licenses, and policies nearing expiration" },
  { key: "goals", label: "Goals at risk", desc: "Goals falling behind schedule" },
  { key: "emails", label: "Important emails", desc: "Emails marked action required" },
];

function ProfileTab() {
  const { profile, updateProfile } = useSession();
  const { theme, setTheme } = useTheme();
  const [v, setV] = React.useState({ full_name: "", phone: "", avatar_url: null as string | null });
  React.useEffect(() => { if (profile) setV({ full_name: profile.full_name, phone: profile.phone ?? "", avatar_url: profile.avatar_url }); }, [profile]);
  return (
    <div className="grid max-w-3xl gap-4">
      <SectionCard title="Your profile">
        <form className="grid gap-4" onSubmit={async (e) => { e.preventDefault(); if (!v.full_name.trim()) return toast.error("Name is required."); await updateProfile({ full_name: v.full_name.trim(), phone: v.phone || null, avatar_url: v.avatar_url }); toast.success("Profile saved"); }}>
          <div className="flex items-center gap-3"><label className="cursor-pointer"><Avatar name={v.full_name || "?"} src={v.avatar_url} size={52} /><input type="file" accept="image/*" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setV({ ...v, avatar_url: await imageToDataUrl(f, 160) }); }} /></label><span className="text-xs text-muted-foreground">Click to change your photo</span></div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Full name"><Input value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} /></Field>
            <Field label="Phone"><Input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></Field>
            <Field label="Email"><Input value={profile?.email ?? ""} disabled /></Field>
          </div>
          <div className="flex justify-end"><Button type="submit">Save</Button></div>
        </form>
      </SectionCard>
      <SectionCard title="Appearance">
        <Field label="Theme" className="max-w-56"><SimpleSelect value={theme ?? "system"} onChange={(t) => setTheme(t ?? "system")} options={[{ value: "system", label: "Match my device" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></Field>
      </SectionCard>
    </div>
  );
}

const MATRIX: [string, boolean, boolean, boolean][] = [
  ["View company financials, invoices, expenses", true, false, false],
  ["Connect accounts and manage integrations", true, false, false],
  ["Edit business profile and settings", true, false, false],
  ["See the audit trail", true, false, false],
  ["Set up automations", true, false, false],
  ["Manage clients, deals, and contacts", true, true, false],
  ["Assign tasks and manage projects", true, true, false],
  ["Add and edit employees", true, true, false],
  ["Edit time entries (with a reason)", true, true, false],
  ["See own tasks, schedule, time, and timesheets", true, true, true],
  ["Clock in and out, flag own time entries", true, true, true],
];

function TeamAccessTab() {
  const { role } = useSession();
  const store = useStore();
  const employees = useTable("employees").data;
  const perms = useTable("role_permissions").data;
  const qa = useQuickActions();
  const approve = perms.find((p) => p.role === "manager" && p.permission === "approve_timesheets");
  const setApprove = async (allowed: boolean) => {
    if (approve) await store.update("role_permissions", approve.id, { allowed });
    else await store.insert("role_permissions", { role: "manager", permission: "approve_timesheets", allowed });
    toast.success(allowed ? "Managers can approve timesheets" : "Only the owner can approve timesheets");
  };
  return (
    <div className="grid gap-4">
      <SectionCard title="People with access" action={<Button size="sm" variant="outline" onClick={() => qa.open("employee")}><UserRoundPlus className="size-3.5" /> Invite</Button>} contentClassName="px-0 pb-2">
        <div className="divide-y">
          {employees.filter((e) => e.status !== "inactive").map((e) => (
            <div key={e.id} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
              <Avatar name={e.full_name} size={28} />
              <div className="min-w-0 flex-1"><div className="truncate font-medium">{e.full_name}</div><div className="truncate text-xs text-muted-foreground">{e.email ?? "No email"}</div></div>
              {!e.user_id && <Badge variant="outline">Invite pending</Badge>}
              <Badge variant={e.role === "owner" ? "solid" : e.role === "manager" ? "brand" : "outline"} className="w-20 justify-center capitalize">{e.role}</Badge>
            </div>
          ))}
        </div>
      </SectionCard>
      <SectionCard title="Role permissions" description="Enforced on the server by row-level security, not just hidden in the interface.">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="text-xs text-muted-foreground"><th className="py-2 text-left font-medium">Capability</th><th className="w-20 text-center font-medium">Owner</th><th className="w-20 text-center font-medium">Manager</th><th className="w-20 text-center font-medium">Employee</th></tr></thead>
            <tbody className="divide-y">
              {MATRIX.map(([cap, ...cells]) => <tr key={cap}><td className="py-2">{cap}</td>{cells.map((c, i) => <td key={i} className="text-center">{c ? <Check className="mx-auto size-4 text-success" /> : <Minus className="mx-auto size-4 text-muted-foreground/50" />}</td>)}</tr>)}
              <tr><td className="py-2">Approve timesheets</td><td className="text-center"><Check className="mx-auto size-4 text-success" /></td><td className="text-center"><Switch checked={approve?.allowed ?? false} disabled={role !== "owner"} onCheckedChange={setApprove} aria-label="Managers can approve timesheets" /></td><td className="text-center"><Minus className="mx-auto size-4 text-muted-foreground/50" /></td></tr>
            </tbody>
          </table>
        </div>
      </SectionCard>
    </div>
  );
}

function NotificationsTab() {
  const { business, updateBusiness, role } = useSession();
  const settings = useSettings();
  const prefs = settings.notification_prefs ?? {};
  const [v, setV] = React.useState<Partial<BusinessSettings>>(settings);
  React.useEffect(() => setV(settings), [business?.settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (key: string, on: boolean) => { await updateBusiness({ settings: { ...business!.settings, notification_prefs: { ...prefs, [key]: on } } }); };
  const owner = role === "owner";
  const w = v.health_weights ?? settings.health_weights;
  const wSum = w.recency + w.payments + w.engagement + w.pipeline;
  return (
    <div className="grid max-w-3xl gap-4">
      {owner && <WeeklySummaryCard />}
      <SectionCard title="Smart alerts" description="Choose which alerts appear in your briefing, dashboard, and notifications.">
        <div className="divide-y">
          {ALERT_TYPES.map((a) => (
            <label key={a.key} className="flex items-center gap-3 py-2.5 text-[13px]">
              <div className="flex-1"><div className="font-medium">{a.label}</div><div className="text-xs text-muted-foreground">{a.desc}</div></div>
              <Switch checked={prefs[a.key] !== false} disabled={!owner} onCheckedChange={(c) => toggle(a.key, c)} />
            </label>
          ))}
        </div>
      </SectionCard>
      <SectionCard title="Alert thresholds" description="Tune when OwnerOS flags something.">
        <fieldset disabled={!owner} className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Flag spending above average by (%)"><Input type="number" min={5} max={200} value={v.expense_spike_pct ?? 20} onChange={(e) => setV({ ...v, expense_spike_pct: Number(e.target.value) })} /></Field>
            <Field label="Client needs a follow-up after (days)"><Input type="number" min={7} max={180} value={v.contact_stale_days ?? 30} onChange={(e) => setV({ ...v, contact_stale_days: Number(e.target.value) })} /></Field>
          </div>
          <div>
            <div className="mb-1 text-[12.5px] font-medium">Relationship health weights</div>
            <p className="mb-2 text-xs text-muted-foreground">How much each signal counts toward a client&apos;s health indicator. The indicator describes account activity, never a judgment about the client.</p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              {(["recency", "payments", "engagement", "pipeline"] as const).map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><Input type="number" min={0} max={100} value={w[k]} onChange={(e) => setV({ ...v, health_weights: { ...w, [k]: Number(e.target.value) } })} /></Field>)}
            </div>
            {wSum !== 100 && <p className="mt-1.5 text-xs text-warning">Weights add up to {wSum}. They&apos;re normalized automatically, but 100 is easiest to read.</p>}
          </div>
          {owner && <div className="flex justify-end"><Button type="button" onClick={async () => { await updateBusiness({ settings: { ...business!.settings, expense_spike_pct: v.expense_spike_pct!, contact_stale_days: v.contact_stale_days!, health_weights: w } }); toast.success("Thresholds saved"); }}>Save thresholds</Button></div>}
        </fieldset>
      </SectionCard>
    </div>
  );
}

const EXPORT_TABLES: TableName[] = ["clients", "deals", "contacts", "invoices", "payments", "expenses", "financial_records", "projects", "tasks", "employees", "time_entries", "timesheets", "goals", "milestones", "documents", "vendors", "products", "automations"];

function DataTab() {
  const { mode, role, business } = useSession();
  const store = useStore();
  const [busy, setBusy] = React.useState(false);
  const exportAll = async () => {
    setBusy(true);
    try {
      const out: Record<string, unknown[]> = {};
      for (const t of EXPORT_TABLES) { await store.load(t); out[t] = store.get(t); }
      downloadFile(`owneros-export-${business?.name.replace(/\W+/g, "-").toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ exported_at: new Date().toISOString(), business: business?.name, data: out }, null, 2), "application/json");
      toast.success("Export downloaded");
    } finally { setBusy(false); }
  };
  return (
    <div className="grid max-w-3xl gap-4">
      <SectionCard title="Export your data" description="Your data is yours. Download everything you can access as JSON, or export any list as CSV from its page.">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy || role !== "owner"} onClick={exportAll}><Download className="size-3.5" /> {busy ? "Preparing…" : "Export all data (JSON)"}</Button>
          <Button variant="outline" onClick={async () => { await store.load("clients"); downloadFile("clients.csv", toCsv(store.get("clients") as unknown as Record<string, unknown>[])); }}><Download className="size-3.5" /> Clients (CSV)</Button>
        </div>
      </SectionCard>
      {mode === "demo" && (
        <SectionCard title="Demo workspace" description="Everything here is fictional sample data kept in this browser.">
          <ConfirmDialog trigger={<Button variant="outline"><RotateCcw className="size-3.5" /> Reset demo data</Button>} title="Reset the demo?" description="Your changes in the demo are discarded and fresh sample data is loaded." confirmLabel="Reset" onConfirm={() => { DemoAdapter.reset(); window.location.reload(); }} />
        </SectionCard>
      )}
    </div>
  );
}

function SecurityTab() {
  const { signOut, mode } = useSession();
  return (
    <div className="grid max-w-3xl gap-4">
      <SectionCard title="Sign-in & security">
        <div className="grid gap-3 text-[13px]">
          <div className="flex items-center gap-3"><KeyRound className="size-4 text-muted-foreground" /><span className="flex-1">Password</span><Button size="sm" variant="outline" asChild><Link href="/reset-password">Change password</Link></Button></div>
          <div className="flex items-center gap-3"><LogOut className="size-4 text-muted-foreground" /><span className="flex-1">Sign out of this device</span><Button size="sm" variant="outline" onClick={signOut}>{mode === "demo" ? "Leave demo" : "Sign out"}</Button></div>
        </div>
      </SectionCard>
      <SectionCard title="How your data is protected">
        <ul className="grid gap-2 text-[13px] text-muted-foreground">
          {["Every table is protected by row-level security, so each business's data is isolated and every request is checked on the server.", "Employees can only see their own work, time, and the documents shared with them. Financials, client records, and other employees' details are off-limits.", "Connected-account tokens are encrypted on the server and never sent to the browser. Accounting and bank connections are read-only.", "OwnerOS never moves your money. Clients pay invoices directly to your own Stripe account. Email goes out only when you press send, or for messages you switched on, such as late-invoice reminders, booking confirmations or your weekly summary.", "Sensitive changes, such as time edits, timesheet decisions, invoices, expenses, and team changes, are written to an audit trail.", "All traffic is encrypted in transit (HTTPS), and stored data is encrypted at rest by the database provider."].map((t) => <li key={t} className="flex gap-2"><ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" />{t}</li>)}
        </ul>
      </SectionCard>
    </div>
  );
}

function PlanTab() {
  return (
    <SectionCard title="Plan & billing" description="Subscriptions aren't set up yet.">
      <p className="max-w-2xl text-[13px] text-muted-foreground">Billing will appear here once a payment provider is connected for OwnerOS itself. Nothing is charged today.</p>
    </SectionCard>
  );
}

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const { role } = useSession();
  const owner = role === "owner";
  const tabs: [string, string][] = [["profile", "Profile"], ...(owner ? ([["business", "Business"]] as [string, string][]) : []), ["team", "Team & permissions"], ["notifications", "Notifications"], ["time", "Time policies"], ...(owner ? ([["connections", "Connections"]] as [string, string][]) : []), ["ai", "AI providers"], ["data", "Data"], ["security", "Security"], ...(owner ? ([["plan", "Plan"]] as [string, string][]) : [])];
  const tab = params.get("tab") ?? "profile";
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs value={tab} onValueChange={(t) => router.replace(`/settings?tab=${t}`, { scroll: false })}>
        <div className="-mx-1 mb-4 overflow-x-auto px-1 scrollbar-thin"><TabsList>{tabs.map(([k, l]) => <TabsTrigger key={k} value={k}>{l}</TabsTrigger>)}</TabsList></div>
        <TabsContent value="profile"><ProfileTab /></TabsContent>
        {owner && <TabsContent value="business"><SectionCard title="Business profile" description="Name, logo, industry, currency, locations, offerings, and vendors live in My Business."><Button variant="outline" asChild><Link href="/business"><Building2 className="size-3.5" /> Open My Business</Link></Button></SectionCard></TabsContent>}
        <TabsContent value="team"><TeamAccessTab /></TabsContent>
        <TabsContent value="notifications"><NotificationsTab /></TabsContent>
        <TabsContent value="time"><PoliciesPanel /></TabsContent>
        {owner && <TabsContent value="connections"><Connections /></TabsContent>}
        <TabsContent value="ai"><AiProviders /></TabsContent>
        <TabsContent value="data"><DataTab /></TabsContent>
        <TabsContent value="security"><SecurityTab /></TabsContent>
        {owner && <TabsContent value="plan"><PlanTab /></TabsContent>}
      </Tabs>
    </>
  );
}

export default function SettingsPage() {
  return <React.Suspense><Inner /></React.Suspense>;
}
