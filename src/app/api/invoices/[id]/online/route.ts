import { errorResponse, HttpError, json, requireMember } from "@/lib/server/auth";
import { missingEmailEnv } from "@/lib/server/email";
import { appOrigin } from "@/lib/server/oauth";
import { missingPaymentEnv, payUrl } from "@/lib/server/payments";

/** What the owner needs next to one invoice: its pay link (null when it can't be paid online) and the emails sent about it. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireMember(req, null, ["owner"]);
    const { id } = await params;
    const { data: inv } = /^[0-9a-f-]{36}$/i.test(id) ? await ctx.sb.from("invoices").select("id").eq("id", id).eq("business_id", ctx.businessId).maybeSingle() : { data: null };
    if (!inv) throw new HttpError(404, "Invoice not found.");
    if (missingPaymentEnv().length) return json({ url: null, emails: [], emailReady: false });
    const { data: emails } = await ctx.sb.from("invoice_emails").select("id, kind, step, to_email, status, error, sent_at, created_at").eq("invoice_id", id).order("created_at", { ascending: false }).limit(20);
    return json({ url: await payUrl(id, appOrigin(req)), emails: emails ?? [], emailReady: missingEmailEnv().length === 0 });
  } catch (e) { return errorResponse(e); }
}
