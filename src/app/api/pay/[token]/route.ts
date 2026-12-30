import { rateLimit } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";
import { startCheckout } from "@/lib/server/payments";

export const maxDuration = 30;

/** The public "Pay" button (a plain form, so it works without JavaScript). Sends the client to Stripe Checkout. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const back = (q = "") => new Response(null, { status: 303, headers: { Location: `${appOrigin(req)}/pay/${encodeURIComponent(token)}${q}` } });
  try {
    rateLimit(`pay:${token}`, 20, 10 * 60_000);
    const r = await startCheckout(token, appOrigin(req));
    return "url" in r ? new Response(null, { status: 303, headers: { Location: r.url } }) : back();
  } catch (e) {
    console.error("checkout failed", (e as Error).message);
    return back("?problem=1");
  }
}
