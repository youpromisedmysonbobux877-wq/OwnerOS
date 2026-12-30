import "server-only";
import { HttpError, type AuthContext } from "./auth";
import { getAccessTokenFor } from "./oauth";
import { CONNECTORS } from "./sync";
import { ProviderError } from "./connectors/types";

export interface ReadableIntegration { id: string; provider: string; account_label: string | null; status: string; ai_access: boolean; last_synced_at: string | null }

/**
 * Accounts whose content this person may see: the owner sees every account; anyone else only the
 * accounts they connected or that the owner shared with managers. Employees never reach this (routes require owner/manager).
 */
export async function readableIntegrations(ctx: AuthContext, purpose: "ai" | "view" = "view"): Promise<ReadableIntegration[]> {
  const { data } = await ctx.sb.from("integrations").select("id, provider, account_label, status, ai_access, connected_by, share_with_managers, last_synced_at").eq("business_id", ctx.businessId);
  return (data ?? [])
    .filter((i) => ctx.role === "owner" || i.connected_by === ctx.userId || (i.share_with_managers && ctx.role === "manager"))
    .filter((i) => purpose === "view" || i.ai_access !== false)
    .map((i) => ({ id: i.id, provider: i.provider, account_label: i.account_label, status: i.status, ai_access: i.ai_access !== false, last_synced_at: i.last_synced_at }));
}

const since = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();

export async function searchEmails(ctx: AuthContext, opts: { query?: string; days?: number; needsReplyOnly?: boolean; limit?: number }) {
  const accounts = (await readableIntegrations(ctx, "ai")).filter((i) => ["gmail", "outlook"].includes(i.provider));
  let q = ctx.sb.from("emails").select("id, provider, integration_id, from_name, from_email, subject, snippet, received_at, unread, category, action_required, needs_reply, important, client_id")
    .eq("business_id", ctx.businessId).gte("received_at", since(Math.min(opts.days ?? 14, 90))).order("received_at", { ascending: false }).limit(Math.min(opts.limit ?? 25, 50));
  // Mail from accounts this person may not read through AI is excluded; older rows without an account keep their existing visibility.
  const allowed = accounts.map((a) => a.id);
  q = allowed.length ? q.or(`integration_id.is.null,integration_id.in.(${allowed.join(",")})`) : q.is("integration_id", null);
  if (opts.needsReplyOnly) q = q.or("action_required.eq.true,needs_reply.eq.true");
  if (opts.query) {
    const s = opts.query.replace(/[%,()]/g, " ").trim();
    if (s) q = q.or(`subject.ilike.%${s}%,from_name.ilike.%${s}%,from_email.ilike.%${s}%,snippet.ilike.%${s}%`);
  }
  const { data, error } = await q;
  if (error) throw new HttpError(500, "Couldn't search email.");
  const { data: clients } = await ctx.sb.from("clients").select("id, name, company").eq("business_id", ctx.businessId);
  const cname = new Map((clients ?? []).map((c) => [c.id, c.company ? `${c.name} (${c.company})` : c.name]));
  return {
    accounts: accounts.map((a) => ({ account: a.account_label, service: a.provider, status: a.status, last_synced: a.last_synced_at })),
    note: "needs_reply is OwnerOS's flag from the message text; replies sent outside OwnerOS may not be reflected.",
    emails: (data ?? []).map((e) => ({ ...e, client: e.client_id ? cname.get(e.client_id) ?? null : null, client_id: undefined })),
  };
}

export async function listCalendar(ctx: AuthContext, from: string, to: string, opts: { clients: boolean } = { clients: true }) {
  const ids = (await readableIntegrations(ctx, "ai")).map((i) => i.id);
  const [{ data: items }, { data: internal }, { data: clients }] = await Promise.all([
    ids.length ? ctx.sb.from("integration_items").select("id, provider, integration_id, title, starts_at, ends_at, attendees, owner_name, snippet, url, data, client_id").eq("business_id", ctx.businessId).eq("kind", "event").eq("deleted", false).in("integration_id", ids).gte("starts_at", from).lte("starts_at", to).order("starts_at").limit(100) : Promise.resolve({ data: [] }),
    ctx.sb.from("events").select("id, title, start_at, end_at, client_id, location, notes").eq("business_id", ctx.businessId).gte("start_at", from).lte("start_at", to).order("start_at").limit(100),
    // Left out when the person doesn't share client records with the AI that's asking.
    opts.clients ? ctx.sb.from("clients").select("id, name, company, status, next_follow_up, notes").eq("business_id", ctx.businessId) : Promise.resolve({ data: [] }),
  ]);
  const byId = new Map((clients ?? []).map((c) => [c.id, c]));
  return {
    connected_events: (items ?? []).map((e) => ({ title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, source: e.provider, attendees: e.attendees, location: (e.data as { location?: string })?.location ?? null, description: e.snippet, client: e.client_id ? byId.get(e.client_id) ?? null : null })),
    owneros_events: (internal ?? []).map((e) => ({ title: e.title, starts_at: e.start_at, ends_at: e.end_at, location: e.location, notes: e.notes, client: e.client_id ? byId.get(e.client_id) ?? null : null })),
  };
}

export async function searchItems(ctx: AuthContext, opts: { query?: string; kind?: "file" | "message"; provider?: string; limit?: number }) {
  const ids = (await readableIntegrations(ctx, "ai")).filter((i) => !opts.provider || i.provider === opts.provider).map((i) => i.id);
  if (!ids.length) return { items: [], note: "No connected file or chat accounts are available to the assistant." };
  let q = ctx.sb.from("integration_items").select("id, provider, kind, title, mime_type, modified_at, owner_name, url, snippet, data")
    .eq("business_id", ctx.businessId).eq("deleted", false).eq("kind", opts.kind ?? "file").in("integration_id", ids).order("modified_at", { ascending: false, nullsFirst: false }).limit(Math.min(opts.limit ?? 15, 40));
  if (opts.query) {
    const s = opts.query.replace(/[%,()]/g, " ").trim();
    if (s) q = q.or(`title.ilike.%${s}%,snippet.ilike.%${s}%`);
  }
  const { data } = await q;
  return { items: (data ?? []).filter((d) => !(d.data as { folder?: boolean })?.folder).map((d) => ({ item_id: d.id, service: d.provider, kind: d.kind, name: d.title, type: d.mime_type, modified: d.modified_at, owner: d.owner_name, preview: d.snippet })) };
}

/** Reads one synced item's live content. Access is checked twice: row-level security on the item, then the account rules above. */
export async function readItem(ctx: AuthContext, itemId: string, purpose: "ai" | "view") {
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) throw new HttpError(400, "Unknown item.");
  const { data: item } = await ctx.sb.from("integration_items").select("*").eq("id", itemId).eq("business_id", ctx.businessId).maybeSingle();
  if (!item) throw new HttpError(404, "That item isn't available to you.");
  const account = (await readableIntegrations(ctx, purpose)).find((i) => i.id === item.integration_id);
  if (!account) throw new HttpError(403, purpose === "ai" ? "AI access to this account is turned off." : "You don't have access to this account.");
  const connector = CONNECTORS[item.provider];
  if (!connector?.read) throw new HttpError(415, "OwnerOS can't open this kind of item yet.");
  try {
    const token = await getAccessTokenFor(item.integration_id);
    return { ...(await connector.read(token, item)), service: item.provider, item_id: item.id };
  } catch (e) {
    if (e instanceof ProviderError || e instanceof HttpError) throw e;
    throw new HttpError(502, "Couldn't read that item from the provider.");
  }
}
