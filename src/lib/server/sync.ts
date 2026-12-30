import "server-only";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { adminClient } from "./auth";
import { signValue } from "./crypto";
import { appOrigin, getAccessTokenFor, markExpired, ReconnectRequired } from "./oauth";
import { ProviderError, classifyEmail, matchClient, type ClientRef, type Connector, type EmailInput, type IntegrationRow, type ItemInput, type SyncContext, type SyncResult } from "./connectors/types";
import { gmail, googleCalendar, googleDocs, googleDrive, googleSheets, googleStopChannel, googleWatch } from "./connectors/google";
import { pullPlaid } from "./connectors/plaid";
import { pullQuickbooks, quickbooksIdentity } from "./connectors/quickbooks";
import { pullXero, xeroIdentity } from "./connectors/xero";
import { applyAccounting, applyBank } from "./finance-sync";
import { excel, graphSubscribe, graphUnsubscribe, microsoftCalendar, onedrive, outlook, teams } from "./connectors/microsoft";

const quickbooks: Connector = {
  identity: (token, hint) => quickbooksIdentity(token, hint?.realmId),
  async sync({ integration, token }) {
    const { batch, cursor } = await pullQuickbooks(token, integration.account_key, integration.sync_cursor ?? {});
    return { ...(await applyAccounting(adminClient(), integration, batch)), cursor };
  },
};
const xero: Connector = {
  identity: xeroIdentity,
  async sync({ integration, token }) {
    const { batch, cursor } = await pullXero(token, integration.account_key, integration.sync_cursor ?? {});
    return { ...(await applyAccounting(adminClient(), integration, batch)), cursor };
  },
};
/** Banks connect through Plaid's own window (api/integrations/bank), which already knows which bank it is. */
const plaid: Connector = {
  identity: async () => { throw new ProviderError(400, "Banks connect through Plaid's own window.", "unsupported"); },
  async sync({ integration, token }) {
    const pull = await pullPlaid(token, integration.sync_cursor ?? {});
    return { ...(await applyBank(adminClient(), integration, pull)), cursor: { cursor: pull.cursor } };
  },
};

/** Every service OwnerOS can actually sync. Connectors not listed here connect securely but import nothing yet. */
export const CONNECTORS: Record<string, Connector> = {
  gmail, google_calendar: googleCalendar, google_drive: googleDrive, google_docs: googleDocs, google_sheets: googleSheets,
  outlook, microsoft_calendar: microsoftCalendar, onedrive, excel, teams, quickbooks, xero, plaid,
};

export type SyncTrigger = "initial" | "scheduled" | "manual" | "webhook" | "retry";
export interface SyncOutcome { status: "success" | "error" | "skipped"; added?: number; updated?: number; removed?: number; error?: string; more?: boolean }

const LOCK_MS = 5 * 60_000;
const chunk = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

