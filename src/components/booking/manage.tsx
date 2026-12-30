"use client";
import * as React from "react";
import Link from "next/link";
import { format, isToday, isTomorrow } from "date-fns";
import { AlertTriangle, CalendarCheck2, Copy, ExternalLink, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { DemoTag, EmptyState, ErrorState, Field, LoadingBlock, PageHeader, SectionCard, Spinner } from "@/components/app/primitives";
import { SimpleSelect, useSubmit } from "@/components/forms/form-utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useApi } from "@/lib/api-client";
import { DEFAULT_HOURS, WEEKDAYS, hoursProblem, setupGaps, slugProblem, slugify } from "@/lib/booking";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import type { Booking, BookingPage, BookingService, Integration } from "@/lib/types";
import { cn } from "@/lib/utils";
import { localZone } from "./public-shell";

const CALENDARS: Record<string, string> = { google_calendar: "Google Calendar", microsoft_calendar: "Microsoft Calendar" };
const calendarName = (i: Integration) => `${CALENDARS[i.provider]}${i.account_label ? ` (${i.account_label})` : ""}`;
const friendly = (e: unknown) => {
  const m = e instanceof Error ? e.message : "";
  return /booking_pages_slug_key|duplicate key/.test(m) ? "That address is already taken. Try another one." : m || "Something went wrong.";
};

export function OnlineBooking() {
  const { mode, role, business } = useSession();
  const store = useStore();
  const pages = useTable("booking_pages"), services = useTable("booking_services"), bookings = useTable("bookings");
  const calendars = useTable("integrations").data.filter((i) => i.provider in CALENDARS);
  const page = pages.data[0];
  const owner = role === "owner";
  const { pending, run } = useSubmit(async () => {
    const connected = calendars.filter((c) => c.status === "connected");
    const row = {
      enabled: false, title: "", intro: null, timezone: localZone(), hours: DEFAULT_HOURS, blocked_dates: [], slot_step_minutes: 30, buffer_minutes: 0,
      min_notice_minutes: 240, max_days_ahead: 60, calendar_integration_id: connected.length === 1 ? connected[0].id : null, send_invites: true,
    };
    const base = slugify(business!.name);
    const slug = slugProblem(base) ? `book-${base || "online"}`.slice(0, 50).replace(/-+$/, "") : base;
    try { await store.insert("booking_pages", { ...row, slug }); } catch (e) {
      if (!/duplicate key/.test((e as Error).message)) throw e;
      await store.insert("booking_pages", { ...row, slug: `${slug.slice(0, 50).replace(/-+$/, "")}-${Math.random().toString(36).slice(2, 6).padEnd(4, "0")}` });
    }
    if (!services.data.length) await store.insert("booking_services", { name: "Intro call", description: null, duration_minutes: 30, price_label: null, location: null, active: true, position: 0 });
  });

  const error = pages.error ?? services.error ?? bookings.error;
  const header = <PageHeader title={<span className="inline-flex items-center gap-2">Online Booking <DemoTag /></span>} description="Clients pick a free time on your page, and it lands on your calendar." actions={page && <PageLink page={page} demo={mode === "demo"} />} />;
  if (error) return <>{header}<ErrorState message={/schema cache|does not exist/.test(error) ? "Online booking needs a database update first (migration 0008)." : error} onRetry={() => void store.refresh("booking_pages", "booking_services", "bookings")} /></>;
  if (pages.loading || services.loading || bookings.loading) return <>{header}<LoadingBlock rows={5} /></>;
  if (!page) return (
    <>{header}
      <EmptyState icon={CalendarCheck2} title="Let clients book their own time" description={owner ? "Start with weekdays, 9 to 5, and one 30-minute service. You can change everything before the page goes live." : "The owner can set up the booking page."}
        action={owner && <Button disabled={pending} onClick={() => void run(undefined)}>{pending && <Spinner />} Set up booking page</Button>} />
    </>
  );
  return (
    <>{header}
      <PageStatus page={page} services={services.data} calendars={calendars} canEdit={owner} />
      <Tabs defaultValue="bookings" className="mt-5">
        <TabsList><TabsTrigger value="bookings">Bookings</TabsTrigger><TabsTrigger value="services">Services</TabsTrigger><TabsTrigger value="availability">Page &amp; availability</TabsTrigger></TabsList>
        <TabsContent value="bookings"><BookingsList bookings={bookings.data} live={page.enabled} /></TabsContent>
        <TabsContent value="services"><Services services={services.data} /></TabsContent>
        <TabsContent value="availability"><PageSettings key={page.id} page={page} calendars={calendars} canEdit={owner} /></TabsContent>
      </Tabs>
    </>
  );
}

function PageLink({ page, demo }: { page: BookingPage; demo: boolean }) {
  const path = `/book/${demo ? "demo" : page.slug}`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(window.location.origin + path); toast.success("Link copied"); } catch { toast.error(`Couldn't copy. Your link is ${window.location.origin}${path}`); }
  };
  if (!page.enabled) return null;
  return <>
    <Button variant="outline" onClick={copy}><Copy /> Copy link</Button>
    {/* The demo keeps its data in this tab, so it opens in place. */}
    <Button asChild><Link href={path} target={demo ? undefined : "_blank"}><ExternalLink /> View page</Link></Button>
  </>;
}

