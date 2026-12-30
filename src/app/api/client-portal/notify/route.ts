import { errorResponse, HttpError, json, rateLimit, requireMember } from "@/lib/server/auth";
import { emailConfigured, renderEmail, sendEmail } from "@/lib/server/email";
import { appOrigin } from "@/lib/server/oauth";
import type { ClientFile, ClientMessage, Quote } from "@/lib/types";

const TABLES = { quote: "quotes", message: "client_messages", file: "client_files" } as const;

/**
 * Emails a client that something new is in their portal. The caller only names a record: the recipients and the
 * wording come from the database, read as the signed-in user, so this can't be used to email anyone else.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { businessId?: string; kind?: string; id?: string };
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    rateLimit(`portal-notify:${ctx.userId}`, 120, 60 * 60_000);
    const kind = body.kind as keyof typeof TABLES;
    if (!Object.hasOwn(TABLES, kind)) throw new HttpError(400, "Unknown notification.");
    const { data: row } = await ctx.sb.from(TABLES[kind]).select("*").eq("id", body.id ?? "").eq("business_id", ctx.businessId).maybeSingle();
    if (!row || (kind !== "quote" && row.from_client) || (kind === "quote" && row.status !== "sent")) throw new HttpError(404, "Nothing to send.");

    const { data: people } = await ctx.sb.from("client_portal_users").select("id, email").eq("business_id", ctx.businessId).eq("client_id", row.client_id).eq("status", "active");
    if (!people?.length) return json({ emailed: 0, reason: "no_access" });
    if (!emailConfigured()) return json({ emailed: 0, reason: "not_configured" });

    if (kind === "message") {
      // One email per burst: skip if the client was already emailed about an unread message in the last 15 minutes.
      const since = new Date(new Date(row.created_at).getTime() - 15 * 60_000).toISOString();
      const { count } = await ctx.sb.from("client_messages").select("id", { count: "exact", head: true })
        .eq("client_id", row.client_id).eq("from_client", false).is("read_at", null).gte("created_at", since).lt("created_at", row.created_at);
      if (count) return json({ emailed: 0, reason: "recent" });
    }

    const name = ctx.business.name;
    const content = {
      quote: () => { const q = row as Quote; return { subject: `Quote ${q.number} from ${name}`, heading: `Quote ${q.number}: ${q.title}`, paragraphs: [`${name} sent you a quote. You can review it and approve or decline it in your portal.`], label: "Review the quote", key: `${q.id}-${q.revision}` }; },
      message: () => { const m = row as ClientMessage; return { subject: `New message from ${name}`, heading: `${m.author_name || name} sent you a message`, paragraphs: [m.body.length > 600 ? `${m.body.slice(0, 600)}…` : m.body], label: "Reply in your portal", key: m.id }; },
      file: () => { const f = row as ClientFile; return { subject: `${name} shared a file with you`, heading: "A new file is in your portal", paragraphs: [f.name], label: "Open your portal", key: f.id }; },
    }[kind]();
    const results = await Promise.allSettled(people.map((p) => sendEmail({
      to: p.email, subject: content.subject, fromName: name, idempotencyKey: `portal-${kind}-${content.key}-${p.id}`,
      ...renderEmail({ businessName: name, heading: content.heading, paragraphs: content.paragraphs, button: { label: content.label, url: `${appOrigin(req)}/client` }, footer: `You get this because you have access to ${name}'s client portal.` }),
    })));
    const emailed = results.filter((r) => r.status === "fulfilled").length;
    return json({ emailed, ...(emailed < people.length ? { reason: "failed" } : {}) });
  } catch (e) {
    return errorResponse(e);
  }
}
