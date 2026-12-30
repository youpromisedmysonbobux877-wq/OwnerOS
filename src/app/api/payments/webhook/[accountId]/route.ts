import { errorResponse, json } from "@/lib/server/auth";
import { handleWebhook } from "@/lib/server/payments";

export const maxDuration = 30;

/** Stripe calls this when a payment changes. Only events signed with this account's secret are accepted; an error makes Stripe retry. */
export async function POST(req: Request, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    await handleWebhook((await params).accountId, await req.text(), req.headers.get("stripe-signature"));
    return json({ received: true });
  } catch (e) { return errorResponse(e); }
}
