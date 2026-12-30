import { errorResponse, HttpError, json, rateLimit, requireMember } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";
import { sendInvoice } from "@/lib/server/reminders";

/** Emails the invoice to its client. Owner only, and only when the owner presses Send. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireMember(req, null, ["owner"]);
    rateLimit(`invoice-send:${ctx.userId}`, 60, 60 * 60_000);
    const { id } = await params;
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Invoice not found.");
    return json(await sendInvoice(ctx.businessId, id, ctx.business, ctx.email, appOrigin(req)));
  } catch (e) { return errorResponse(e); }
}
