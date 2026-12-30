import "server-only";
import { api, htmlToText, matchClient, plainCells, toCsv, truncate, ProviderError, type Connector, type EmailInput, type ItemInput, type SyncContext } from "./types";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CAL = "https://www.googleapis.com/calendar/v3";
const DRIVE = "https://www.googleapis.com/drive/v3";
const MIME_DOC = "application/vnd.google-apps.document";
const MIME_SHEET = "application/vnd.google-apps.spreadsheet";
const MIME_SLIDES = "application/vnd.google-apps.presentation";
const MIME_FOLDER = "application/vnd.google-apps.folder";

/** Runs async work with limited parallelism, to stay inside Google's per-user rate limits. */
async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]); }
  }));
  return out;
}

/* ------------------------------- Gmail ---------------------------------- */

interface GmailPart { mimeType?: string; body?: { data?: string }; parts?: GmailPart[] }
interface GmailMessage { id: string; threadId: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: GmailPart & { headers?: { name: string; value: string }[] } }

const b64 = (s?: string) => (s ? Buffer.from(s, "base64url").toString("utf8") : "");
/** First part of the given type anywhere in the MIME tree. */
function findPart(p: GmailPart | undefined, mime: string): GmailPart | undefined {
  if (!p) return undefined;
  if (p.mimeType === mime && p.body?.data) return p;
  for (const c of p.parts ?? []) { const f = findPart(c, mime); if (f) return f; }
  return undefined;
}
/** Prefers the plain-text alternative anywhere in the message; falls back to HTML converted to text. */
function bodyText(p?: GmailPart): string {
  const plain = findPart(p, "text/plain");
  if (plain) return b64(plain.body!.data);
  const html = findPart(p, "text/html");
  return html ? htmlToText(b64(html.body!.data)) : "";
}
function parseFrom(v: string) {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>/.exec(v);
  return m ? { name: m[1].trim() || m[2], email: m[2].trim().toLowerCase() } : { name: v.trim(), email: v.trim().toLowerCase() };
}

export function gmailToEmail(m: GmailMessage): EmailInput {
  const h = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
  const from = parseFrom(h("from"));
  const body = bodyText(m.payload).slice(0, 20_000);
  return {
    external_id: m.id, thread_id: m.threadId, from_name: from.name, from_email: from.email, subject: h("subject"),
    snippet: (m.snippet ?? "").slice(0, 400), body: body || null,
    received_at: new Date(Number(m.internalDate ?? Date.now())).toISOString(),
    unread: (m.labelIds ?? []).includes("UNREAD"), important: (m.labelIds ?? []).includes("IMPORTANT"), labels: m.labelIds ?? [],
  };
}