function contextFor(integration: IntegrationRow, token: string, clients: ClientRef[]): SyncContext {
  const admin = adminClient();
  const now = () => new Date().toISOString();
  return {
    integration, token, clients,
    async upsertItems(items: ItemInput[]) {
      let added = 0, updated = 0;
      const unique = [...new Map(items.map((i) => [`${i.kind}:${i.external_id}`, i])).values()];
      for (const part of chunk(unique, 200)) {
        const kinds = [...new Set(part.map((p) => p.kind))];
        const { data: existing } = await admin.from("integration_items").select("kind, external_id, client_id")
          .eq("integration_id", integration.id).in("kind", kinds).in("external_id", part.map((p) => p.external_id));
        const known = new Map((existing ?? []).map((e) => [`${e.kind}:${e.external_id}`, e.client_id as string | null]));
        const rows = part.map((i) => {
          const k = `${i.kind}:${i.external_id}`;
          known.has(k) ? updated++ : added++;
          return {
            business_id: integration.business_id, integration_id: integration.id, provider: integration.provider,
            kind: i.kind, external_id: i.external_id, title: i.title.slice(0, 500), url: i.url ?? null, mime_type: i.mime_type ?? null,
            snippet: i.snippet ?? null, owner_name: i.owner_name ?? null, modified_at: i.modified_at ?? null, starts_at: i.starts_at ?? null,
            ends_at: i.ends_at ?? null, attendees: i.attendees ?? [], data: i.data ?? {}, deleted: false, updated_at: now(),
            // A link someone set by hand is never overwritten by the automatic match.
            client_id: known.get(k) ?? i.client_id ?? null,
          };
        });
        const { error } = await admin.from("integration_items").upsert(rows, { onConflict: "integration_id,kind,external_id" });
        if (error) throw new Error(`Couldn't store synced items: ${error.message}`);
      }
      return { added, updated };
    },
    async removeItems(kind, ids) {
      if (!ids.length) return 0;
      let n = 0;
      for (const part of chunk(ids, 200)) {
        const { data } = await admin.from("integration_items").update({ deleted: true, updated_at: now() }).eq("integration_id", integration.id).eq("kind", kind).in("external_id", part).select("id");
        n += data?.length ?? 0;
      }
      return n;
    },
    async removeStale(kind, listedSince, startsFrom) {
      let q = admin.from("integration_items").update({ deleted: true, updated_at: now() }).eq("integration_id", integration.id).eq("kind", kind).eq("deleted", false).lt("updated_at", listedSince);
      if (startsFrom) q = q.gte("starts_at", startsFrom);
      const { data, error } = await q.select("id");
      if (error) throw new Error(`Couldn't clear deleted items: ${error.message}`);
      return data?.length ?? 0;
    },
    async setUnread(changes) {
      let n = 0;
      for (const unread of [true, false]) {
        for (const part of chunk([...changes].filter(([, v]) => v === unread).map(([id]) => id), 100)) {
          const { data, error } = await admin.from("emails").update({ unread }).eq("integration_id", integration.id).neq("unread", unread).in("external_id", part).select("id");
          if (error) throw new Error(`Couldn't update read state: ${error.message}`);
          n += data?.length ?? 0;
        }
      }
      return n;
    },
    async upsertEmails(emails: EmailInput[]) {
      let added = 0, updated = 0;
      const unique = [...new Map(emails.map((e) => [e.external_id, e])).values()];
      for (const part of chunk(unique, 100)) {
        const { data: existing } = await admin.from("emails").select("id, external_id, unread").eq("business_id", integration.business_id).eq("provider", integration.provider).in("external_id", part.map((e) => e.external_id));
        const known = new Map((existing ?? []).map((e) => [e.external_id as string, e]));
        const fresh = part.filter((e) => !known.has(e.external_id)).map((e) => {
          const clientId = matchClient(e.from_email, clients);
          const c = classifyEmail(e, clientId);
          return {
            business_id: integration.business_id, provider: integration.provider, integration_id: integration.id,
            thread_id: e.thread_id, external_id: e.external_id, from_name: e.from_name.slice(0, 200), from_email: e.from_email.slice(0, 320),
            subject: e.subject.slice(0, 500), snippet: e.snippet, body: e.body, received_at: e.received_at, unread: e.unread,
            category: c.category, needs_reply: c.needsReply, action_required: c.needsReply && e.unread,
            important: e.important || (!!clientId && c.needsReply), client_id: clientId, source: "connected",
          };
        });
        if (fresh.length) {
          const { error } = await admin.from("emails").upsert(fresh, { onConflict: "business_id,provider,external_id", ignoreDuplicates: true });
          if (error) throw new Error(`Couldn't store synced email: ${error.message}`);
          added += fresh.length;
        }
        // Existing messages: only read state changes. Categories and follow-up flags people set stay as they are.
        for (const e of part) {
          const k = known.get(e.external_id);
          if (k && k.unread !== e.unread) { await admin.from("emails").update({ unread: e.unread }).eq("id", k.id); updated++; }
        }
      }
      return { added, updated };
    },
  };
}

/** How long one run keeps fetching while the provider has more. The rest continues on the next run. */
const RUN_BUDGET_MS = 20_000;

