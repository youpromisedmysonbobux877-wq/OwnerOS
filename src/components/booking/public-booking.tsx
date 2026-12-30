"use client";
import * as React from "react";
import Link from "next/link";
import { addMonths, format, getDay, getDaysInMonth, startOfMonth } from "date-fns";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, Spinner } from "@/components/app/primitives";
import { cn } from "@/lib/utils";
import { BookingError, type BookingSource, type PublicBooking, type PublicBookingPage, type PublicService } from "./api";
import { AddToCalendar, BookingDetails, BusinessMark, PublicShell, clock, localZone, longDate, zoneLabel } from "./public-shell";

const dayKey = (d: Date | string) => format(new Date(d), "yyyy-MM-dd");
const minutes = (n: number) => (n % 60 ? (n > 60 ? `${Math.floor(n / 60)} hr ${n % 60} min` : `${n} min`) : `${n / 60} hr`);

/** The page a client sees: pick a service, pick a time, leave your details. Times are shown in the visitor's own zone. */
export function PublicBookingFlow({ source, notice }: { source: BookingSource; notice?: React.ReactNode }) {
  const [page, setPage] = React.useState<PublicBookingPage | null>(null);
  const [error, setError] = React.useState<BookingError | null>(null);
  const [service, setService] = React.useState<PublicService | null>(null);
  const [slot, setSlot] = React.useState<string | null>(null);
  const [taken, setTaken] = React.useState("");
  const [done, setDone] = React.useState<{ manageUrl: string | null; booking: PublicBooking } | null>(null);
  const [attempt, setAttempt] = React.useState(0);

  React.useEffect(() => {
    let off = false;
    source.page().then(
      (p) => { if (!off) { setPage(p); setError(null); if (p.services.length === 1) setService(p.services[0]); } },
      (e: BookingError) => { if (!off) setError(e); },
    );
    return () => { off = true; };
  }, [source, attempt]);

  if (error) return (
    <PublicShell><div className="p-7">
      {error.status === 404
        ? <><h1 className="text-lg font-semibold tracking-[-0.02em]">This booking page isn&apos;t available</h1><p className="mt-1.5 text-sm text-muted-foreground">The link may be out of date, or online booking may be switched off. Contact the business to arrange a time.</p></>
        : <ErrorState message={error.message} onRetry={() => { setError(null); setAttempt((n) => n + 1); }} />}
    </div></PublicShell>
  );
  if (!page) return <PublicShell><div className="grid gap-3 p-7" aria-label="Loading"><Skeleton className="h-8 w-40" /><Skeleton className="h-16" /><Skeleton className="h-16" /></div></PublicShell>;

  if (done) return (
    <PublicShell><div className="p-6 sm:p-8" role="status">
      <span className="mb-4 flex size-10 items-center justify-center rounded-full bg-success-soft text-success"><Check className="size-5" /></span>
      <h1 className="text-[22px] font-semibold tracking-[-0.03em]">You&apos;re booked</h1>
      <p className="mt-1 mb-5 text-sm text-muted-foreground">
        {done.booking.confirmation === "invitation" ? "A calendar invitation is on its way to your email." : done.booking.confirmation === "email" ? "We've emailed you a confirmation." : done.manageUrl ? "Save this to your calendar and keep the link below. No confirmation email is sent." : "This is a demo booking, so no email was sent."}
      </p>
      <BookingDetails b={done.booking} />
      <div className="mt-6 flex flex-wrap gap-2"><AddToCalendar b={done.booking} />{done.manageUrl && <Button variant="ghost" asChild><Link href={done.manageUrl}>View or cancel booking</Link></Button>}</div>
      {notice && <div className="mt-5">{notice}</div>}
    </div></PublicShell>
  );

  const back = slot ? () => setSlot(null) : service && page.services.length > 1 ? () => setService(null) : null;
  return (
    <PublicShell wide={!!service && !slot}>
      <header className="border-b px-5 py-5 sm:px-7">
        <BusinessMark business={page.business} />
        <h1 className="mt-4 text-[22px] leading-tight font-semibold tracking-[-0.03em] text-balance">{page.title}</h1>
        {page.intro && <p className="mt-1.5 text-sm whitespace-pre-line text-muted-foreground">{page.intro}</p>}
        {notice && <div className="mt-4">{notice}</div>}
      </header>
      <div className="px-5 py-5 sm:px-7">
        {service && (
          <div className="mb-5 flex items-center gap-3">
            {back && <Button variant="outline" size="icon" onClick={back} aria-label="Back"><ArrowLeft /></Button>}
            <div className="min-w-0 text-sm">
              <div className="font-medium">{service.name}</div>
              <div className="text-muted-foreground">{slot ? `${longDate(slot)} at ${clock(slot)}` : [minutes(service.duration_minutes), service.price_label].filter(Boolean).join(" · ")}</div>
            </div>
          </div>
        )}
        {!service ? <ServiceList services={page.services} onPick={setService} />
          : !slot ? <TimePicker key={service.id} source={source} service={service} maxDays={page.max_days_ahead} notice={taken} onPick={(s) => { setTaken(""); setSlot(s); }} />
          : <DetailsForm source={source} service={service} slot={slot} onDone={setDone} onTaken={(m) => { setTaken(m); setSlot(null); }} />}
      </div>
    </PublicShell>
  );
}

