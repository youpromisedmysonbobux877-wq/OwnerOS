import "server-only";
import type { LanguageModel } from "ai";
import { APICallError, RetryError } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createXai } from "@ai-sdk/xai";
import { AI_MODEL, aiConfigured } from "../ai/prompt";
import { aiProvider, estimateCost, limitCost, isAiProviderId, type AiChoice, type AiProviderId, type AiTaskId } from "../ai/providers";
import { HttpError, adminClient, type AuthContext } from "./auth";
import { decryptSecret, encryptSecret } from "./crypto";

/* ---------------------------------------------------------------------------
 * Provider adapters. Each knows how to check a key, list models, and build an
 * AI SDK model. Everything else (routing, usage, limits) is shared.
 * ------------------------------------------------------------------------- */

export interface KeyCheck { ok: true; models: { id: string; name?: string }[]; account: Record<string, string> }

interface ProviderAdapter {
  verify(apiKey: string): Promise<KeyCheck>;
  model(apiKey: string, modelId: string): LanguageModel;
}

const TIMEOUT = 15_000;

async function getJson(url: string, headers: Record<string, string>) {
  let res: Response;
  try {
    res = await fetch(url, { headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT) });
  } catch {
    throw new HttpError(502, "Couldn't reach the provider. Check your connection and try again.");
  }
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401 || res.status === 403) throw new HttpError(400, "The provider rejected this API key. Check that it's correct and active.");
  if (res.status === 429) throw new HttpError(429, "The provider is rate limiting this key. Try again in a minute.");
  if (!res.ok) throw new HttpError(502, `The provider returned an error (${res.status}). Try again shortly.`);
  return { body, headers: res.headers };
}

const ADAPTERS: Record<AiProviderId, ProviderAdapter> = {
  openai: {
    async verify(key) {
      const { body, headers } = await getJson("https://api.openai.com/v1/models", { Authorization: `Bearer ${key}` });
      const models = ((body.data as { id: string }[]) ?? [])
        .map((m) => ({ id: m.id }))
        .filter((m) => /^(gpt|o\d|chatgpt)/i.test(m.id) && !/(audio|realtime|transcribe|tts|image|search|embedding)/i.test(m.id));
      const account: Record<string, string> = {};
      const org = headers.get("openai-organization");
      if (org) account.organization = org;
      const project = headers.get("openai-project");
      if (project) account.project = project;
      return { ok: true, models, account };
    },
    model: (key, id) => createOpenAI({ apiKey: key })(id),
  },
  anthropic: {
    async verify(key) {
      const { body, headers } = await getJson("https://api.anthropic.com/v1/models?limit=100", { "x-api-key": key, "anthropic-version": "2023-06-01" });
      const models = ((body.data as { id: string; display_name?: string }[]) ?? []).map((m) => ({ id: m.id, name: m.display_name }));
      const account: Record<string, string> = {};
      const org = headers.get("anthropic-organization-id");
      if (org) account.organization = org;
      return { ok: true, models, account };
    },
    model: (key, id) => createAnthropic({ apiKey: key })(id),
  },
  xai: {
    async verify(key) {
      const { body } = await getJson("https://api.x.ai/v1/models", { Authorization: `Bearer ${key}` });
      const models = ((body.data as { id: string }[]) ?? []).map((m) => ({ id: m.id })).filter((m) => /grok/i.test(m.id) && !/(image|imagine|video)/i.test(m.id));
      const account: Record<string, string> = {};
      // The key-info endpoint reports the team and key name. Optional: older keys may not have access.
      const info = await getJson("https://api.x.ai/v1/api-key", { Authorization: `Bearer ${key}` }).catch(() => null);
      if (info?.body.team_id) account.team = String(info.body.team_id);
      if (info?.body.name) account.key_name = String(info.body.name);
      return { ok: true, models, account };
    },
    model: (key, id) => createXai({ apiKey: key })(id),
  },
};

export const verifyKey = (provider: AiProviderId, apiKey: string) => ADAPTERS[provider].verify(apiKey);

/* ---------------------------------------------------------------------------
 * Connections
 * ------------------------------------------------------------------------- */

export function checkKeyFormat(provider: AiProviderId, apiKey: string) {
  const def = aiProvider(provider)!;
  const key = apiKey.trim();
  if (!key || key.length > 400 || /\s/.test(key)) throw new HttpError(400, "Paste the API key exactly as the provider shows it.");
  if (!def.keyPattern.test(key)) throw new HttpError(400, `That doesn't look like ${/^[AEIOU]/i.test(def.keyLabel) ? "an" : "a"} ${def.keyLabel}. They start with "${def.keyPlaceholder.replace("…", "")}".`);
  return key;
}

