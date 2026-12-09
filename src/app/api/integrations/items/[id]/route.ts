import { requireMember, errorResponse, json, rateLimit } from "@/lib/server/auth";
import { readItem } from "@/lib/server/connected-data";

export const maxDuration = 30;

/** Preview of one synced file or chat, read live from the provider. Access follows the account's sharing rules. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const ctx = await requireMember(req, null, ["owner", "manager"]);
    rateLimit(`preview:${ctx.userId}`, 30, 60_000);
    const r = await readItem(ctx, id, "view");
    return json({ ...r, text: r.text.slice(0, 8000), truncated: r.truncated || r.text.length > 8000 });
  } catch (e) {
    return errorResponse(e);
  }
}
