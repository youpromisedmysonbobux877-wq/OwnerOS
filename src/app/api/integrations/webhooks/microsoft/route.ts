import { after } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { verifySigned } from "@/lib/server/crypto";
import { runSync } from "@/lib/server/sync";

export const maxDuration = 60;

/**
 * Microsoft Graph change notifications for Outlook, Microsoft Calendar and OneDrive.
 * Validation requests echo the token; notifications are trusted only with our signed clientState, and only trigger a sync
 * (the notification body itself is never used as data).
 */
export async function POST(req: Request) {
  const validation = new URL(req.url).searchParams.get("validationToken");
  if (validation) return new Response(validation, { status: 200, headers: { "Content-Type": "text/plain" } });
  const body = (await req.json().catch(() => ({}))) as { value?: { subscriptionId?: string; clientState?: string }[] };
  const ids = new Set<string>();
  for (const n of body.value ?? []) {
    const [id, mac] = (n.clientState ?? "").split(".");
    if (id && /^[0-9a-f-]{36}$/i.test(id) && verifySigned(id, mac)) ids.add(id);
  }
  if (ids.size) {
    const { data } = await adminClient().from("integrations").select("id, webhook").in("id", [...ids]).eq("status", "connected");
    for (const i of data ?? []) after(() => runSync(i.id, "webhook").then(() => undefined));
  }
  return new Response(null, { status: 202 });
}