export async function saveConnection(ctx: AuthContext, provider: AiProviderId, apiKey: string, check: KeyCheck) {
  const admin = adminClient();
  const def = aiProvider(provider)!;
  const available = check.models.map((m) => m.id);
  const known = def.models.map((m) => m.id).filter((id) => available.includes(id));
  const { data: existing } = await admin.from("ai_provider_connections").select("id, default_model").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).eq("provider", provider).maybeSingle();
  const defaultModel = existing?.default_model && available.includes(existing.default_model) ? existing.default_model : available.includes(def.defaultModel) ? def.defaultModel : known[0] ?? available[0] ?? def.defaultModel;
  const row = {
    business_id: ctx.businessId, user_id: ctx.userId, provider, status: "connected",
    key_hint: apiKey.slice(-4), account_info: check.account, models: check.models.slice(0, 200),
    default_model: defaultModel, last_verified_at: new Date().toISOString(), last_error: null, updated_at: new Date().toISOString(),
  };
  const { data: conn, error } = await admin.from("ai_provider_connections").upsert(row, { onConflict: "business_id,user_id,provider" }).select("*").single();
  if (error || !conn) throw new HttpError(500, "Couldn't save the connection.");
  const { error: e2 } = await admin.from("ai_provider_secrets").upsert({ connection_id: conn.id, business_id: ctx.businessId, api_key_encrypted: encryptSecret(apiKey) });
  if (e2) throw new HttpError(500, "Couldn't store the key securely.");
  await admin.from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, action: "connect", entity: "ai_provider", entity_id: conn.id, after: { provider, key_hint: row.key_hint } });
  return conn;
}

/** Deletes the stored key. The key itself stays valid at the provider: revoke it there to be sure it can't be used anywhere. */
export async function deleteConnection(ctx: AuthContext, provider: AiProviderId) {
  const admin = adminClient();
  const { data: conn } = await admin.from("ai_provider_connections").select("id").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).eq("provider", provider).maybeSingle();
  if (!conn) return;
  await admin.from("ai_provider_secrets").delete().eq("connection_id", conn.id);
  await admin.from("ai_provider_connections").delete().eq("id", conn.id);
  // Features that were set to use this provider go back to the default instead of failing.
  const { data: prefs } = await admin.from("ai_preferences").select("id, default_provider, task_providers").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).maybeSingle();
  if (prefs) {
    const tasks = Object.fromEntries(Object.entries((prefs.task_providers ?? {}) as Record<string, string>).filter(([, p]) => p !== provider));
    await admin.from("ai_preferences").update({ default_provider: prefs.default_provider === provider ? "owneros" : prefs.default_provider, task_providers: tasks, updated_at: new Date().toISOString() }).eq("id", prefs.id);
  }
  await admin.from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, action: "disconnect", entity: "ai_provider", entity_id: conn.id, before: { provider } });
}

async function loadKey(ctx: AuthContext, provider: AiProviderId) {
  const admin = adminClient();
  const { data: conn } = await admin.from("ai_provider_connections").select("*").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).eq("provider", provider).maybeSingle();
  const name = aiProvider(provider)!.product;
  if (!conn) throw new HttpError(409, `${name} isn't connected. Add your API key in Integrations → AI providers.`);
  if (conn.status === "invalid") throw new HttpError(409, `Your ${name} key was rejected last time. Update it in Integrations → AI providers.`);
  const { data: secret } = await admin.from("ai_provider_secrets").select("api_key_encrypted").eq("connection_id", conn.id).maybeSingle();
  if (!secret) throw new HttpError(409, `Your ${name} connection needs its key again. Reconnect it in Integrations → AI providers.`);
  return { conn, key: decryptSecret(secret.api_key_encrypted) };
}

/* ---------------------------------------------------------------------------
 * Routing: which provider and model handles a request
 * ------------------------------------------------------------------------- */

export interface ResolvedModel {
  choice: AiChoice;
  model: LanguageModel;
  modelId: string;
  /** true when data leaves OwnerOS for a provider the person connected. */
  external: boolean;
  connectionId: string | null;
  monthlyLimitUsd: number | null;
}

export async function loadPreferences(ctx: AuthContext) {
  const { data } = await ctx.sb.from("ai_preferences").select("*").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).maybeSingle();
  return data as { default_provider: string; task_providers: Record<string, string>; shared_data: Record<string, boolean> } | null;
}

/** Picks the provider: an explicit choice wins, then the per-task preference, then the default, then OwnerOS AI. */
export async function resolveModel(ctx: AuthContext, opts: { provider?: string | null; model?: string | null; task: AiTaskId }): Promise<ResolvedModel> {
  let choice = (opts.provider ?? "").trim();
  if (!choice) {
    const prefs = await loadPreferences(ctx).catch(() => null);
    choice = prefs?.task_providers?.[opts.task] || prefs?.default_provider || "owneros";
  }
  if (choice === "owneros") {
    if (!aiConfigured()) throw new HttpError(503, "The AI model isn't configured on the server yet.");
    return { choice: "owneros", model: AI_MODEL, modelId: AI_MODEL, external: false, connectionId: null, monthlyLimitUsd: null };
  }
  if (!isAiProviderId(choice)) throw new HttpError(400, "Unknown AI provider.");
  const { conn, key } = await loadKey(ctx, choice);
  const models = (conn.models as { id: string }[]) ?? [];
  let modelId = (opts.model ?? "").trim() || conn.default_model || aiProvider(choice)!.defaultModel;
  if (models.length && !models.some((m) => m.id === modelId)) {
    if (opts.model) throw new HttpError(400, `Your ${aiProvider(choice)!.product} key doesn't have access to ${modelId}.`);
    modelId = conn.default_model ?? models[0].id;
  }
  return { choice, model: ADAPTERS[choice].model(key, modelId), modelId, external: true, connectionId: conn.id, monthlyLimitUsd: conn.monthly_limit_usd != null ? Number(conn.monthly_limit_usd) : null };
}

