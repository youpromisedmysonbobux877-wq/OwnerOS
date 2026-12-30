import { errorResponse, json, rateLimit } from "@/lib/server/auth";
import { bookingByToken, cancelBooking, clientIp, publicBooking } from "@/lib/server/booking";
import { appOrigin } from "@/lib/server/oauth";

export const maxDuration = 60;

/** The client's own booking, reached with the private link from their confirmation. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    rateLimit(`book:manage:${clientIp(req)}`, 30, 60_000);
    return json({ booking: await publicBooking(await bookingByToken((await params).token)) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Cancels it. */
export async function DELETE(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    rateLimit(`book:manage:${clientIp(req)}`, 30, 60_000);
    const b = await bookingByToken((await params).token);
    return json({ booking: await publicBooking(await cancelBooking(b.id, "client", appOrigin(req))) });
  } catch (e) {
    return errorResponse(e);
  }
}
