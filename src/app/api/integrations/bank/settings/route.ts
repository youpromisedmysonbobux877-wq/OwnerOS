import { z } from "zod";
import { adminClient, requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { bankIntegration } from "@/lib/server/bank";
import { ACCOUNTING, rebuildBankExpenses } from "@/lib/server/finance-sync";

export const maxDuration = 60;

const Body = z.union([
  z.object({ integrationId: z.string().uuid(), countExpenses: z.boolean() }),
  z.object({ transactionId: z.string().uuid(), isExpense: z.boolean() }),
]);

/** What counts as an expense: a whole bank connection, or one transaction. Owner only. */
export async function POST(req: Request) {
  try {
    const parsed = Body.safeParse(await req.json().catch(() => ({})));
    const ctx = await requireMember(req, null, ["owner"]);
    rateLimit(`bank:${ctx.userId}`, 60, 60_000);
    if (!parsed.success) throw new HttpError(400, "Nothing to change.");
    const admin = adminClient();
    if ("transactionId" in parsed.data) {
      const { data: t } = await admin.from("bank_transactions").select("id, integration_id").eq("id", parsed.data.transactionId).eq("business_id", ctx.businessId).maybeSingle();
      if (!t) throw new HttpError(404, "Transaction not found.");
      const integ = await bankIntegration(ctx, t.integration_id);
      if (!integ.import_expenses) throw new HttpError(409, "Spending from this bank isn't being counted. Turn that on first.");
      const { error } = await admin.from("bank_transactions").update({ expense_override: parsed.data.isExpense ? "include" : "exclude" }).eq("id", t.id);
      if (error) throw new HttpError(500, "Couldn't save that.");
      await rebuildBankExpenses(admin, integ, t.id);
      return json({ ok: true });
    }
    const integ = await bankIntegration(ctx, parsed.data.integrationId);
    if (parsed.data.countExpenses) {
      const { data: books } = await admin.from("integrations").select("account_label").eq("business_id", ctx.businessId).in("provider", ACCOUNTING).in("status", ["connected", "expired"]).limit(1);
      if (books?.length) throw new HttpError(409, `Expenses already come from ${books[0].account_label ?? "your accounting service"}. Counting bank spending too would double them.`);
    }
    const { error } = await admin.from("integrations").update({ import_expenses: parsed.data.countExpenses }).eq("id", integ.id);
    if (error) throw new HttpError(500, "Couldn't save that.");
    await rebuildBankExpenses(admin, { ...integ, import_expenses: parsed.data.countExpenses });
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
