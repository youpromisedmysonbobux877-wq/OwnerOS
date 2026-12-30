import "server-only";
import { HttpError } from "../auth";

/** One connected account, as the sync engine sees it. */
export interface IntegrationRow {
  id: string;
  business_id: string;
  provider: string;
  account_key: string;
  account_label: string | null;
  account_email: string | null;
  connected_by: string | null;
  status: string;
  sync_cursor: Record<string, unknown>;
  last_synced_at: string | null;
  webhook: Record<string, unknown>;
  /** Bank accounts only: count spending as expenses. */
  import_expenses?: boolean;
}

export interface ClientRef { id: string; name: string; company: string | null; email: string | null }

export interface SyncContext {
  integration: IntegrationRow;
  token: string;
  clients: ClientRef[];
  /** Upserts deduplicated by (integration, kind, external_id) — the same item is never stored twice. */
  upsertItems(items: ItemInput[]): Promise<{ added: number; updated: number }>;
  removeItems(kind: ItemInput["kind"], externalIds: string[]): Promise<number>;
  /** After a complete re-listing: marks items of this kind that the listing didn't return as deleted. */
  removeStale(kind: ItemInput["kind"], listedSince: string, startsFrom?: string): Promise<number>;
  upsertEmails(emails: EmailInput[]): Promise<{ added: number; updated: number }>;
  /** Applies read/unread changes made in the mailbox to messages already stored. */
  setUnread(changes: Map<string, boolean>): Promise<number>;
}

export interface ItemInput {
  kind: "file" | "event" | "message";
  external_id: string;
  title: string;
  url?: string | null;
  mime_type?: string | null;
  snippet?: string | null;
  owner_name?: string | null;
  modified_at?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  attendees?: string[];
  data?: Record<string, unknown>;
  client_id?: string | null;
}

export interface EmailInput {
  external_id: string;
  thread_id: string | null;
  from_name: string;
  from_email: string;
  subject: string;
  snippet: string;
  body: string | null;
  received_at: string;
  unread: boolean;
  important: boolean;
  labels?: string[];
}

export interface SyncResult { added: number; updated: number; removed: number; cursor: Record<string, unknown>; more?: boolean }

export interface Identity { key: string; email: string | null; label: string }

export interface ReadResult { title: string; mime: string; text: string; truncated: boolean; url?: string | null }

export interface Connector {
  /** Which account was connected (so several accounts of one service can coexist). */
  identity(token: string, hint?: { realmId?: string | null }): Promise<Identity>;
  sync(ctx: SyncContext): Promise<SyncResult>;
  /** Reads one synced item's content on demand (files, sheets, chats). */
  read?(token: string, item: { external_id: string; kind: string; mime_type: string | null; title: string; url: string | null; data: Record<string, unknown> }): Promise<ReadResult>;
}

/* ---------------------------------------------------------------------------
 * HTTP with provider-aware retries
 * ------------------------------------------------------------------------- */

