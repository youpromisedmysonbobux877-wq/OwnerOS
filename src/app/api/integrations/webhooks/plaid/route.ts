import { after } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { verifyPlaidWebhook } from "@/lib/server/connectors/plaid";
import { markExpired } from "@/lib/server/oauth";
import { runSync } from "@/lib/server/sync";

export const maxDuration = 60;

/** Plaid notifications: new transactions, or a bank that needs signing in to again. Signed by Plaid; the body only says which bank to look at. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > 100_000 || !(await verifyPlaidWebhook(raw, req.headers.get("plaid-verification")))) return new Response(null, { status: 401 });
  const e = JSON.parse(raw) as { webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string } | null };
  if (!e.item_id) return new Response(null, { status: 200 });
  const { data: integ } = await adminClient().from("integrations").select("id, status").eq("provider", "plaid").eq("account_key", e.item_id).maybeSingle();
  if (!integ || integ.status === "disconnected") return new Response(null, { status: 200 });

  if (e.webhook_type === "TRANSACTIONS" && e.webhook_code === "SYNC_UPDATES_AVAILABLE") after(() => runSync(integ.id, "webhook").then(() => undefined));
  if (e.webhook_type === "ITEM") {
    if (e.webhook_code === "USER_PERMISSION_REVOKED" || (e.webhook_code === "ERROR" && e.error?.error_code === "ITEM_LOGIN_REQUIRED")) await markExpired(integ.id, "Your bank needs you to sign in again. Reconnect it to keep syncing.");
    if (e.webhook_code === "LOGIN_REPAIRED") {
      await adminClient().from("integrations").update({ status: "connected", sync_status: "idle", last_error: null, last_error_at: null }).eq("id", integ.id);
      after(() => runSync(integ.id, "webhook").then(() => undefined));
    }
  }
  return new Response(null, { status: 200 });
}
