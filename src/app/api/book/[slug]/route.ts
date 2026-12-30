import { z } from "zod";
import { isTimezone } from "@/lib/booking";
import { errorResponse, HttpError, json, rateLimit } from "@/lib/server/auth";
import { clientIp, createBooking, openPage, publicBooking, publicPage } from "@/lib/server/booking";
import { appOrigin } from "@/lib/server/oauth";

export const maxDuration = 60;

/** Public: a booking page's own details and services. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    rateLimit(`book:view:${clientIp(req)}`, 60, 60_000);
    return json(publicPage(await openPage((await params).slug)));
  } catch (e) {
    return errorResponse(e);
  }
}

const clean = (max: number) => z.string().trim().max(max).transform((s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ""));
const Body = z.object({
  serviceId: z.string().uuid(), start: z.string().datetime({ offset: true }),
  name: clean(120).refine((s) => s.length > 0), email: z.string().trim().max(254).email(),
  phone: clean(40).optional(), notes: clean(1000).optional(),
  timezone: z.string().max(64).refine(isTimezone), website: z.string().max(200).optional(),
});

/** Public: books a time. */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    rateLimit(`book:create:${clientIp(req)}`, 6, 10 * 60_000);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Check your name, email and the time you picked.");
    // "website" is a hidden field people never see. Only bots fill it in.
    if (parsed.data.website) throw new HttpError(400, "That booking couldn't be made.");
    const booking = await createBooking(await openPage((await params).slug), parsed.data, appOrigin(req));
    return json({ token: booking.manage_token, booking: await publicBooking(booking) }, 201);
  } catch (e) {
    return errorResponse(e);
  }
}