export class ProviderError extends HttpError {
  constructor(status: number, message: string, public readonly kind: "auth" | "permission" | "rate_limit" | "gone" | "unsupported" | "outage" | "other") { super(status, message); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const MAX_TEXT = 20_000;

/** fetch JSON with retries on 429 / 5xx (honouring Retry-After), and errors mapped to what the person can do about them.
 *  Writes are only retried on 429, where the provider refused them: after a timeout or 5xx the change may already have been made. */
export async function api<T = Record<string, unknown>>(url: string, token: string, init: RequestInit & { raw?: boolean } = {}, service = "The provider"): Promise<T> {
  const write = !!init.method && init.method !== "GET";
  const unsure = `${service} didn't confirm the change, so it may or may not have been made. Check there before trying again.`;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(init.body && !(init.headers as Record<string, string>)?.["Content-Type"] ? { "Content-Type": "application/json" } : {}), ...(init.headers as Record<string, string>) },
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      if (write) throw new ProviderError(502, unsure, "outage");
      if (attempt < 2) { await sleep(500 * 2 ** attempt); continue; }
      throw new ProviderError(502, `${service} couldn't be reached.`, "outage");
    }
    if ((res.status === 429 || (res.status >= 500 && !write)) && attempt < 3) {
      const after = Number(res.headers.get("retry-after"));
      await sleep(Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 800 * 2 ** attempt, 10_000));
      continue;
    }
    if (res.ok) {
      if (init.raw) return (await res.text()) as unknown as T;
      if (res.status === 204) return {} as T;
      return (await res.json()) as T;
    }
    const text = await res.text().catch(() => "");
    if (res.status === 401) throw new ProviderError(409, `${service} no longer accepts this connection. Reconnect it in Integrations.`, "auth");
    if (res.status === 403) throw new ProviderError(403, `${service} denied access. The account may be missing a permission OwnerOS asked for${/insufficient|scope/i.test(text) ? " (insufficient scope). Reconnect and approve every permission" : ""}.`, "permission");
    if (res.status === 404) throw new ProviderError(404, `${service} couldn't find that item. It may have been deleted or moved.`, "other");
    if (res.status === 410) throw new ProviderError(410, `${service} reset the sync position.`, "gone");
    if (res.status === 429) throw new ProviderError(429, `${service} is rate limiting requests. OwnerOS will retry later.`, "rate_limit");
    if (res.status >= 500 && write) throw new ProviderError(502, unsure, "outage");
    if (res.status >= 500) throw new ProviderError(502, `${service} is having an outage. OwnerOS will retry later.`, "outage");
    throw new ProviderError(502, `${service} returned an error (${res.status}).`, "other");
  }
}

export const truncate = (t: string, n = MAX_TEXT) => ({ text: t.length > n ? t.slice(0, n) : t, truncated: t.length > n });

export const toCsv = (rows: unknown[][], maxRows = 500) =>
  rows.slice(0, maxRows).map((r) => r.map((c) => { const v = c == null ? "" : String(c); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(",")).join("\n");

/** Spreadsheet cells are stored as typed, never run: text that would start a formula gets the apostrophe that marks it as text. */
export const plainCells = (rows: (string | number)[][]) =>
  rows.map((r) => r.map((c) => (typeof c === "string" && /^\s*[=+\-@]/.test(c) && !/^\s*[+-]?[\d.,]+%?\s*$/.test(c) ? `'${c}` : c)));

/** Very small HTML → text for email bodies. */
export const htmlToText = (html: string) => html
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
  .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
  .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();

/** Matches an email address to a client by exact email, then by company domain. */
export function matchClient(email: string | null | undefined, clients: ClientRef[]): string | null {
  if (!email) return null;
  const e = email.toLowerCase();
  const exact = clients.find((c) => c.email?.toLowerCase() === e);
  if (exact) return exact.id;
  const domain = e.split("@")[1];
  if (!domain || /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|aol|proton|protonmail)\./.test(domain)) return null;
  return clients.find((c) => c.email?.toLowerCase().endsWith(`@${domain}`))?.id ?? null;
}

const ASK = /\?|\bplease\b|\bcould you\b|\bcan you\b|\blet me know\b|\bconfirm\b|\bneed\b|\basap\b|\bdeadline\b|\bby (mon|tues|wednes|thurs|fri)day\b/i;
const NO_REPLY = /no-?reply|notifications?@|mailer-daemon|newsletter|news@|updates@|marketing@/i;

/** Heuristic, transparent classification for synced mail. Labels: needs reply, category. */
export function classifyEmail(e: { from_email: string; subject: string; snippet: string; body: string | null }, clientId: string | null) {
  const text = `${e.subject} ${e.snippet} ${e.body ?? ""}`.slice(0, 4000);
  const automated = NO_REPLY.test(e.from_email);
  const needsReply = !automated && ASK.test(text);
  const category: "client" | "financial" | "opportunity" | "internal" | "other" =
    clientId ? "client" : /invoice|payment|receipt|bill|overdue|remittance|statement/i.test(text) ? "financial" : /proposal|quote|rfp|partnership|opportunit|interested in/i.test(text) ? "opportunity" : "other";
  return { needsReply, category, automated };
}
