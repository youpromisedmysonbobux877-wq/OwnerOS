import { requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { getAccessToken, getAccessTokenFor } from "@/lib/server/oauth";

const clean = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Saves a reply as a DRAFT in the connected mailbox. It never sends; the person reviews and sends it themselves. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { businessId?: string; emailId?: string; body?: string };
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    rateLimit(`maildraft:${ctx.userId}`, 20, 60_000);
    const text = (body.body ?? "").trim();
    if (!text || text.length > 20_000) throw new HttpError(400, "The draft is empty or too long.");
    const { data: email } = await ctx.sb.from("emails").select("*").eq("id", body.emailId ?? "").eq("business_id", ctx.businessId).maybeSingle();
    if (!email) throw new HttpError(404, "Email not found.");
    const subject = clean(email.subject?.startsWith("Re:") ? email.subject : `Re: ${email.subject ?? ""}`);

    if (email.provider === "gmail") {
      const token = email.integration_id ? await getAccessTokenFor(email.integration_id) : await getAccessToken(ctx.businessId, "gmail");
      const mime = [`To: ${clean(email.from_email)}`, `Subject: ${subject}`, "Content-Type: text/plain; charset=UTF-8", "", text].join("\r\n");
      const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/drafts", {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: { raw: Buffer.from(mime).toString("base64url"), threadId: email.thread_id ?? undefined } }),
      });
      if (!res.ok) throw new HttpError(502, "Gmail didn't accept the draft.");
    } else if (email.provider === "outlook") {
      if (!email.external_id) throw new HttpError(400, "This message can't be replied to from OwnerOS.");
      const token = email.integration_id ? await getAccessTokenFor(email.integration_id) : await getAccessToken(ctx.businessId, "outlook");
      const res = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(email.external_id)}/createReply`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ comment: text }),
      });
      if (!res.ok) throw new HttpError(502, "Outlook didn't accept the draft.");
    } else {
      throw new HttpError(409, "Connect Gmail or Outlook to save drafts to your mailbox.");
    }
    return json({ ok: true, sent: false });
  } catch (e) {
    return errorResponse(e);
  }
}