function ServiceList({ services, onPick }: { services: PublicService[]; onPick: (s: PublicService) => void }) {
  if (!services.length) return <p className="py-6 text-sm text-muted-foreground">Nothing can be booked online right now. Contact the business to arrange a time.</p>;
  return (
    <div>
      <h2 className="mb-3 text-sm font-medium">What would you like to book?</h2>
      <div className="grid gap-2">
        {services.map((s) => (
          <button key={s.id} onClick={() => onPick(s)} className="group flex w-full items-center gap-4 rounded-xl border bg-card px-4 py-3.5 text-left outline-none transition hover:border-border-strong hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/40">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{s.name}</span>
              {s.description && <span className="mt-0.5 block text-[13px] text-muted-foreground">{s.description}</span>}
              <span className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="size-3.5" />{minutes(s.duration_minutes)}{s.price_label && ` · ${s.price_label}`}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground transition group-hover:text-foreground" />
          </button>
        ))}
      </div>
    </div>
  );
}

function TimePicker({ source, service, maxDays, notice, onPick }: { source: BookingSource; service: PublicService; maxDays: number; notice: string; onPick: (slot: string) => void }) {
  const [month, setMonth] = React.useState(() => startOfMonth(new Date()));
  const [loaded, setLoaded] = React.useState<{ month: Date; slots: string[] } | null>(null);
  const [error, setError] = React.useState("");
  const [picked, setPicked] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const [horizon] = React.useState(() => Date.now() + (maxDays + 1) * 86_400_000);
  const times = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    let off = false;
    source.slots(service.id, month.toISOString(), addMonths(month, 1).toISOString()).then(
      (slots) => { if (!off) { setLoaded({ month, slots }); setError(""); } },
      (e: BookingError) => { if (!off) setError(e.message); },
    );
    return () => { off = true; };
  }, [source, service.id, month, attempt]);

  const ready = loaded?.month === month;
  const byDay = new Map<string, string[]>();
  if (ready) for (const s of loaded.slots) byDay.set(dayKey(s), [...(byDay.get(dayKey(s)) ?? []), s]);
  const day = picked && byDay.has(picked) ? picked : byDay.keys().next().value ?? null;
  const go = (n: number) => { setError(""); setPicked(null); setMonth(addMonths(month, n)); };
  const first = month <= new Date();
  const last = addMonths(month, 1).getTime() > horizon;

  if (error) return <ErrorState message={error} onRetry={() => { setError(""); setAttempt((n) => n + 1); }} />;
  return (
    <div>
      {notice && <p role="alert" className="mb-4 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning">{notice}</p>}
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_220px]">
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-medium" aria-live="polite">{format(month, "MMMM yyyy")}</h2>
            <div className="flex gap-1">
              <Button variant="ghost" size="icon" disabled={first} onClick={() => go(-1)} aria-label="Previous month"><ChevronLeft /></Button>
              <Button variant="ghost" size="icon" disabled={last} onClick={() => go(1)} aria-label="Next month"><ChevronRight /></Button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground" aria-hidden>{["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => <span key={d} className="py-1">{d}</span>)}</div>
          <div className={cn("grid grid-cols-7 gap-1", !ready && "animate-pulse")}>
            {Array.from({ length: getDay(month) }, (_, i) => <span key={`x${i}`} />)}
            {Array.from({ length: getDaysInMonth(month) }, (_, i) => {
              const d = new Date(month.getFullYear(), month.getMonth(), i + 1);
              const k = dayKey(d), n = byDay.get(k)?.length ?? 0, on = k === day;
              return (
                <button key={k} disabled={!n} aria-pressed={on} aria-label={`${format(d, "EEEE, MMMM d")}, ${n ? `${n} times free` : "no free times"}`}
                  onClick={() => { setPicked(k); if (window.matchMedia("(max-width: 639px)").matches) requestAnimationFrame(() => times.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })); }}
                  className={cn("flex h-11 items-center justify-center rounded-lg text-sm tabular outline-none transition focus-visible:ring-[3px] focus-visible:ring-ring/40", n ? "bg-brand-soft font-medium text-brand hover:bg-brand/20" : "text-muted-foreground/50", on && "bg-brand text-brand-foreground hover:bg-brand")}>
                  {i + 1}
                </button>
              );
            })}
          </div>
        </div>
        <div ref={times} className="scroll-mt-4">
          {!ready ? <div className="grid gap-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-11" />)}</div>
            : !day ? <div className="text-sm text-muted-foreground"><p>No free times in {format(month, "MMMM")}.</p>{!last && <Button variant="outline" className="mt-3" onClick={() => go(1)}>See {format(addMonths(month, 1), "MMMM")}</Button>}</div>
            : <>
                <h2 className="mb-3 text-sm font-medium">{format(new Date(`${day}T12:00:00`), "EEEE, MMM d")}</h2>
                <div className="-m-1 grid max-h-[340px] grid-cols-2 gap-2 overflow-y-auto p-1 scrollbar-thin sm:grid-cols-1">
                  {byDay.get(day)!.map((s) => <Button key={s} variant="outline" className="h-11 tabular" data-no-magnet onClick={() => onPick(s)}>{clock(s)}</Button>)}
                </div>
              </>}
        </div>
      </div>
      <p className="mt-5 text-xs text-muted-foreground">Times are shown in your time zone, {zoneLabel(localZone())}.</p>
    </div>
  );
}