/* ---------------------------------------------------------------------------
 * Usage and spending limits
 * ------------------------------------------------------------------------- */

const monthStart = () => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(); };

/** This month's estimated spend with one provider. Models without a published price count at the provider's highest listed price, so a limit still holds. */
export async function monthSpend(ctx: AuthContext, provider: string) {
  const total = { cost: 0, tokens: 0 };
  const size = 1000; // the API returns at most 1,000 rows per request
  for (let from = 0; ; from += size) {
    const { data, error } = await adminClient().from("ai_usage").select("cost_usd, input_tokens, output_tokens").eq("business_id", ctx.businessId).eq("user_id", ctx.userId).eq("provider", provider)
      .gte("created_at", monthStart()).order("created_at").order("id").range(from, from + size - 1);
    if (error) throw new HttpError(500, "Couldn't check your monthly spending limit. Try again in a moment.");
    for (const r of data ?? []) {
      total.cost += r.cost_usd != null ? Number(r.cost_usd) : limitCost(provider, r.input_tokens, r.output_tokens);
      total.tokens += r.input_tokens + r.output_tokens;
    }
    if ((data?.length ?? 0) < size) return total;
  }
}

/** Blocks the request when this month's estimated spend has reached the limit the person set. */
export async function enforceLimit(ctx: AuthContext, r: ResolvedModel) {
  if (!r.external || r.monthlyLimitUsd == null) return;
  const { cost } = await monthSpend(ctx, r.choice);
  if (cost >= r.monthlyLimitUsd) {
    await recordUsage(ctx, r, "chat", { inputTokens: 0, outputTokens: 0 }, "blocked", "Monthly limit reached");
    throw new HttpError(402, `You've reached the $${r.monthlyLimitUsd.toFixed(2)} monthly limit you set for ${aiProvider(r.choice)!.product}. Raise it in Integrations → AI providers, or switch provider.`);
  }
}

export async function recordUsage(ctx: AuthContext, r: Pick<ResolvedModel, "choice" | "modelId">, feature: string, usage: { inputTokens?: number; outputTokens?: number }, status: "ok" | "error" | "blocked" = "ok", error?: string) {
  const input = usage.inputTokens ?? 0;
  const output = usage.outputTokens ?? 0;
  await adminClient().from("ai_usage").insert({
    business_id: ctx.businessId, user_id: ctx.userId, provider: r.choice, model: r.modelId, feature,
    input_tokens: input, output_tokens: output, cost_usd: estimateCost(r.choice, r.modelId, input, output),
    status, error: error?.slice(0, 300) ?? null,
  }).then(() => undefined, () => undefined); // usage logging never breaks a reply
}

/* ---------------------------------------------------------------------------
 * Errors: turn provider failures into messages people can act on
 * ------------------------------------------------------------------------- */

export function describeProviderError(e: unknown, choice: AiChoice): { status: number; message: string; invalidKey: boolean } {
  const name = choice === "owneros" ? "OwnerOS AI" : aiProvider(choice)!.product;
  if (e instanceof HttpError) return { status: e.status, message: e.message, invalidKey: false };
  const inner = RetryError.isInstance(e) ? e.lastError : e;
  if (APICallError.isInstance(inner)) {
    const s = inner.statusCode ?? 0;
    if (s === 403) return { status: 403, message: `Your ${name} key isn't allowed to use that model or feature. Pick another model, or change the key's permissions at ${name}.`, invalidKey: false };
    if (s === 401) return { status: 400, message: `${name} rejected the API key. It may have been revoked. Update it in Integrations → AI providers.`, invalidKey: true };
    if (s === 404) return { status: 400, message: `${name} doesn't offer that model to this key. Pick another model.`, invalidKey: false };
    if (s === 429) return { status: 429, message: `${name} is rate limiting your key, or its credit has run out. Try again shortly or check your ${name} billing.`, invalidKey: false };
    if (s === 400) return { status: 400, message: `${name} couldn't process this request (${(inner.message || "bad request").slice(0, 160)}).`, invalidKey: false };
    if (s >= 500) return { status: 502, message: `${name} is having trouble right now. Try again in a moment or switch provider.`, invalidKey: false };
  }
  return { status: 502, message: `${name} didn't respond. Try again or switch provider.`, invalidKey: false };
}

export async function markInvalid(ctx: AuthContext, r: ResolvedModel, message: string) {
  if (!r.connectionId) return;
  await adminClient().from("ai_provider_connections").update({ status: "invalid", last_error: message, updated_at: new Date().toISOString() }).eq("id", r.connectionId);
}