/** Syncs one connected account. Safe to call concurrently: a lock skips overlapping runs. Never throws. */
export async function runSync(integrationId: string, trigger: SyncTrigger, origin?: string): Promise<SyncOutcome> {
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("*").eq("id", integrationId).maybeSingle();
  if (!integ) return { status: "skipped", error: "Not found" };
  const connector = CONNECTORS[integ.provider];
  if (!connector || integ.status !== "connected") return { status: "skipped" };

  const staleLock = new Date(Date.now() - LOCK_MS).toISOString();
  const { data: locked } = await admin.from("integrations").update({ sync_status: "running", sync_started_at: new Date().toISOString() })
    .eq("id", integ.id).or(`sync_status.neq.running,sync_started_at.lt.${staleLock}`).select("id");
  if (!locked?.length) return { status: "skipped", error: "A sync is already running." };

  // Runs cut off before they could finish (the server stopped) would otherwise show as running forever.
  await admin.from("integration_sync_runs").update({ status: "error", error: "Interrupted before it finished.", finished_at: new Date().toISOString() }).eq("integration_id", integ.id).eq("status", "running");
  const { data: run } = await admin.from("integration_sync_runs").insert({ business_id: integ.business_id, integration_id: integ.id, trigger }).select("id").single();
  const finishRun = (patch: Record<string, unknown>) => run ? admin.from("integration_sync_runs").update({ ...patch, finished_at: new Date().toISOString() }).eq("id", run.id) : Promise.resolve();

  try {
    const token = await getAccessTokenFor(integ.id);
    const { data: clients } = await admin.from("clients").select("id, name, company, email").eq("business_id", integ.business_id).limit(5000);
    const started = Date.now();
    const result: SyncResult = { added: 0, updated: 0, removed: 0, cursor: (integ as IntegrationRow).sync_cursor };
    do {
      const r = await connector.sync(contextFor({ ...(integ as IntegrationRow), sync_cursor: result.cursor }, token, (clients ?? []) as ClientRef[]));
      result.added += r.added; result.updated += r.updated; result.removed += r.removed;
      result.cursor = r.cursor; result.more = r.more;
      // Saved after every round, so progress survives if a later round fails.
      const { error } = await admin.from("integrations").update({ sync_cursor: r.cursor }).eq("id", integ.id);
      if (error) throw new Error(`Couldn't save the sync position: ${error.message}`);
    } while (result.more && Date.now() - started < RUN_BUDGET_MS);
    await admin.from("integrations").update({
      last_synced_at: new Date().toISOString(), sync_status: "idle", last_error: null, last_error_at: null, updated_at: new Date().toISOString(),
    }).eq("id", integ.id);
    await finishRun({ status: "success", items_added: result.added, items_updated: result.updated, items_removed: result.removed });
    if (origin && trigger !== "webhook") await ensureWebhook({ ...(integ as IntegrationRow), sync_cursor: result.cursor }, token, origin).catch((e) => console.warn("webhook setup skipped:", (e as Error).message));
    return { status: "success", added: result.added, updated: result.updated, removed: result.removed, more: result.more };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Sync failed.";
    const authFailure = e instanceof ReconnectRequired || (e instanceof ProviderError && e.kind === "auth");
    if (authFailure) await markExpired(integ.id, message);
    else await admin.from("integrations").update({ sync_status: "error", last_error: message.slice(0, 500), last_error_at: new Date().toISOString() }).eq("id", integ.id);
    await finishRun({ status: "error", error: message.slice(0, 500) });
    if (!(e instanceof ProviderError) && !(e instanceof ReconnectRequired)) console.error("sync error", integ.provider, e);
    return { status: "error", error: message };
  }
}

/** Syncs the business's accounts that haven't synced recently (used when someone opens a page or asks the AI). */
export async function syncStale(businessId: string, maxAgeMs: number, budgetMs: number, origin?: string, onlyIds?: string[], providers = Object.keys(CONNECTORS)) {
  const admin = adminClient();
  const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
  let q = admin.from("integrations").select("id, provider, last_synced_at").eq("business_id", businessId).eq("status", "connected").in("provider", providers)
    .or(`last_synced_at.is.null,last_synced_at.lt.${cutoff}`);
  if (onlyIds?.length) q = q.in("id", onlyIds);
  const { data } = await q;
  const deadline = Date.now() + budgetMs;
  const outcomes: Record<string, SyncOutcome> = {};
  await Promise.all((data ?? []).map(async (i) => {
    const timer = new Promise<SyncOutcome>((r) => setTimeout(() => r({ status: "skipped", error: "Still syncing in the background." }), Math.max(0, deadline - Date.now())));
    const run = runSync(i.id, i.last_synced_at ? "scheduled" : "initial", origin);
    // Keeps the server alive until the sync finishes, even when the response goes out first.
    try { after(() => run.then(() => undefined)); } catch { /* not inside a request */ }
    outcomes[i.id] = await Promise.race([run, timer]);
  }));
  return outcomes;
}