function DetailsForm({ source, service, slot, onDone, onTaken }: { source: BookingSource; service: PublicService; slot: string; onDone: (r: { manageUrl: string | null; booking: PublicBooking }) => void; onTaken: (message: string) => void }) {
  const [v, setV] = React.useState({ name: "", email: "", phone: "", notes: "", website: "" });
  const [error, setError] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending) return;
    if (!v.name.trim()) return setError("Enter your name.");
    setPending(true); setError("");
    try {
      onDone(await source.book({ ...v, name: v.name.trim(), email: v.email.trim(), phone: v.phone.trim(), notes: v.notes.trim(), serviceId: service.id, start: slot, timezone: localZone() }));
    } catch (err) {
      const be = err as BookingError;
      if (be.status === 409) onTaken(be.message); else setError(be.message);
      setPending(false);
    }
  };
  const row = "grid gap-1.5 text-[13px] font-medium";
  const input = "h-11 text-base font-normal sm:text-sm";
  return (
    <form onSubmit={submit} className="grid gap-4">
      <label className={row}>Name<Input className={input} required maxLength={120} autoComplete="name" value={v.name} onChange={set("name")} /></label>
      <label className={row}>Email<Input className={input} required type="email" maxLength={254} autoComplete="email" value={v.email} onChange={set("email")} /></label>
      <label className={row}><span>Phone <span className="font-normal text-muted-foreground">(optional)</span></span><Input className={input} type="tel" maxLength={40} autoComplete="tel" value={v.phone} onChange={set("phone")} /></label>
      <label className={row}><span>Anything we should know? <span className="font-normal text-muted-foreground">(optional)</span></span><Textarea className="text-base font-normal sm:text-sm" rows={3} maxLength={1000} value={v.notes} onChange={set("notes")} /></label>
      <label className="absolute -left-[9999px]" aria-hidden>Website<input tabIndex={-1} autoComplete="off" value={v.website} onChange={set("website")} /></label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="lg" variant="brand" disabled={pending}>{pending && <Spinner />}{pending ? "Booking…" : "Confirm booking"}</Button>
    </form>
  );
}
