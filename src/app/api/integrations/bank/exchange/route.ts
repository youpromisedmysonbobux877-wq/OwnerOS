import { after } from "next/server";
import { z } from "zod";
import { adminClient, requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { bankIntegration, connectBank } from "@/lib/server/bank";
import { appOrigin } from "@/lib/server/oauth";
import { runSync } from "@/lib/server/sync";

export const maxDuration = 60;

const Body = z.union([
  z.object({ publicToken: z.string().min(10).max(300), bankName: z.string().max(120).optional() }),
  z.object({ reconnected: z.string().uuid() }),
]);

/** Called when Plaid's window finishes: stores a new bank, or marks a repaired one as working again. Owner only. */
export async function POST(req: Request) {
  try {
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    const ctx = await requireMember(req, null, ["owner"]);
    rateLimit(`connect:${ctx.userId}`, 10, 60_000);
    if (!parsed.success) throw new HttpError(400, "The bank connection didn't finish. Try again.");
    const origin = appOrigin(req);
    if ("reconnected" in parsed.data) {
      const integ = await bankIntegration(ctx, parsed.data.reconnected);
      if (integ.status === "disconnected") throw new HttpError(409, "That bank was disconnected. Connect it again.");
      await adminClient().from("integrations").update({ status: "connected", sync_status: "idle", last_error: null, last_error_at: null }).eq("id", integ.id);
      after(() => runSync(integ.id, "retry", origin).then(() => undefined));
      return json({ ok: true, id: integ.id });
    }
    return json({ ok: true, ...(await connectBank(ctx, origin, parsed.data.publicToken, parsed.data.bankName?.trim() || "Bank")) });
  } catch (e) {
    return errorResponse(e);
  }
}