/* ---------------------------------------------------------------------------
 * Push notifications (webhooks). Only on a public HTTPS deployment; polling covers the rest.
 * ------------------------------------------------------------------------- */

export function webhookBase(origin: string) {
  return /^https:\/\//.test(origin) && process.env.INTEGRATION_WEBHOOKS !== "off" ? origin : null;
}

export async function ensureWebhook(integ: IntegrationRow, token: string, origin: string) {
  const base = webhookBase(origin);
  if (!base) return;
  const hook = integ.webhook as { type?: string; id?: string; resourceId?: string; expires?: string };
  if (hook.expires && new Date(hook.expires).getTime() - Date.now() > 48 * 3600_000) return; // still valid for 2+ days
  const admin = adminClient();
  const secret = `${integ.id}.${signValue(integ.id)}`;
  if (["outlook", "microsoft_calendar", "onedrive"].includes(integ.provider)) {
    if (hook.id) await graphUnsubscribe(token, hook.id);
    const sub = await graphSubscribe(integ.provider, token, `${base}/api/integrations/webhooks/microsoft`, secret);
    if (sub) await admin.from("integrations").update({ webhook: { type: "graph", id: sub.id, expires: sub.expirationDateTime } }).eq("id", integ.id);
  } else if (["google_calendar", "google_drive"].includes(integ.provider)) {
    if (hook.id && hook.resourceId) await googleStopChannel(token, hook.id, hook.resourceId);
    const channelId = randomUUID();
    const ch = await googleWatch(integ.provider, token, `${base}/api/integrations/webhooks/google`, channelId, secret, integ.sync_cursor);
    if (ch) await admin.from("integrations").update({ webhook: { type: "google", id: channelId, resourceId: ch.resourceId, expires: new Date(Number(ch.expiration)).toISOString() } }).eq("id", integ.id);
  }
}

export async function removeWebhook(integrationId: string) {
  const admin = adminClient();
  const { data: integ } = await admin.from("integrations").select("id, provider, webhook").eq("id", integrationId).maybeSingle();
  const hook = (integ?.webhook ?? {}) as { type?: string; id?: string; resourceId?: string };
  if (!integ || !hook.id) return;
  try {
    const token = await getAccessTokenFor(integ.id);
    if (hook.type === "graph") await graphUnsubscribe(token, hook.id);
    if (hook.type === "google" && hook.resourceId) await googleStopChannel(token, hook.id, hook.resourceId);
  } catch { /* the token may already be gone; subscriptions expire on their own */ }
  await admin.from("integrations").update({ webhook: {} }).eq("id", integrationId);
}

/** Daily scheduled job: sync everything due, retry failures, renew webhooks. */
export async function runScheduled(origin: string, budgetMs = 50_000) {
  const admin = adminClient();
  const cutoff = new Date(Date.now() - 30 * 60_000).toISOString();
  const { data } = await admin.from("integrations").select("id, last_synced_at, sync_status").eq("status", "connected").in("provider", Object.keys(CONNECTORS))
    .or(`last_synced_at.is.null,last_synced_at.lt.${cutoff},sync_status.eq.error`).order("last_synced_at", { ascending: true, nullsFirst: true }).limit(40);
  const deadline = Date.now() + budgetMs;
  const results: { id: string; status: string }[] = [];
  for (const i of data ?? []) {
    if (Date.now() > deadline) break;
    const r = await runSync(i.id, i.sync_status === "error" ? "retry" : "scheduled", origin);
    results.push({ id: i.id, status: r.status });
  }
  return results;
}

export { appOrigin };
