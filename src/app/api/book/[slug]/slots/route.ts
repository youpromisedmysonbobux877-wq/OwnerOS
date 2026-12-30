import { errorResponse, HttpError, json, rateLimit } from "@/lib/server/auth";
import { clientIp, freeSlots, openPage } from "@/lib/server/booking";

export const maxDuration = 60;

/** Public: free start times for one service. Says nothing about why other times are taken. */
export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  try {
    rateLimit(`book:slots:${clientIp(req)}`, 60, 60_000);
    const q = new URL(req.url).searchParams;
    const from = Date.parse(q.get("from") ?? ""), to = Date.parse(q.get("to") ?? "");
    if (!(to > from) || to - from > 45 * 86_400_000) throw new HttpError(400, "Pick a month to see its free times.");
    const open = await openPage((await params).slug);
    const service = open.services.find((s) => s.id === q.get("service"));
    if (!service) throw new HttpError(404, "That service isn't available any more.");
    return json({ slots: (await freeSlots(open, service, from, to)).map((t) => new Date(t).toISOString()) });
  } catch (e) {
    return errorResponse(e);
  }
}
