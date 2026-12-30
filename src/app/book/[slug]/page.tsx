import type { Metadata } from "next";
import { BookingBySlug, DemoBooking } from "@/components/booking/pages";

export const metadata: Metadata = { title: "Book a time" };

export default async function BookPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return slug === "demo" ? <DemoBooking /> : <BookingBySlug slug={slug} />;
}
