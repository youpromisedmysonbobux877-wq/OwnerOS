import { adminClient, requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { appOrigin } from "@/lib/server/oauth";

/** Invites an employee to create their login. Managers and owners only; only owners can invite managers. */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { businessId?: string; employeeId?: string; email?: string; role?: "employee" | "manager" };
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    rateLimit(`invite:${ctx.userId}`, 20, 60 * 60_000);
    const email = (body.email ?? "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
    const role = body.role === "manager" ? "manager" : "employee";
    if (role === "manager" && ctx.role !== "owner") throw new HttpError(403, "Only the owner can invite managers.");

    // Through the user's own client, so RLS confirms they may manage this employee and invitations.
    const { data: emp } = await ctx.sb.from("employees").select("id, user_id").eq("id", body.employeeId ?? "").eq("business_id", ctx.businessId).maybeSingle();
    if (!emp) throw new HttpError(404, "Employee not found.");
    if (emp.user_id) throw new HttpError(409, "This person already has a login.");
    const { error: invErr } = await ctx.sb.from("invitations").insert({ business_id: ctx.businessId, employee_id: emp.id, email, role });
    if (invErr) throw new HttpError(500, "Couldn't create the invitation.");

    // Creating the auth user fires handle_new_user(), which turns the invitation into a membership.
    const admin = adminClient();
    const { error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: `${appOrigin(req)}/update-password`, data: { invited_to: ctx.business.name } });
    if (error) {
      if (!/already|registered|exists/i.test(error.message)) throw new HttpError(502, "The invite email couldn't be sent.");
      // Existing OwnerOS user: link them now; they'll see the business next time they sign in.
      const { data: existing } = await admin.from("profiles").select("id").ilike("email", email.replace(/[%_\\]/g, "\\$&")).maybeSingle();
      if (!existing) throw new HttpError(409, "That email already has an account we can't link automatically.");
      await admin.from("business_members").upsert({ business_id: ctx.businessId, user_id: existing.id, role, employee_id: emp.id }, { onConflict: "business_id,user_id" });
      await admin.from("employees").update({ user_id: existing.id }).eq("id", emp.id);
      await admin.from("invitations").update({ accepted_at: new Date().toISOString() }).eq("business_id", ctx.businessId).eq("employee_id", emp.id).is("accepted_at", null);
      return json({ ok: true, linked: true });
    }
    return json({ ok: true, invited: true });
  } catch (e) {
    return errorResponse(e);
  }
}
