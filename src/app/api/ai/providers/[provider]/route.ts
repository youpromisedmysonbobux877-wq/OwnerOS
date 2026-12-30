import { requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { checkKeyFormat, deleteConnection, saveConnection, verifyKey } from "@/lib/server/ai-providers";
import { adminClient } from "@/lib/server/auth";
import { aiProvider, isAiProviderId } from "@/lib/ai/providers";

/** Each person connects their own provider keys. Owners and managers (the roles that use OwnerOS AI). */
async function setup(req: Request, params: Promise<{ provider: string }>) {
  const { provider } = await params;
  if (!isAiProviderId(provider)) throw new HttpError(404, "Unknown AI provider.");
  const ctx = await requireMember(req, null, ["owner", "manager"]);
  if (!process.env.TOKEN_ENCRYPTION_KEY || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw Object.assign(new HttpError(412, "AI provider connections aren't configured on the server yet."), { missing: ["TOKEN_ENCRYPTION_KEY", "SUPABASE_SERVICE_ROLE_KEY"].filter((k) => !process.env[k]) });
  }
  return { provider, ctx };
}
const fail = (e: unknown) => (e instanceof HttpError && (e as HttpError & { missing?: string[] }).missing ? json({ error: e.message, missing: (e as HttpError & { missing?: string[] }).missing }, e.status) : errorResponse(e));

/** Connect or replace a key: checks it with the provider first, then stores it encrypted. The key never comes back to the browser. */
export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider, ctx } = await setup(req, params);
    rateLimit(`aikey:${ctx.userId}`, 10, 60_000);
    const body = (await req.json().catch(() => ({}))) as { apiKey?: string };
    const key = checkKeyFormat(provider as never, body.apiKey ?? "");
    const check = await verifyKey(provider as never, key);
    const conn = await saveConnection(ctx, provider as never, key, check);
    return json({ ok: true, connection: conn });
  } catch (e) {
    return fail(e);
  }
}

/** Re-check the stored key and refresh the model list. */
export async function PUT(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider, ctx } = await setup(req, params);
    rateLimit(`aikey:${ctx.userId}`, 10, 60_000);
    const admin = adminClient();
    const { data: conn } = await admin.from("ai_provider_connections").select("id").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).eq("provider", provider).maybeSingle();
    if (!conn) throw new HttpError(404, `${aiProvider(provider)!.product} isn't connected.`);
    const { data: secret } = await admin.from("ai_provider_secrets").select("api_key_encrypted").eq("connection_id", conn.id).maybeSingle();
    if (!secret) throw new HttpError(409, "Add the key again to reconnect.");
    const { decryptSecret } = await import("@/lib/server/crypto");
    const key = decryptSecret(secret.api_key_encrypted);
    try {
      const check = await verifyKey(provider as never, key);
      return json({ ok: true, connection: await saveConnection(ctx, provider as never, key, check) });
    } catch (e) {
      const message = e instanceof HttpError ? e.message : "Couldn't check the key.";
      if (e instanceof HttpError && e.status === 400) await admin.from("ai_provider_connections").update({ status: "invalid", last_error: message, updated_at: new Date().toISOString() }).eq("id", conn.id);
      throw e;
    }
  } catch (e) {
    return fail(e);
  }
}

/** Preferred model and monthly spending limit. */
export async function PATCH(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider, ctx } = await setup(req, params);
    const body = (await req.json().catch(() => ({}))) as { default_model?: string; monthly_limit_usd?: number | null };
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const admin = adminClient();
    const { data: conn } = await admin.from("ai_provider_connections").select("id, models").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).eq("provider", provider).maybeSingle();
    if (!conn) throw new HttpError(404, `${aiProvider(provider)!.product} isn't connected.`);
    if (body.default_model !== undefined) {
      const models = (conn.models as { id: string }[]) ?? [];
      if (models.length && !models.some((m) => m.id === body.default_model)) throw new HttpError(400, "That model isn't available to this key.");
      patch.default_model = body.default_model;
    }
    if (body.monthly_limit_usd !== undefined) {
      const v = body.monthly_limit_usd;
      if (v !== null && (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100_000)) throw new HttpError(400, "Enter a monthly limit between $0 and $100,000, or leave it empty for no limit.");
      patch.monthly_limit_usd = v;
    }
    const { data, error } = await admin.from("ai_provider_connections").update(patch).eq("id", conn.id).select("*").single();
    if (error) throw new HttpError(500, "Couldn't save the settings.");
    return json({ ok: true, connection: data });
  } catch (e) {
    return fail(e);
  }
}

/** Disconnect: deletes the stored key. */
export async function DELETE(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  try {
    const { provider, ctx } = await setup(req, params);
    await deleteConnection(ctx, provider as never);
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
