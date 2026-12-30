"use client";
import * as React from "react";
import Link from "next/link";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/app/primitives";
import { useSession } from "@/lib/session";
import { BookingError, bookingFetch, serverSource, type PublicBooking } from "./api";
import { demoSource } from "./demo";
import { PublicBookingFlow } from "./public-booking";
import { AddToCalendar, BookingDetails, BusinessMark, PublicShell } from "./public-shell";

export function BookingBySlug({ slug }: { slug: string }) {
  const source = React.useMemo(() => serverSource(slug), [slug]);
  return <PublicBookingFlow source={source} />;
}

/** /book/demo: what clients see, over the demo workspace in this browser. */
export function DemoBooking() {
  const { status, mode, role, store, business, employeeId, startDemo } = useSession();
  const ready = status === "ready" && mode === "demo" && role === "owner" && store && business;
  const source = React.useMemo(() => (ready ? demoSource(store, business, employeeId) : null), [ready, store, business, employeeId]);
  if (source) return (
    <PublicBookingFlow source={source} notice={
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-warning-soft px-3 py-2 text-[12.5px] text-warning">
        <FlaskConical className="size-3.5" /><span>Demo page. Bookings are saved only in this browser.</span><Link href="/booking" className="font-semibold underline underline-offset-2">Back to OwnerOS</Link>
      </p>} />
  );
  return (
    <PublicShell><div className="p-7">
      {status === "loading" ? <Skeleton className="h-24" /> : <>
        <h1 className="text-lg font-semibold tracking-[-0.02em]">Try a sample booking page</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">This opens the demo workspace, with a fictional business and sample data.</p>
        <Button className="mt-4" onClick={() => startDemo("owner")}>Open the demo</Button>
      </>}
    </div></PublicShell>
  );
}

export function ManageBooking({ token }: { token: string }) {
  const path = `/api/book/manage/${encodeURIComponent(token)}`;
  const [b, setB] = React.useState<PublicBooking | null>(null);
  const [error, setError] = React.useState<BookingError | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [now] = React.useState(() => Date.now());
  const load = React.useCallback(() => bookingFetch<{ booking: PublicBooking }>(path).then((r) => { setB(r.booking); setError(null); }, setError), [path]);
  React.useEffect(() => { void load(); }, [load]);
  const cancel = async () => {
    setBusy(true);
    try { setB((await bookingFetch<{ booking: PublicBooking }>(path, { method: "DELETE" })).booking); setError(null); } catch (e) { setError(e as BookingError); } finally { setBusy(false); }
  };
  const upcoming = b && Date.parse(b.start_at) > now;
  return (
    <PublicShell><div className="p-6 sm:p-8">
      {!b ? (error ? (error.status === 404
        ? <><h1 className="text-lg font-semibold tracking-[-0.02em]">We couldn&apos;t find that booking</h1><p className="mt-1.5 text-sm text-muted-foreground">Check that you opened the whole link from your confirmation.</p></>
        : <ErrorState message={error.message} onRetry={load} />) : <div className="grid gap-3"><Skeleton className="h-8 w-40" /><Skeleton className="h-20" /></div>) : <>
        <BusinessMark business={b.business} />
        <h1 className="mt-5 mb-4 text-[22px] font-semibold tracking-[-0.03em]">{b.status === "cancelled" ? "This booking is cancelled" : upcoming ? "Your booking" : "Your past booking"}</h1>
        <BookingDetails b={b} />
        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error.message}</p>}
        <div className="mt-6 flex flex-wrap gap-2">
          {b.status === "confirmed" && upcoming && <>
            <AddToCalendar b={b} />
            <ConfirmDialog trigger={<Button variant="ghost" className="text-destructive" disabled={busy}>{busy ? "Cancelling…" : "Cancel booking"}</Button>} title="Cancel this booking?" description="The time becomes free for someone else." confirmLabel="Cancel booking" destructive onConfirm={cancel} />
          </>}
          {(b.status === "cancelled" || !upcoming) && b.slug && <Button asChild><Link href={`/book/${b.slug}`}>Book another time</Link></Button>}
        </div>
      </>}
    </div></PublicShell>
  );
}
