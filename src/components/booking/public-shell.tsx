"use client";
import * as React from "react";
import { CalendarPlus, Clock, MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { bookingIcs } from "@/lib/booking";
import { cn, downloadFile } from "@/lib/utils";
import type { PublicBooking } from "./api";

export function PublicShell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  return (
    <main className="relative flex min-h-svh flex-col items-center px-4 py-8 sm:py-14">
      <div className={cn("surface glass relative w-full animate-rise rounded-2xl border", wide ? "max-w-3xl" : "max-w-lg")}>{children}</div>
      <p className="mt-6 text-xs text-muted-foreground">Scheduling by OwnerOS</p>
    </main>
  );
}

export function BusinessMark({ business }: { business: { name: string; logo_url: string | null } }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      {business.logo_url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={business.logo_url} alt="" className="size-8 shrink-0 rounded-lg object-cover ring-1 ring-border" />
        : <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">{business.name[0]}</span>}
      <span className="truncate text-sm font-semibold">{business.name}</span>
    </div>
  );
}

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export const zoneLabel = (tz: string) => {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
  return name ?? tz.replace(/_/g, " ");
};
export const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export function BookingDetails({ b }: { b: PublicBooking }) {
  const title = `${b.service_name} with ${b.business.name}`;
  return (
    <div className={cn("grid gap-2.5 text-sm", b.status === "cancelled" && "text-muted-foreground line-through")}>
      <div className="font-medium">{title}</div>
      <div className="flex gap-2"><Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span>{longDate(b.start_at)}<br />{clock(b.start_at)} to {clock(b.end_at)}, {zoneLabel(localZone())}</span></div>
      {b.location && <div className="flex gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 break-words">{/^https:\/\/\S+$/.test(b.location) ? <a href={b.location} target="_blank" rel="noopener noreferrer" className="text-brand underline-offset-4 hover:underline">{b.location}</a> : b.location}</span></div>}
    </div>
  );
}

export function AddToCalendar({ b }: { b: PublicBooking }) {
  return (
    <Button variant="outline" onClick={() => downloadFile("booking.ics", bookingIcs({ id: b.id, title: `${b.service_name} with ${b.business.name}`, start_at: b.start_at, end_at: b.end_at, location: b.location }), "text/calendar;charset=utf-8")}>
      <CalendarPlus /> Add to my calendar
    </Button>
  );
}
