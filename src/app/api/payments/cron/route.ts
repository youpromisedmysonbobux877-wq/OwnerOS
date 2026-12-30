import { errorResponse, json } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";
import { runReminders } from "@/lib/server/reminders";

export const maxDuration = 60;

/** Daily (vercel.json): confirms outstanding online payments, then sends late-invoice reminders. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: "CRON_SECRET isn't configured." }, 503);
  if (req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "Unauthorized" }, 401);
  try { return json(await runReminders(appOrigin(req))); } catch (e) { return errorResponse(e); }
}