export const gmail: Connector = {
  async identity(token) {
    const p = await api<{ emailAddress: string }>(`${GMAIL}/profile`, token, {}, "Gmail");
    return { key: p.emailAddress.toLowerCase(), email: p.emailAddress, label: p.emailAddress };
  },
  async sync(ctx) {
    const c = ctx.integration.sync_cursor;
    const since = c.historyId as string | undefined;
    // First import, spread over several runs when the inbox is large. historyId is from when it started, so nothing in between is missed.
    let backfill = c.backfill as string | undefined;
    let cursor: Record<string, unknown> = {};
    let ids: string[] = [];
    const unread = new Map<string, boolean>();
    let more = false;
    let full = !since;

    if (since && !backfill) {
      const { historyId } = await api<{ historyId: string }>(`${GMAIL}/profile`, ctx.token, {}, "Gmail");
      type Change = { message: { id: string }; labelIds?: string[] };
      type History = { id?: string; messagesAdded?: Change[]; labelsAdded?: Change[]; labelsRemoved?: Change[] };
      const found = new Set<string>();
      let reached = since;
      let page: string | undefined;
      try {
        for (let n = 0; !more; n++) {
          const r = await api<{ history?: History[]; nextPageToken?: string }>(
            `${GMAIL}/history?startHistoryId=${since}&historyTypes=messageAdded&historyTypes=labelAdded&historyTypes=labelRemoved&labelId=INBOX${page ? `&pageToken=${page}` : ""}`, ctx.token, {}, "Gmail");
          for (const h of r.history ?? []) {
            // Stop at a record boundary, so the next run continues exactly where this one ended.
            if (found.size >= 200 && h.id) { more = true; break; }
            for (const a of h.messagesAdded ?? []) found.add(a.message.id);
            for (const l of h.labelsAdded ?? []) if (l.labelIds?.includes("UNREAD")) unread.set(l.message.id, true);
            for (const l of h.labelsRemoved ?? []) if (l.labelIds?.includes("UNREAD")) unread.set(l.message.id, false);
            if (h.id) reached = h.id;
          }
          if (!(page = r.nextPageToken)) break;
          if (n >= 9 && reached !== since) more = true;
        }
        ids = [...found];
        cursor = { historyId: more ? reached : historyId };
      } catch (e) {
        if (e instanceof ProviderError && (e.status === 404 || e.kind === "gone")) { full = true; more = false; unread.clear(); } // history too old: fall back to a fresh window
        else throw e;
      }
    }
    if (full || backfill) {
      const historyId = full ? (await api<{ historyId: string }>(`${GMAIL}/profile`, ctx.token, {}, "Gmail")).historyId : since;
      if (full) backfill = undefined;
      const r = await api<{ messages?: { id: string }[]; nextPageToken?: string }>(`${GMAIL}/messages?q=${encodeURIComponent("in:inbox newer_than:30d")}&maxResults=100${backfill ? `&pageToken=${backfill}` : ""}`, ctx.token, {}, "Gmail");
      ids = (r.messages ?? []).map((m) => m.id);
      more = !!r.nextPageToken;
      cursor = { historyId, ...(more ? { backfill: r.nextPageToken } : {}) };
    }

    // A message deleted since it was listed is skipped. Any other failure fails the run after saving the rest, so the cursor stays put and it's retried.
    let failed: unknown;
    const msgs = await pool([...new Set(ids)], 5, (id) => api<GmailMessage>(`${GMAIL}/messages/${id}?format=full`, ctx.token, {}, "Gmail").catch((e) => {
      if (!(e instanceof ProviderError && e.status === 404)) failed ??= e;
      return null;
    }));
    const r = await ctx.upsertEmails(msgs.filter((m): m is GmailMessage => !!m && !(m.labelIds ?? []).includes("DRAFT")).map(gmailToEmail));
    if (failed) throw failed;
    const read = unread.size ? await ctx.setUnread(unread) : 0;
    return { added: r.added, updated: r.updated + read, removed: 0, cursor, more };
  },
};

/* --------------------------- Google Calendar ---------------------------- */

interface GEvent { id: string; status?: string; summary?: string; description?: string; htmlLink?: string; location?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; attendees?: { email?: string; responseStatus?: string; self?: boolean }[]; organizer?: { email?: string; displayName?: string }; updated?: string; hangoutLink?: string }

export function googleEventToItem(e: GEvent, ctx: Pick<SyncContext, "clients">): ItemInput {
  const attendees = (e.attendees ?? []).filter((a) => !a.self && a.email).map((a) => a.email!.toLowerCase());
  const client = attendees.map((a) => matchClient(a, ctx.clients)).find(Boolean) ?? null;
  return {
    kind: "event", external_id: e.id, title: e.summary || "(No title)", url: e.htmlLink ?? null,
    snippet: (e.description ?? "").replace(/<[^>]+>/g, " ").slice(0, 500) || null, owner_name: e.organizer?.displayName ?? e.organizer?.email ?? null,
    starts_at: e.start?.dateTime ?? (e.start?.date ? `${e.start.date}T00:00:00Z` : null),
    ends_at: e.end?.dateTime ?? (e.end?.date ? `${e.end.date}T00:00:00Z` : null),
    modified_at: e.updated ?? null, attendees, client_id: client,
    data: { location: e.location ?? null, all_day: !!e.start?.date, meet: e.hangoutLink ?? null },
  };
}