function PageStatus({ page, services, calendars, canEdit }: { page: BookingPage; services: BookingService[]; calendars: Integration[]; canEdit: boolean }) {
  const store = useStore();
  const { mode } = useSession();
  const gaps = setupGaps(page, services);
  const calendar = calendars.find((c) => c.id === page.calendar_integration_id);
  const broken = calendar && calendar.status !== "connected";
  const toggle = async (enabled: boolean) => {
    try { await store.update("booking_pages", page.id, { enabled }); toast.success(enabled ? "Your booking page is live" : "Your booking page is off"); } catch (e) { toast.error(friendly(e)); }
  };
  return (
    <div className="grid gap-3">
      <div className="surface flex items-center gap-4 rounded-xl border px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">{page.enabled ? "Taking bookings" : "Not taking bookings"}</div>
          <div className="mt-0.5 text-[13px] text-muted-foreground">
            {!page.enabled && gaps.length ? `${gaps.join(". ")} to turn it on.`
              : calendar && !broken ? `New bookings go to ${calendarName(calendar)} and your OwnerOS calendar.`
              : mode === "demo" ? "New bookings go to the demo calendar."
              : "New bookings go to your OwnerOS calendar."}
          </div>
        </div>
        <Switch checked={page.enabled} disabled={!canEdit || (!page.enabled && gaps.length > 0)} onCheckedChange={toggle} aria-label="Take bookings" />
      </div>
      {broken && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-warning/30 bg-warning-soft px-5 py-3 text-[13px]">
          <AlertTriangle className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">{calendarName(calendar)} needs reconnecting. Until then, free times come from its last sync and new bookings aren&apos;t added to it.</span>
          <Button size="sm" variant="outline" asChild><Link href="/integrations">Reconnect</Link></Button>
        </div>
      )}
    </div>
  );
}

const dayLabel = (d: Date) => (isToday(d) ? "Today" : isTomorrow(d) ? "Tomorrow" : format(d, "EEEE, MMMM d"));

