import { z } from "zod";
import { errorResponse, HttpError, json, rateLimit, requireMember } from "@/lib/server/auth";
import { cancelBooking, pushToCalendar, removeFromCalendar } from "@/lib/server/booking";
import { appOrigin } from "@/lib/server/oauth";
import type { Booking } from "@/lib/types";

export const maxDuration = 60;

const Body = z.object({ action: z.enum(["cancel", "retry"]) });

/** Owner and managers: cancel a booking, or retry a calendar update that failed. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const raw = await req.json().catch(() => ({}));
    const ctx = await requireMember(req, (raw as { businessId?: string }).businessId, ["owner", "manager"]);
    rateLimit(`bookings:${ctx.userId}`, 30, 60_000);
    const body = Body.safeParse(raw);
    if (!body.success) throw new HttpError(400, "Unknown action.");
    // Read as the signed-in person, so row-level security decides whether this booking is theirs.
    const { data } = await ctx.sb.from("bookings").select("*").eq("id", (await params).id).eq("business_id", ctx.businessId).maybeSingle();
    if (!data) throw new HttpError(404, "Booking not found.");
    const b = data as Booking;
    if (body.data.action === "cancel") return json({ booking: await cancelBooking(b.id, "business", appOrigin(req)) });
    if (b.calendar_status !== "error" && b.calendar_status !== "pending") throw new HttpError(409, "This booking's calendar is already up to date.");
    return json({ booking: b.status === "confirmed" ? await pushToCalendar(b, appOrigin(req)) : await removeFromCalendar(b) });
  } catch (e) {
    return errorResponse(e);
  }
}
