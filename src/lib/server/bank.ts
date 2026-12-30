import "server-only";
import { after } from "next/server";
import { adminClient, HttpError, type AuthContext } from "./auth";
import { plaid, plaidAccounts } from "./connectors/plaid";
import { ACCOUNTING } from "./finance-sync";
import { saveTokens, storedAccessToken } from "./oauth";
import { runSync, webhookBase } from "./sync";

/** The owner's bank connection, or 404. Bank data is owner-only even when other accounts are shared with managers. */
export async function bankIntegration(ctx: AuthContext, id: string | undefined) {
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(400, "Unknown bank connection.");
  const { data } = await adminClient().from("integrations").select("*").eq("id", id).eq("business_id", ctx.businessId).eq("provider", "plaid").maybeSingle();
  if (!data) throw new HttpError(404, "Bank connection not found.");
  return data;
}

/** Short-lived token that opens Plaid's window: to add a bank, or (with an existing connection) to sign in to it again. */
export async function createLinkToken(ctx: AuthContext, origin: string, reconnectId?: string) {
  const common = {
    client_name: "OwnerOS", language: "en", user: { client_user_id: ctx.businessId },
    country_codes: (process.env.PLAID_COUNTRY_CODES || "US").split(",").map((c) => c.trim().toUpperCase()).filter(Boolean),
  };
  if (reconnectId) {
    const integ = await bankIntegration(ctx, reconnectId);
    const token = await storedAccessToken(integ.id);
    if (integ.status === "disconnected" || !token) throw new HttpError(409, "That bank was disconnected. Connect it again as a new bank.");
    return (await plaid<{ link_token: string }>("/link/token/create", { ...common, access_token: token })).link_token;
  }
  const hook = webhookBase(origin);
  return (await plaid<{ link_token: string }>("/link/token/create", {
    ...common, products: ["transactions"], transactions: { days_requested: 730 }, ...(hook ? { webhook: `${hook}/api/integrations/webhooks/plaid` } : {}),
  })).link_token;
}

const sameAccounts = (a: { name: string; mask: string | null }[], b: { name: string; mask: string | null }[]) => b.some((x) => a.some((y) => y.name === x.name && y.mask === x.mask));

/** Turns Plaid's one-time token into a stored connection, then starts the first sync. */
export async function connectBank(ctx: AuthContext, origin: string, publicToken: string, bankName: string) {
  const admin = adminClient();
  const { access_token, item_id } = await plaid<{ access_token: string; item_id: string }>("/item/public_token/exchange", { public_token: publicToken });
  try {
    const accounts = await plaidAccounts(access_token);
    const institution = accounts[0]?.institution_id;
    const { data: stored } = institution ? await admin.from("bank_accounts").select("integration_id, name, mask, integrations(status)").eq("business_id", ctx.businessId).eq("institution_id", institution) : { data: [] };
    const matches = ((stored ?? []) as unknown as { integration_id: string; name: string; mask: string | null; integrations: { status: string } | null }[]).filter((s) => sameAccounts(accounts, [s]));
    if (matches.some((m) => m.integrations?.status !== "disconnected")) throw new HttpError(409, `${bankName} is already connected. To fix or change it, use Reconnect on that bank.`);
    const { data: books } = await admin.from("integrations").select("id").eq("business_id", ctx.businessId).in("provider", ACCOUNTING).in("status", ["connected", "expired"]).limit(1);
    const row = {
      business_id: ctx.businessId, provider: "plaid", status: "connected", scopes: ["transactions", "balance"], account_label: bankName, account_key: item_id, connected_by: ctx.userId,
      share_with_managers: false, import_expenses: !books?.length, sync_cursor: {}, last_error: null, last_error_at: null, sync_status: "idle", updated_at: new Date().toISOString(),
    };
    // A bank that was disconnected before picks up where it left off instead of appearing twice.
    const again = matches[0]?.integration_id;
    const { data: integ, error } = again
      ? await admin.from("integrations").update(row).eq("id", again).select("id").single()
      : await admin.from("integrations").insert(row).select("id").single();
    if (error || !integ) throw new HttpError(500, "Couldn't save the bank connection.");
    await saveTokens(integ.id, ctx.businessId, { access_token });
    await admin.from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, action: "connect", entity: "integration", entity_id: integ.id, after: { provider: "plaid", account: bankName } });
    after(() => runSync(integ.id, "initial", origin).then(() => undefined));
    return { id: integ.id as string, countsExpenses: row.import_expenses };
  } catch (e) {
    // Nothing was kept here, so don't leave access open at the bank either.
    await plaid("/item/remove", { access_token }).catch(() => undefined);
    throw e;
  }
}