function BookingsList({ bookings, live }: { bookings: Booking[]; live: boolean }) {
  const { mode } = useSession();
  const store = useStore();
  const api = useApi();
  const [view, setView] = React.useState<"upcoming" | "past" | "cancelled">("upcoming");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [now] = React.useState(() => Date.now());
  const inView = (b: Booking) => (b.status === "cancelled" ? view === "cancelled" : Date.parse(b.end_at) >= now ? view === "upcoming" : view === "past");
  const rows = bookings.filter(inView).sort((a, b) => a.start_at.localeCompare(b.start_at) * (view === "upcoming" ? 1 : -1));
  const days = new Map<string, Booking[]>();
  for (const b of rows) { const k = format(new Date(b.start_at), "yyyy-MM-dd"); days.set(k, [...(days.get(k) ?? []), b]); }
  const act = async (b: Booking, action: "cancel" | "retry") => {
    setBusy(b.id);
    try {
      if (mode === "demo") {
        await store.update("bookings", b.id, { status: "cancelled", cancelled_at: new Date().toISOString(), cancelled_by: "business" });
        if (b.event_id && store.get("events").some((e) => e.id === b.event_id)) await store.remove("events", b.event_id);
        toast.success("Booking cancelled");
        return;
      }
      const r = await api<{ booking?: Booking }>(`/api/bookings/${b.id}`, { body: { action } });
      await store.refresh("bookings", "events");
      const after = r.body.booking;
      if (!r.ok || !after) toast.error(r.body.error ?? "Couldn't update the booking.");
      else if (after.calendar_status === "error") toast.warning(action === "cancel" ? "Booking cancelled, but it's still on your connected calendar." : "Your calendar still can't be updated.", { description: after.calendar_error ?? undefined });
      else if (action === "retry") toast.success("Calendar updated");
      else toast.success("Booking cancelled", { description: after.invited || after.emailed ? undefined : `${b.name} hasn't been emailed. Let them know.` });
    } finally { setBusy(null); }
  };
  return (
    <SectionCard title="Bookings" action={<SimpleSelect className="w-36" value={view} onChange={(v) => setView((v ?? "upcoming") as typeof view)} options={[{ value: "upcoming", label: "Upcoming" }, { value: "past", label: "Past" }, { value: "cancelled", label: "Cancelled" }]} />}>
      {!rows.length ? <EmptyState icon={CalendarCheck2} title={`No ${view} bookings`} description={view === "upcoming" ? (live ? "Share your booking link and new bookings show up here." : "Turn on your page and share the link to start.") : undefined} />
        : [...days].map(([key, list]) => (
          <section key={key} className="mb-5 last:mb-0">
            <h4 className="mb-1 text-xs font-medium text-muted-foreground">{dayLabel(new Date(list[0].start_at))}</h4>
            <div className="divide-y">
              {list.map((b) => (
                <div key={b.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3 text-[13px]">
                  <div className="w-24 shrink-0 font-medium tabular">{format(new Date(b.start_at), "h:mm a")}<div className="font-normal text-muted-foreground">{format(new Date(b.end_at), "h:mm a")}</div></div>
                  <div className="min-w-[180px] flex-1">
                    <div className="font-medium">{b.name} <span className="font-normal text-muted-foreground">· {b.service_name}</span></div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 text-muted-foreground"><a className="break-all hover:text-foreground" href={`mailto:${b.email}`}>{b.email}</a>{b.phone && <a className="hover:text-foreground" href={`tel:${b.phone.replace(/[^+\d]/g, "")}`}>{b.phone}</a>}</div>
                    {b.notes && <p className="mt-1 whitespace-pre-line">{b.notes}</p>}
                    {b.cancelled_by && <p className="mt-1 text-muted-foreground">Cancelled by {b.cancelled_by === "client" ? "the client" : "your team"}</p>}
                    {(b.calendar_status === "error" || b.calendar_status === "pending") && (
                      <p className="mt-1.5 flex flex-wrap items-center gap-2 text-warning"><AlertTriangle className="size-3.5" />{b.status === "confirmed" ? "Not on your connected calendar yet." : "Still on your connected calendar."} {b.calendar_error}
                        <Button size="xs" variant="outline" disabled={busy === b.id} onClick={() => act(b, "retry")}><RefreshCw className="size-3" /> Try again</Button></p>
                    )}
                  </div>
                  {b.status === "confirmed" && Date.parse(b.start_at) > now && (
                    <ConfirmDialog trigger={<Button size="sm" variant="ghost" disabled={busy === b.id}>{busy === b.id ? <Spinner /> : "Cancel"}</Button>} title={`Cancel ${b.name}'s booking?`} description={b.invited || b.emailed ? "They'll get a cancellation by email." : "They won't be emailed, so let them know yourself."} confirmLabel="Cancel booking" destructive onConfirm={() => act(b, "cancel")} />
                  )}
                </div>
              ))}
            </div>
          </section>
        ))}
    </SectionCard>
  );
}

const EMPTY_SERVICE = { name: "", description: "", duration_minutes: "30", price_label: "", location: "" };

function Services({ services }: { services: BookingService[] }) {
  const store = useStore();
  const [editing, setEditing] = React.useState<BookingService | "new" | null>(null);
  const [v, setV] = React.useState(EMPTY_SERVICE);
  const [error, setError] = React.useState("");
  const open = (s: BookingService | "new") => {
    setV(s === "new" ? EMPTY_SERVICE : { name: s.name, description: s.description ?? "", duration_minutes: String(s.duration_minutes), price_label: s.price_label ?? "", location: s.location ?? "" });
    setError(""); setEditing(s);
  };
  const { pending, run } = useSubmit(async () => {
    const row = { name: v.name.trim(), description: v.description.trim() || null, duration_minutes: Number(v.duration_minutes), price_label: v.price_label.trim() || null, location: v.location.trim() || null };
    if (editing === "new") await store.insert("booking_services", { ...row, active: true, position: Math.max(-1, ...services.map((s) => s.position)) + 1 });
    else if (editing) await store.update("booking_services", editing.id, row);
    setEditing(null);
  }, "Service saved");
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const d = Number(v.duration_minutes);
    if (!v.name.trim()) return setError("Give the service a name.");
    if (!Number.isInteger(d) || d < 5 || d > 480) return setError("Length must be between 5 and 480 minutes.");
    void run(undefined);
  };
  const change = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { toast.error(friendly(e)); } };
  const sorted = [...services].sort((a, b) => a.position - b.position);
  return (
    <SectionCard title="Services" description="What clients can book, and how long each one takes." action={<Button size="sm" variant="outline" onClick={() => open("new")}><Plus className="size-3.5" /> Add service</Button>}>
      {!sorted.length ? <EmptyState title="No services yet" description="Add one so clients have something to book." /> : (
        <div className="divide-y">
          {sorted.map((s) => (
            <div key={s.id} className="flex items-center gap-3 py-3 text-[13px]">
              <div className={cn("min-w-0 flex-1", !s.active && "opacity-60")}>
                <div className="flex items-center gap-2 font-medium">{s.name}{!s.active && <Badge variant="outline">Hidden</Badge>}</div>
                <div className="mt-0.5 truncate text-muted-foreground">{[`${s.duration_minutes} min`, s.price_label, s.location].filter(Boolean).join(" · ")}</div>
              </div>
              <Switch checked={s.active} onCheckedChange={(active) => change(() => store.update("booking_services", s.id, { active }))} aria-label={`Clients can book ${s.name}`} />
              <Button size="icon-sm" variant="ghost" onClick={() => open(s)} aria-label={`Edit ${s.name}`}><Pencil /></Button>
              <ConfirmDialog trigger={<Button size="icon-sm" variant="ghost" aria-label={`Delete ${s.name}`}><Trash2 /></Button>} title={`Delete ${s.name}?`} description="Clients can't book it any more. Bookings already made stay as they are." confirmLabel="Delete" destructive onConfirm={() => change(() => store.remove("booking_services", s.id))} />
            </div>
          ))}
        </div>
      )}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing === "new" ? "Add service" : "Edit service"}</DialogTitle><DialogDescription>Clients see everything here. The location is shown after they book.</DialogDescription></DialogHeader>
          <form onSubmit={submit} className="grid gap-4">
            <Field label="Name"><Input autoFocus aria-label="Name" maxLength={120} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Intro call" /></Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Length (minutes)"><Input aria-label="Length in minutes" type="number" min={5} max={480} step={5} value={v.duration_minutes} onChange={(e) => setV({ ...v, duration_minutes: e.target.value })} /></Field>
              <Field label="Price (optional)"><Input aria-label="Price" maxLength={60} value={v.price_label} onChange={(e) => setV({ ...v, price_label: e.target.value })} placeholder="Free" /></Field>
            </div>
            <Field label="Description (optional)"><Textarea aria-label="Description" rows={2} maxLength={500} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
            <Field label="Location (optional)" hint="An address, a phone number or a meeting link."><Input aria-label="Location" maxLength={300} value={v.location} onChange={(e) => setV({ ...v, location: e.target.value })} /></Field>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <DialogFooter><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button type="submit" disabled={pending}>{pending && <Spinner />} Save</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </SectionCard>
  );
}

