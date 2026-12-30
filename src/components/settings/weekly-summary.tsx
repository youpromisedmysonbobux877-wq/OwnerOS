"use client";
import * as React from "react";
import { Eye, Send } from "lucide-react";
import { toast } from "sonner";
import { DemoTag, ErrorState, Field, LoadingBlock, SectionCard, Spinner } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { SNAPSHOT_TABLES, type InsightInputTables } from "@/lib/ai/types";
import { useApi } from "@/lib/api-client";
import { useStore } from "@/lib/data/store";
import { useSettings } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import type { TableName } from "@/lib/types";
import { renderWeeklyEmail } from "@/lib/weekly/email";
import { CHECK_HOUR_UTC, WEEKDAYS } from "@/lib/weekly/schedule";
import { buildWeeklySummary, rulesIntro } from "@/lib/weekly/summary";

interface Status {
  settings: { enabled: boolean; weekday: number; timezone: string } | null;
  last: { status: "preparing" | "sending" | "sent" | "failed" | "skipped"; sent_at: string | null; created_at: string; error: string | null } | null;
  ready: { email: boolean; schedule: boolean };
  to: string | null;
}

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const when = (iso: string) => new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** Local time of the daily check, e.g. "7 AM". */
function checkTime() { const d = new Date(); d.setUTCHours(CHECK_HOUR_UTC, 0, 0, 0); return d.toLocaleTimeString([], { hour: "numeric", minute: d.getMinutes() ? "2-digit" : undefined }); }

export function WeeklySummaryCard() {
  const { mode, business } = useSession();
  const demo = mode === "demo";
  const settings = useSettings();
  const store = useStore();
  const api = useApi();
  const [status, setStatus] = React.useState<Status | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<"save" | "preview" | "send" | null>(null);
  const [preview, setPreview] = React.useState<{ subject: string; html: string } | null>(null);

  const load = React.useCallback(async () => {
    const r = await api<Status>("/api/weekly-summary");
    if (r.ok) { setStatus(r.body); setError(null); } else setError(r.body.error ?? "Couldn't load the weekly summary settings.");
  }, [api]);
  React.useEffect(() => { if (!demo) void load(); }, [demo, load]);

  const enabled = status?.settings?.enabled ?? false;
  const weekday = status?.settings?.weekday ?? 1;
  const ready = Boolean(status?.ready.email && status.ready.schedule);

  const save = async (patch: { enabled?: boolean; weekday?: number }) => {
    setBusy("save");
    const next = { enabled, weekday, ...patch, timezone: zone() };
    const r = await api("/api/weekly-summary", { method: "PUT", body: next });
    if (r.ok) { await load(); toast.success(next.enabled ? `Weekly summary on, every ${WEEKDAYS[next.weekday]}` : "Weekly summary off"); }
    else toast.error(r.body.error ?? "Couldn't save.");
    setBusy(null);
  };

  const showPreview = async () => {
    setBusy("preview");
    try {
      if (demo) {
        const tables: Record<string, unknown[]> = {};
        for (const [key, table] of Object.entries(SNAPSHOT_TABLES)) { await store.load(table as TableName); tables[key] = store.get(table as TableName); }
        await store.load("ai_recommendations");
        const s = buildWeeklySummary({ ...(tables as unknown as InsightInputTables), recommendations: store.get("ai_recommendations") }, { settings, currency: business?.currency ?? "USD", business: business?.name ?? "Demo", timezone: zone() });
        setPreview(renderWeeklyEmail(s, { ...rulesIntro(s), reasons: {}, writtenBy: null }, window.location.origin, { demo: true }));
      } else {
        const r = await api<{ subject: string; html: string }>("/api/weekly-summary", { body: { action: "preview", timezone: zone() } });
        if (r.ok) setPreview(r.body); else toast.error(r.body.error ?? "Couldn't build the preview.");
      }
    } finally { setBusy(null); }
  };

  const sendNow = async () => {
    setBusy("send");
    const r = await api<{ to: string }>("/api/weekly-summary", { body: { action: "send", timezone: zone() } });
    if (r.ok) toast.success(`Sent to ${r.body.to}`); else toast.error(r.body.error ?? "Couldn't send it.");
    await load();
    setBusy(null);
  };

  const last = status?.last;
  return (
    <SectionCard title="Weekly summary email" tag={<DemoTag />} description="What changed, who owes you, and what to do next. Sent only to you.">
      {!demo && error ? <ErrorState message={error} onRetry={load} /> : !demo && !status ? <LoadingBlock rows={2} /> : (
        <div className="grid gap-4">
          <label className="flex items-center gap-3 text-[13px]">
            <div className="flex-1">
              <div className="font-medium">Email me every week</div>
              <div className="text-xs text-muted-foreground">
                {demo ? "Emails aren't sent from the demo. You can still see a sample." : ready ? `Goes to ${status?.to ?? "your account email"} around ${checkTime()} your time.` : !status?.ready.email ? "Email sending isn't set up on this site yet. You can turn this on now, and emails start once it is." : "The daily schedule isn't set up on this site yet. You can turn this on now, and emails start once it is."}
              </div>
            </div>
            <Switch checked={enabled} disabled={demo || busy !== null} onCheckedChange={(on) => save({ enabled: on })} aria-label="Email me every week" />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            {!demo && <Field label="Day" className="w-40"><SimpleSelect value={String(weekday)} onChange={(v) => save({ weekday: Number(v ?? 1) })} options={WEEKDAYS.map((d, n) => ({ value: String(n), label: d }))} /></Field>}
            <Button type="button" variant="outline" disabled={busy !== null} onClick={showPreview}>{busy === "preview" ? <Spinner /> : <Eye className="size-3.5" />} {demo ? "See a sample" : "Preview"}</Button>
            {!demo && <Button type="button" variant="outline" disabled={busy !== null || !status?.ready.email} onClick={sendNow}>{busy === "send" ? <Spinner /> : <Send className="size-3.5" />} Send me one now</Button>}
          </div>
          {last && (
            <p className={last.status === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
              {last.status === "sent" && last.sent_at ? `Last sent ${when(last.sent_at)}.` : last.status === "failed" ? `The last one, on ${when(last.created_at)}, couldn't be sent: ${last.error ?? "unknown error"}` : last.status === "skipped" ? "The last one was skipped because there were no records to summarize." : `One was started ${when(last.created_at)}.`}
            </p>
          )}
        </div>
      )}
      <Dialog open={!!preview} onOpenChange={(o) => { if (!o) setPreview(null); }}>
        <DialogContent wide>
          <DialogHeader><DialogTitle>{preview?.subject}</DialogTitle><DialogDescription>{demo ? "A sample built from the demo data. Nothing was sent." : "Built from your records just now. Nothing was sent."}</DialogDescription></DialogHeader>
          {/* No scripts or same-origin access; links open in a new tab. */}
          {preview && <iframe title="Weekly summary preview" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={preview.html.replace("<head>", '<head><base target="_blank">')} className="h-[62vh] w-full rounded-lg border bg-white" />}
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}