export const googleCalendar: Connector = {
  async identity(token) {
    const c = await api<{ id: string; summary?: string }>(`${CAL}/calendars/primary`, token, {}, "Google Calendar");
    return { key: c.id.toLowerCase(), email: c.id, label: c.summary || c.id };
  },
  async sync(ctx) {
    const c = ctx.integration.sync_cursor;
    let syncToken = (c.syncToken as string | null) ?? undefined;
    let pageToken = (c.pageToken as string | null) ?? undefined; // set when the last run stopped partway
    // A full listing keeps the same window on every page, and remembers when it began so leftovers can be cleared at the end.
    let full = (c.full as { timeMin: string; since: string } | undefined) ?? null;
    const startFull = () => { syncToken = undefined; pageToken = undefined; full = { timeMin: new Date(Date.now() - 30 * 86400_000).toISOString(), since: new Date().toISOString() }; };
    if (!syncToken && !(full && pageToken)) startFull();
    const items: ItemInput[] = [];
    const cancelled: string[] = [];
    let next: string | undefined;
    const base = `${CAL}/calendars/primary/events?singleEvents=true&maxResults=250&showDeleted=true`;
    for (let n = 0; n < 8; n++) {
      const url = `${base}${full ? `&timeMin=${encodeURIComponent(full.timeMin)}` : `&syncToken=${encodeURIComponent(syncToken!)}`}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
      let r: { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string };
      try {
        r = await api(url, ctx.token, {}, "Google Calendar");
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "gone" && (syncToken || pageToken)) { startFull(); continue; } // token expired: full resync
        throw e;
      }
      for (const e of r.items ?? []) {
        if (e.status === "cancelled") cancelled.push(e.id);
        else items.push(googleEventToItem(e, ctx));
      }
      next = r.nextSyncToken;
      pageToken = r.nextPageToken;
      if (!pageToken) break;
    }
    const res = await ctx.upsertItems(items);
    let removed = await ctx.removeItems("event", cancelled);
    if (pageToken) return { ...res, removed, cursor: { pageToken, ...(full ? { full } : { syncToken }) }, more: true };
    const done = full as { timeMin: string; since: string } | null;
    if (done) removed += await ctx.removeStale("event", done.since, done.timeMin);
    return { ...res, removed, cursor: { syncToken: next ?? syncToken ?? null } };
  },
};

/* ----------------------------- Google Drive ----------------------------- */

interface GFile { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string; owners?: { displayName?: string }[]; trashed?: boolean; size?: string; parents?: string[] }
const FILE_FIELDS = "id,name,mimeType,modifiedTime,webViewLink,owners(displayName),trashed,size,parents";
const fileToItem = (f: GFile): ItemInput => ({
  kind: "file", external_id: f.id, title: f.name, url: f.webViewLink ?? null, mime_type: f.mimeType,
  owner_name: f.owners?.[0]?.displayName ?? null, modified_at: f.modifiedTime ?? null,
  data: { size: f.size ? Number(f.size) : null, parents: f.parents ?? [], folder: f.mimeType === MIME_FOLDER },
});

async function driveIdentity(token: string, service: string) {
  const a = await api<{ user: { displayName?: string; emailAddress: string } }>(`${DRIVE}/about?fields=user(displayName,emailAddress)`, token, {}, service);
  return { key: a.user.emailAddress.toLowerCase(), email: a.user.emailAddress, label: a.user.emailAddress };
}

/** Reads a Drive file as text: Google formats are exported, plain text files downloaded. */
async function readDriveFile(token: string, id: string, mime: string | null, title: string, url: string | null) {
  const exportAs = mime === MIME_DOC || mime === MIME_SLIDES ? "text/plain" : mime === MIME_SHEET ? "text/csv" : null;
  let text: string;
  if (exportAs) text = await api<string>(`${DRIVE}/files/${encodeURIComponent(id)}/export?mimeType=${encodeURIComponent(exportAs)}`, token, { raw: true }, "Google Drive");
  else if (mime && (/^text\//.test(mime) || /json|csv|xml|markdown/.test(mime))) text = await api<string>(`${DRIVE}/files/${encodeURIComponent(id)}?alt=media`, token, { raw: true }, "Google Drive");
  else throw new ProviderError(415, `OwnerOS can't read ${mime ?? "this file type"} yet. Google Docs, Sheets, Slides and text files are supported; save other files as a Google Doc to analyze them.`, "unsupported");
  return { title, mime: exportAs ?? mime ?? "text/plain", url, ...truncate(text) };
}

/**
 * Indexes Drive files: a full listing first (continued over several runs in large accounts), then the changes feed,
 * which also reports files that were trashed or deleted. Docs and Sheets use it limited to their own file type.
 */
function driveConnector(service: string, read: Connector["read"], mime?: string): Connector {
  return {
    identity: (token) => driveIdentity(token, service),
    async sync(ctx) {
      const c = ctx.integration.sync_cursor;
      let pageToken = c.pageToken as string | undefined;
      let list = c.list as string | undefined; // next page of an unfinished first listing
      const items: ItemInput[] = [];
      const removed: string[] = [];
      let more = false;
      if (!pageToken || list) {
        // Taken before listing starts, so changes made while it runs are picked up afterwards.
        pageToken ??= (await api<{ startPageToken: string }>(`${DRIVE}/changes/startPageToken`, ctx.token, {}, service)).startPageToken;
        const q = `trashed=false${mime ? ` and mimeType='${mime}'` : ""}`;
        for (let n = 0; n < 3; n++) {
          const r = await api<{ files?: GFile[]; nextPageToken?: string }>(`${DRIVE}/files?q=${encodeURIComponent(q)}&orderBy=${encodeURIComponent("modifiedTime desc")}&pageSize=200&fields=nextPageToken,files(${FILE_FIELDS})${list ? `&pageToken=${encodeURIComponent(list)}` : ""}`, ctx.token, {}, service);
          items.push(...(r.files ?? []).map(fileToItem));
          list = r.nextPageToken;
          if (!list) break;
        }
        more = !!list;
      } else {
        type Changes = { changes?: { fileId: string; removed?: boolean; file?: GFile }[]; nextPageToken?: string; newStartPageToken?: string };
        for (let n = 0; n < 5; n++) {
          const current: string = pageToken!;
          const r: Changes = await api<Changes>(
            `${DRIVE}/changes?pageToken=${encodeURIComponent(current)}&pageSize=200&fields=nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`, ctx.token, {}, service);
          for (const ch of r.changes ?? []) {
            if (ch.removed || !ch.file || ch.file.trashed) removed.push(ch.fileId);
            else if (!mime || ch.file.mimeType === mime) items.push(fileToItem(ch.file));
          }
          more = !r.newStartPageToken && !!r.nextPageToken;
          pageToken = r.newStartPageToken ?? r.nextPageToken ?? pageToken;
          if (!more) break;
        }
      }
      const res = await ctx.upsertItems(items);
      return { ...res, removed: await ctx.removeItems("file", removed), cursor: { pageToken, ...(list ? { list } : {}) }, more };
    },
    read,
  };
}

export const googleDrive = driveConnector("Google Drive", (token, item) => readDriveFile(token, item.external_id, item.mime_type, item.title, item.url));

interface DocsBody { content?: { paragraph?: { elements?: { textRun?: { content?: string } }[] }; table?: { tableRows?: { tableCells?: { content?: DocsBody["content"] }[] }[] } }[] }
function docsText(content: DocsBody["content"]): string {
  let out = "";
  for (const el of content ?? []) {
    if (el.paragraph) out += (el.paragraph.elements ?? []).map((e) => e.textRun?.content ?? "").join("");
    if (el.table) for (const row of el.table.tableRows ?? []) out += (row.tableCells ?? []).map((c) => docsText(c.content).trim()).join(" | ") + "\n";
  }
  return out;
}

export const googleDocs = driveConnector("Google Docs", async (token, item) => {
  const d = await api<{ title: string; body?: DocsBody }>(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(item.external_id)}`, token, {}, "Google Docs");
  return { title: d.title, mime: "text/plain", url: item.url, ...truncate(docsText(d.body?.content)) };
}, MIME_DOC);

export const googleSheets = driveConnector("Google Sheets", async (token, item) => {
  const id = encodeURIComponent(item.external_id);
  const meta = await api<{ properties?: { title?: string }; sheets?: { properties: { title: string } }[] }>(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties.title,sheets.properties.title`, token, {}, "Google Sheets");
  const tabs = (meta.sheets ?? []).slice(0, 5).map((s) => s.properties.title);
  if (!tabs.length) return { title: item.title, mime: "text/csv", url: item.url, text: "", truncated: false };
  const ranges = tabs.map((t) => `ranges=${encodeURIComponent(`'${t.replace(/'/g, "''")}'!A1:Z500`)}`).join("&");
  const v = await api<{ valueRanges?: { values?: unknown[][] }[] }>(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values:batchGet?${ranges}`, token, {}, "Google Sheets");
  const text = tabs.map((t, i) => `## Sheet: ${t}\n${toCsv(v.valueRanges?.[i]?.values ?? [])}`).join("\n\n");
  return { title: meta.properties?.title ?? item.title, mime: "text/csv", url: item.url, ...truncate(text) };
}, MIME_SHEET);

/* ------------------------- Confirmed write actions ----------------------- */

export async function googleCreateEvent(token: string, e: { title: string; start: string; end: string; description?: string; attendees?: string[]; location?: string }) {
  const body = { summary: e.title, description: e.description, location: e.location, start: { dateTime: e.start }, end: { dateTime: e.end }, attendees: (e.attendees ?? []).map((email) => ({ email })) };
  // sendUpdates=none: OwnerOS doesn't email invitations on your behalf.
  const r = await api<{ id: string; htmlLink?: string }>(`${CAL}/calendars/primary/events?sendUpdates=none`, token, { method: "POST", body: JSON.stringify(body) }, "Google Calendar");
  return { id: r.id, url: r.htmlLink ?? null };
}

export async function googleCreateDoc(token: string, d: { title: string; content: string }) {
  const doc = await api<{ documentId: string }>("https://docs.googleapis.com/v1/documents", token, { method: "POST", body: JSON.stringify({ title: d.title }) }, "Google Docs");
  if (d.content) await api(`https://docs.googleapis.com/v1/documents/${doc.documentId}:batchUpdate`, token, { method: "POST", body: JSON.stringify({ requests: [{ insertText: { location: { index: 1 }, text: d.content } }] }) }, "Google Docs");
  return { id: doc.documentId, url: `https://docs.google.com/document/d/${doc.documentId}/edit` };
}

export async function googleAppendRows(token: string, spreadsheetId: string, sheet: string | undefined, rows: (string | number)[][]) {
  const range = encodeURIComponent(sheet ? `'${sheet.replace(/'/g, "''")}'!A1` : "A1");
  const r = await api<{ updates?: { updatedRange?: string; updatedRows?: number } }>(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, token, { method: "POST", body: JSON.stringify({ values: plainCells(rows) }) }, "Google Sheets");
  return { range: r.updates?.updatedRange ?? null, rows: r.updates?.updatedRows ?? rows.length, url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit` };
}

/* ----------------------------- Push channels ----------------------------- */

/** Asks Google to notify OwnerOS when a calendar or Drive changes. Channels last up to 7 days; the daily job renews them. */
export async function googleWatch(provider: string, token: string, address: string, channelId: string, channelToken: string, cursor: Record<string, unknown>) {
  const body = { id: channelId, type: "web_hook", address, token: channelToken, expiration: String(Date.now() + 6.5 * 86400_000) };
  if (provider === "google_calendar") return api<{ resourceId: string; expiration: string }>(`${CAL}/calendars/primary/events/watch`, token, { method: "POST", body: JSON.stringify(body) }, "Google Calendar");
  if (provider === "google_drive" && cursor.pageToken) return api<{ resourceId: string; expiration: string }>(`${DRIVE}/changes/watch?pageToken=${encodeURIComponent(String(cursor.pageToken))}`, token, { method: "POST", body: JSON.stringify(body) }, "Google Drive");
  return null;
}
export async function googleStopChannel(token: string, channelId: string, resourceId: string) {
  await api(`${CAL}/channels/stop`, token, { method: "POST", body: JSON.stringify({ id: channelId, resourceId }) }, "Google").catch(() => undefined);
}
