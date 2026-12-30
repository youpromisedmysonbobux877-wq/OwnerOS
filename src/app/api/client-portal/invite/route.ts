import { errorResponse, HttpError, json, rateLimit, requireMember } from "@/lib/server/auth";
import { emailConfigured, renderEmail, sendEmail } from "@/lib/server/email";
import { appOrigin } from "@/lib/server/oauth";

/**
 * Invites someone to a client's portal. Owner only (checked here and again in the database).
 * The link is returned so the owner can also send it themselves. It is not a login: accepting it
 * needs a confirmed sign-in with the invited address.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { businessId?: string; clientId?: string; email?: string };
    const ctx = await requireMember(req, body.businessId, ["owner"]);
    rateLimit(`portal-invite:${ctx.userId}`, 30, 60 * 60_000);
    const email = (body.email ?? "").trim().toLowerCase();
    const { data: client } = await ctx.sb.from("clients").select("id").eq("id", body.clientId ?? "").eq("business_id", ctx.businessId).maybeSingle();
    if (!client) throw new HttpError(404, "Client not found.");
    const { data: token, error } = await ctx.sb.rpc("client_portal_invite", { p_client: client.id, p_email: email });
    if (error) throw new HttpError(400, error.message);

    const link = `${appOrigin(req)}/client/accept?invite=${token}`;
    let emailed = false;
    let emailError: string | null = null;
    if (emailConfigured()) {
      try {
        const name = ctx.business.name;
        await sendEmail({
          to: email,
          subject: `${name} invited you to your client portal`,
          fromName: name,
          replyTo: ctx.email ?? undefined,
          ...renderEmail({
            businessName: name,
            heading: "Your client portal is ready",
            paragraphs: [`${name} set up a private portal for you. You can view invoices, approve quotes, share files and send messages there.`],
            button: { label: "Open your portal", url: link },
            footer: `The link works for 14 days and only for ${email}. If you weren't expecting this, you can ignore it.`,
          }),
        });
        emailed = true;
      } catch (e) {
        emailError = e instanceof HttpError ? e.message : "The email couldn't be sent.";
      }
    }
    return json({ link, emailed, emailError });
  } catch (e) {
    return errorResponse(e);
  }
}
