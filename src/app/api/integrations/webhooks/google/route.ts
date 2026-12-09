import { after } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { verifySigned } from "@/lib/server/crypto";
import { runSync } from "@/lib/server/sync";

export const maxDuration = 60;

/** Google Calendar and Drive push notifications. The channel token is our signed integration id; the request only triggers a sync. */
export async function POST(req: Request) {
  const [id, mac] = (req.headers.get("x-goog-channel-token") ?? "").split(".");
  const channel = req.headers.get("x-goog-channel-id");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id) || !verifySigned(id, mac)) return new Response(null, { status: 401 });
  if (req.headers.get("x-goog-resource-state") === "sync") return new Response(null, { status: 200 }); // channel created
  const { data } = await adminClient().from("integrations").select("id, webhook, status").eq("id", id).maybeSingle();
  if (data?.status === "connected" && (data.webhook as { id?: string })?.id === channel) after(() => runSync(data.id, "webhook").then(() => undefined));
  return new Response(null, { status: 200 });
}
