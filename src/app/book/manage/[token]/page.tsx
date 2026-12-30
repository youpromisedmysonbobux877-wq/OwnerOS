import type { Metadata } from "next";
import { ManageBooking } from "@/components/booking/pages";

// The address holds the client's private link, so keep it out of search engines and referrer headers.
export const metadata: Metadata = { title: "Your booking", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ManageBookingPage({ params }: { params: Promise<{ token: string }> }) {
  return <ManageBooking token={(await params).token} />;
}
