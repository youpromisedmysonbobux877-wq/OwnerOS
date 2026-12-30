import { json } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";
import { runScheduled } from "@/lib/server/sync";

export const maxDuration = 60;

/** Scheduled sync (vercel.json cron). Vercel sends "Authorization: Bearer $CRON_SECRET"; anything else is refused. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: "CRON_SECRET isn't configured." }, 503);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "Unauthorized" }, 401);
  return json({ results: await runScheduled(appOrigin(req)) });
}
