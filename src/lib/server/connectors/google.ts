import "server-only";
import { api, htmlToText, matchClient, toCsv, truncate, ProviderError, type Connector, type EmailInput, type ItemInput, type SyncContext } from "./types";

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
    const profile = await api<{ historyId: string }>(`${GMAIL}/profile`, ctx.token, {}, "Gmail");
    let ids: string[] = [];
    const since = ctx.integration.sync_cursor.historyId as string | undefined;
    let full = !since;
    if (since) {
      try {
        let page: string | undefined;
        for (let n = 0; n < 5; n++) {
          const r = await api<{ history?: { messagesAdded?: { message: { id: string; labelIds?: string[] } }[] }[]; nextPageToken?: string }>(
            `${GMAIL}/history?startHistoryId=${since}&historyTypes=messageAdded&labelId=INBOX${page ? `&pageToken=${page}` : ""}`, ctx.token, {}, "Gmail");
          for (const h of r.history ?? []) for (const a of h.messagesAdded ?? []) ids.push(a.message.id);
          if (!(page = r.nextPageToken)) break;
        }
      } catch (e) {
        if (e instanceof ProviderError && (e.status === 404 || e.kind === "gone")) full = true; // history too old: fall back to a fresh window
        else throw e;
      }
    }
    if (full) {
      ids = [];
      let page: string | undefined;
      for (let n = 0; n < 2; n++) {
        const r = await api<{ messages?: { id: string }[]; nextPageToken?: string }>(`${GMAIL}/messages?q=${encodeURIComponent("in:inbox newer_than:30d")}&maxResults=100${page ? `&pageToken=${page}` : ""}`, ctx.token, {}, "Gmail");
        ids.push(...(r.messages ?? []).map((m) => m.id));
        if (!(page = r.nextPageToken)) break;
      }
    }
    ids = [...new Set(ids)].slice(0, 200);
    const msgs = await pool(ids, 5, (id) => api<GmailMessage>(`${GMAIL}/messages/${id}?format=full`, ctx.token, {}, "Gmail").catch(() => null));
    const emails = msgs.filter((m): m is GmailMessage => !!m && !(m.labelIds ?? []).includes("DRAFT")).map(gmailToEmail);
    const r = await ctx.upsertEmails(emails);
    return { ...r, removed: 0, cursor: { historyId: profile.historyId } };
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
    let syncToken = ctx.integration.sync_cursor.syncToken as string | undefined;
    const items: ItemInput[] = [];
    const cancelled: string[] = [];
    let next: string | undefined;
    const base = `${CAL}/calendars/primary/events?singleEvents=true&maxResults=250&showDeleted=true`;
    const first = () => `${base}&timeMin=${encodeURIComponent(new Date(Date.now() - 30 * 86400_000).toISOString())}`;
    let url = syncToken ? `${base}&syncToken=${encodeURIComponent(syncToken)}` : first();
    for (let n = 0; n < 8; n++) {
      let r: { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string };
      try {
        r = await api(url, ctx.token, {}, "Google Calendar");
      } catch (e) {
        if (e instanceof ProviderError && e.kind === "gone" && syncToken) { syncToken = undefined; url = first(); continue; } // token expired: full resync
        throw e;
      }
      for (const e of r.items ?? []) (e.status === "cancelled" ? cancelled.push(e.id) : items.push(googleEventToItem(e, ctx)));
      if (r.nextSyncToken) next = r.nextSyncToken;
      if (!r.nextPageToken) break;
      url = `${syncToken ? `${base}&syncToken=${encodeURIComponent(syncToken)}` : first()}&pageToken=${r.nextPageToken}`;
    }
    const res = await ctx.upsertItems(items);
    const removed = await ctx.removeItems("event", cancelled);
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