const options = (list: [number, string][], current: number) => (list.some(([n]) => n === current) ? list : [...list, [current, String(current)] as [number, string]]).map(([n, label]) => ({ value: String(n), label }));
const NOTICE: [number, string][] = [[0, "No notice"], [60, "1 hour"], [240, "4 hours"], [1440, "1 day"], [2880, "2 days"], [10080, "1 week"]];
const BUFFER: [number, string][] = [[0, "No gap"], [5, "5 minutes"], [10, "10 minutes"], [15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"]];
const STEP: [number, string][] = [[15, "Every 15 minutes"], [30, "Every 30 minutes"], [60, "Every hour"]];
const AHEAD: [number, string][] = [[14, "2 weeks"], [30, "30 days"], [60, "60 days"], [90, "90 days"], [180, "6 months"]];

function PageSettings({ page, calendars, canEdit }: { page: BookingPage; calendars: Integration[]; canEdit: boolean }) {
  const store = useStore();
  const { mode, business } = useSession();
  const [v, setV] = React.useState(page);
  const [error, setError] = React.useState("");
  const [dayOff, setDayOff] = React.useState("");
  const set = (patch: Partial<BookingPage>) => { setError(""); setV((cur) => ({ ...cur, ...patch })); };
  const setDay = (d: number, periods: { start: string; end: string }[]) => set({ hours: { ...v.hours, [d]: periods } });
  const zones = React.useMemo(() => [...new Set([page.timezone, localZone(), "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => ({ value: z, label: z.replace(/_/g, " ") })), [page.timezone]);
  const usable = calendars.filter((c) => c.status === "connected" || c.id === page.calendar_integration_id);
  const [pending, setPending] = React.useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem = slugProblem(v.slug) ?? hoursProblem(v.hours);
    if (problem) return setError(problem);
    setPending(true);
    try {
      const { slug, title, intro, timezone, hours, blocked_dates, slot_step_minutes, buffer_minutes, min_notice_minutes, max_days_ahead, calendar_integration_id, send_invites } = v;
      await store.update("booking_pages", page.id, { slug, title: title.trim(), intro: intro?.trim() || null, timezone, hours, blocked_dates, slot_step_minutes, buffer_minutes, min_notice_minutes, max_days_ahead, calendar_integration_id, send_invites });
      toast.success("Booking page saved");
    } catch (err) { setError(friendly(err)); } finally { setPending(false); }
  };
  const origin = typeof window === "undefined" ? "" : window.location.host;
  return (
    <form onSubmit={save}>
      <fieldset disabled={!canEdit} className="grid max-w-3xl gap-4">
        {!canEdit && <p className="text-[13px] text-muted-foreground">Only the owner can change these settings.</p>}
        <SectionCard title="Your page">
          <div className="grid gap-4">
            <Field label="Page address" hint={mode === "demo" ? "The demo page always opens at /book/demo." : page.enabled ? "Changing this breaks links you've already shared." : undefined}>
              <div className="flex items-center gap-1.5"><span className="hidden text-[13px] text-muted-foreground sm:inline">{origin}/book/</span><Input aria-label="Page address" value={v.slug} maxLength={60} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} /></div>
            </Field>
            <Field label="Heading"><Input aria-label="Heading" maxLength={120} value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder={`Book with ${business?.name ?? "us"}`} /></Field>
            <Field label="Introduction (optional)"><Textarea aria-label="Introduction" rows={2} maxLength={1000} value={v.intro ?? ""} onChange={(e) => set({ intro: e.target.value })} /></Field>
          </div>
        </SectionCard>
        <SectionCard title="Opening hours" description="Clients can only pick times inside these hours.">
          <Field label="Time zone" className="mb-4 max-w-72"><SimpleSelect value={v.timezone} onChange={(z) => set({ timezone: z ?? "UTC" })} options={zones} /></Field>
          <div className="divide-y">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const periods = v.hours[d] ?? [];
              return (
                <div key={d} className="grid gap-2 py-3 sm:grid-cols-[150px_1fr]">
                  <label className="flex h-9 items-center gap-3 text-[13px] font-medium"><Switch checked={periods.length > 0} onCheckedChange={(on) => setDay(d, on ? [{ start: "09:00", end: "17:00" }] : [])} />{WEEKDAYS[d]}</label>
                  {!periods.length ? <span className="flex h-9 items-center text-[13px] text-muted-foreground">Closed</span> : (
                    <div className="grid gap-2">
                      {periods.map((p, i) => (
                        <div key={i} className="flex items-center gap-2">
                          <Input type="time" className="w-[7.5rem]" aria-label={`${WEEKDAYS[d]} opens`} value={p.start} onChange={(e) => setDay(d, periods.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                          <span className="text-[13px] text-muted-foreground">to</span>
                          <Input type="time" className="w-[7.5rem]" aria-label={`${WEEKDAYS[d]} closes`} value={p.end} onChange={(e) => setDay(d, periods.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                          {i > 0 ? <Button type="button" variant="ghost" size="icon-sm" onClick={() => setDay(d, periods.filter((_, j) => j !== i))} aria-label="Remove these hours"><X /></Button>
                            : periods.length < 3 && <Button type="button" variant="ghost" size="icon-sm" onClick={() => setDay(d, [...periods, { start: "18:00", end: "20:00" }])} aria-label={`Add more hours on ${WEEKDAYS[d]}`}><Plus /></Button>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <Field label="Days off" className="mt-4" hint="Holidays and time away. Nobody can book these dates.">
            <div className="flex flex-wrap items-center gap-2">
              {[...v.blocked_dates].sort().map((d) => <span key={d} className="inline-flex h-8 items-center gap-1 rounded-md border bg-secondary pl-2.5 text-[13px]">{format(new Date(`${d}T12:00:00`), "MMM d, yyyy")}<button type="button" className="flex size-8 items-center justify-center text-muted-foreground hover:text-foreground" aria-label={`Remove ${d}`} onClick={() => set({ blocked_dates: v.blocked_dates.filter((x) => x !== d) })}><X className="size-3.5" /></button></span>)}
              <Input type="date" className="w-40" aria-label="Day off" value={dayOff} onChange={(e) => setDayOff(e.target.value)} />
              <Button type="button" variant="outline" size="sm" disabled={!dayOff} onClick={() => { set({ blocked_dates: [...new Set([...v.blocked_dates, dayOff])] }); setDayOff(""); }}>Add day off</Button>
            </div>
          </Field>
        </SectionCard>
        <SectionCard title="Booking rules">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Shortest notice"><SimpleSelect value={String(v.min_notice_minutes)} onChange={(x) => set({ min_notice_minutes: Number(x) })} options={options(NOTICE, v.min_notice_minutes)} /></Field>
            <Field label="How far ahead"><SimpleSelect value={String(v.max_days_ahead)} onChange={(x) => set({ max_days_ahead: Number(x) })} options={options(AHEAD, v.max_days_ahead)} /></Field>
            <Field label="Gap between bookings"><SimpleSelect value={String(v.buffer_minutes)} onChange={(x) => set({ buffer_minutes: Number(x) })} options={options(BUFFER, v.buffer_minutes)} /></Field>
            <Field label="Start times"><SimpleSelect value={String(v.slot_step_minutes)} onChange={(x) => set({ slot_step_minutes: Number(x) })} options={options(STEP, v.slot_step_minutes)} /></Field>
          </div>
        </SectionCard>
        <SectionCard title="Calendar" description="Bookings always appear on your OwnerOS calendar. Connect your own to add them there too, and to hide times when you're busy.">
          {usable.length ? (
            <Field label="Connected calendar" className="max-w-96"><SimpleSelect value={v.calendar_integration_id} allowNone="OwnerOS calendar only" onChange={(x) => set({ calendar_integration_id: x })} options={usable.map((c) => ({ value: c.id, label: calendarName(c) }))} /></Field>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-[13px]"><span className="min-w-0 flex-1 text-muted-foreground">{mode === "demo" ? "The demo has no connected calendar." : "No Google or Microsoft calendar is connected."}</span><Button size="sm" variant="outline" asChild><Link href="/integrations">Connect a calendar</Link></Button></div>
          )}
          <label className="mt-5 flex items-center gap-4 text-[13px]">
            <span className="min-w-0 flex-1"><span className="block font-medium">Email clients a confirmation</span><span className="block text-xs text-muted-foreground">Sent as a calendar invitation from your connected calendar. Without one, OwnerOS emails them if email is set up.</span></span>
            <Switch checked={v.send_invites} onCheckedChange={(send_invites) => set({ send_invites })} />
          </label>
        </SectionCard>
        {canEdit && <div className="flex items-center justify-end gap-3">{error && <p role="alert" className="text-sm text-destructive">{error}</p>}<Button type="submit" disabled={pending}>{pending && <Spinner />} Save changes</Button></div>}
      </fieldset>
    </form>
  );
}
