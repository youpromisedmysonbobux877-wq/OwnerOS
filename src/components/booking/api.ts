/** What the public booking screens need. Two sources: the server for real pages, this browser for the demo. */
export interface PublicService { id: string; name: string; description: string | null; duration_minutes: number; price_label: string | null }
export interface PublicBookingPage {
  title: string;
  intro: string | null;
  timezone: string;
  max_days_ahead: number;
  business: { name: string; logo_url: string | null; website: string | null };
  services: PublicService[];
}
export interface PublicBooking {
  id: string;
  service_name: string;
  name: string;
  start_at: string;
  end_at: string;
  location: string | null;
  timezone: string;
  status: "confirmed" | "cancelled";
  confirmation: "invitation" | "email" | null;
  slug: string | null;
  business: { name: string; logo_url: string | null; website: string | null };
}
export interface BookingInput { serviceId: string; start: string; name: string; email: string; phone: string; notes: string; timezone: string; website: string }
export interface BookingSource {
  page(): Promise<PublicBookingPage>;
  slots(serviceId: string, from: string, to: string): Promise<string[]>;
  book(input: BookingInput): Promise<{ manageUrl: string | null; booking: PublicBooking }>;
}

export class BookingError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function bookingFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { cache: "no-store", ...init, headers: { "Content-Type": "application/json" } });
  } catch {
    throw new BookingError("Couldn't connect. Check your internet connection and try again.", 0);
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new BookingError(body.error ?? "Something went wrong. Try again.", res.status);
  return body;
}

export function serverSource(slug: string): BookingSource {
  const base = `/api/book/${encodeURIComponent(slug)}`;
  return {
    page: () => bookingFetch(base),
    slots: async (serviceId, from, to) => (await bookingFetch<{ slots: string[] }>(`${base}/slots?${new URLSearchParams({ service: serviceId, from, to })}`)).slots,
    book: async (input) => {
      const r = await bookingFetch<{ token: string; booking: PublicBooking }>(base, { method: "POST", body: JSON.stringify(input) });
      return { manageUrl: `/book/manage/${r.token}`, booking: r.booking };
    },
  };
}