export const googleDrive: Connector = {
  identity: (token) => driveIdentity(token, "Google Drive"),
  async sync(ctx) {
    let pageToken = ctx.integration.sync_cursor.pageToken as string | undefined;
    const items: ItemInput[] = [];
    const removed: string[] = [];
    if (!pageToken) {
      const start = await api<{ startPageToken: string }>(`${DRIVE}/changes/startPageToken`, ctx.token, {}, "Google Drive");
      let page: string | undefined;
      for (let n = 0; n < 3; n++) {
        const r = await api<{ files?: GFile[]; nextPageToken?: string }>(`${DRIVE}/files?q=${encodeURIComponent("trashed=false")}&orderBy=modifiedTime desc&pageSize=200&fields=nextPageToken,files(${FILE_FIELDS})${page ? `&pageToken=${page}` : ""}`, ctx.token, {}, "Google Drive");
        items.push(...(r.files ?? []).map(fileToItem));
        if (!(page = r.nextPageToken)) break;
      }
      pageToken = start.startPageToken;
    } else {
      type Changes = { changes?: { fileId: string; removed?: boolean; file?: GFile }[]; nextPageToken?: string; newStartPageToken?: string };
      for (let n = 0; n < 5; n++) {
        const current: string = pageToken!;
        const r: Changes = await api<Changes>(
          `${DRIVE}/changes?pageToken=${encodeURIComponent(current)}&pageSize=200&fields=nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`, ctx.token, {}, "Google Drive");
        for (const c of r.changes ?? []) (c.removed || c.file?.trashed || !c.file ? removed.push(c.fileId) : items.push(fileToItem(c.file)));
        if (r.newStartPageToken) { pageToken = r.newStartPageToken; break; }
        if (!r.nextPageToken) break;
        pageToken = r.nextPageToken;
      }
    }
    const res = await ctx.upsertItems(items);
    return { ...res, removed: await ctx.removeItems("file", removed), cursor: { pageToken } };
  },
  read: (token, item) => readDriveFile(token, item.external_id, item.mime_type, item.title, item.url),
};

/** Docs and Sheets list their own file type incrementally by modified time. */
function typedDrive(mime: string, service: string, read: Connector["read"]): Connector {
  return {
    identity: (token) => driveIdentity(token, service),
    async sync(ctx) {
      const since = ctx.integration.sync_cursor.since as string | undefined;
      const started = new Date().toISOString();
      const q = `mimeType='${mime}' and trashed=false${since ? ` and modifiedTime > '${since}'` : ""}`;
      const items: ItemInput[] = [];
      let page: string | undefined;
      for (let n = 0; n < 3; n++) {
        const r = await api<{ files?: GFile[]; nextPageToken?: string }>(`${DRIVE}/files?q=${encodeURIComponent(q)}&orderBy=modifiedTime desc&pageSize=100&fields=nextPageToken,files(${FILE_FIELDS})${page ? `&pageToken=${page}` : ""}`, ctx.token, {}, service);
        items.push(...(r.files ?? []).map(fileToItem));
        if (!(page = r.nextPageToken)) break;
      }
      const res = await ctx.upsertItems(items);
      return { ...res, removed: 0, cursor: { since: started } };
    },
    read,
  };
}

interface DocsBody { content?: { paragraph?: { elements?: { textRun?: { content?: string } }[] }; table?: { tableRows?: { tableCells?: { content?: DocsBody["content"] }[] }[] } }[] }
function docsText(content: DocsBody["content"]): string {
  let out = "";
  for (const el of content ?? []) {
    if (el.paragraph) out += (el.paragraph.elements ?? []).map((e) => e.textRun?.content ?? "").join("");
    if (el.table) for (const row of el.table.tableRows ?? []) out += (row.tableCells ?? []).map((c) => docsText(c.content).trim()).join(" | ") + "\n";
  }
  return out;
}

export const googleDocs = typedDrive(MIME_DOC, "Google Docs", async (token, item) => {
  const d = await api<{ title: string; body?: DocsBody }>(`https://docs.googleapis.com/v1/documents/${encodeURIComponent(item.external_id)}`, token, {}, "Google Docs");
  return { title: d.title, mime: "text/plain", url: item.url, ...truncate(docsText(d.body?.content)) };
});

export const googleSheets = typedDrive(MIME_SHEET, "Google Sheets", async (token, item) => {
  const id = encodeURIComponent(item.external_id);
  const meta = await api<{ properties?: { title?: string }; sheets?: { properties: { title: string } }[] }>(`https://sheets.googleapis.com/v4/spreadsheets/${id}?fields=properties.title,sheets.properties.title`, token, {}, "Google Sheets");
  const tabs = (meta.sheets ?? []).slice(0, 5).map((s) => s.properties.title);
  if (!tabs.length) return { title: item.title, mime: "text/csv", url: item.url, text: "", truncated: false };
  const ranges = tabs.map((t) => `ranges=${encodeURIComponent(`'${t.replace(/'/g, "''")}'!A1:Z500`)}`).join("&");
  const v = await api<{ valueRanges?: { values?: unknown[][] }[] }>(`https://sheets.googleapis.com/v4/spreadsheets/${id}/values:batchGet?${ranges}`, token, {}, "Google Sheets");
  const text = tabs.map((t, i) => `## Sheet: ${t}\n${toCsv(v.valueRanges?.[i]?.values ?? [])}`).join("\n\n");
  return { title: meta.properties?.title ?? item.title, mime: "text/csv", url: item.url, ...truncate(text) };
});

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
  const r = await api<{ updates?: { updatedRange?: string; updatedRows?: number } }>(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, token, { method: "POST", body: JSON.stringify({ values: rows }) }, "Google Sheets");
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
