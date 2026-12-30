import { json } from "@/lib/server/auth";
import { emailConfigured } from "@/lib/server/email";
import { appOrigin } from "@/lib/server/oauth";
import { runWeeklySummaries } from "@/lib/server/weekly-summary";

export const maxDuration = 60;

/** Daily check (vercel.json cron). Vercel sends "Authorization: Bearer $CRON_SECRET"; anything else is refused. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: "CRON_SECRET isn't configured." }, 503);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "Unauthorized" }, 401);
  if (!emailConfigured()) return json({ error: "Email sending isn't configured." }, 503);
  try {
    return json(await runWeeklySummaries(appOrigin(req)));
  } catch (e) {
    console.error("weekly summary run failed", e);
    return json({ error: "The weekly summary run failed." }, 500);
  }
}
