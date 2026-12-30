import "server-only";
import { api, htmlToText, matchClient, plainCells, toCsv, truncate, ProviderError, type Connector, type EmailInput, type ItemInput, type ReadResult } from "./types";

const G = "https://graph.microsoft.com/v1.0";

async function identity(token: string, service: string) {
  const me = await api<{ id: string; displayName?: string; mail?: string | null; userPrincipalName?: string }>(`${G}/me?$select=id,displayName,mail,userPrincipalName`, token, {}, service);
  const email = me.mail || me.userPrincipalName || null;
  return { key: me.id, email, label: email ?? me.displayName ?? "Microsoft account" };
}

/** Saved position in a Graph delta feed. "since" is set while a complete listing is under way. */
interface DeltaCursor { deltaLink?: string | null; nextLink?: string | null; since?: string | null }

/**
 * Follows a Graph delta feed for a few pages from the saved position, or from "initial" when there is none or Microsoft expired it.
 * "listedSince" is set once a complete listing has finished: anything stored before it and not seen again no longer exists.
 */
async function delta<T>(saved: DeltaCursor, initial: string, token: string, service: string, pages: number, prefer: string) {
  let rows: T[] = [];
  let resume = saved.nextLink || saved.deltaLink || null;
  let since = resume ? saved.since ?? null : new Date().toISOString();
  let url = resume ?? initial;
  for (let n = 0; n < pages; n++) {
    let r: { value?: T[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string };
    try {
      r = await api(url, token, { headers: { Prefer: prefer } }, service);
    } catch (e) {
      if (!(e instanceof ProviderError && e.kind === "gone" && resume)) throw e;
      rows = []; resume = null; since = new Date().toISOString(); url = initial; // position expired: list everything again
      continue;
    }
    rows.push(...(r.value ?? []));
    if (r["@odata.deltaLink"]) return { rows, cursor: { deltaLink: r["@odata.deltaLink"] } as DeltaCursor, more: false, listedSince: since };
    if (!r["@odata.nextLink"]) break;
    url = r["@odata.nextLink"];
  }
  return { rows, cursor: { nextLink: url, ...(since ? { since } : {}) } as DeltaCursor, more: true, listedSince: null };
}

/* -------------------------------- Outlook -------------------------------- */

interface GraphMessage { id: string; conversationId?: string; subject?: string; from?: { emailAddress?: { name?: string; address?: string } }; receivedDateTime?: string; isRead?: boolean; importance?: string; bodyPreview?: string; body?: { contentType?: string; content?: string }; "@removed"?: unknown }

export function graphToEmail(m: GraphMessage): EmailInput {
  const content = m.body?.content ?? "";
  return {
    external_id: m.id, thread_id: m.conversationId ?? null,
    from_name: m.from?.emailAddress?.name || m.from?.emailAddress?.address || "Unknown sender", from_email: (m.from?.emailAddress?.address ?? "").toLowerCase(),
    subject: m.subject ?? "", snippet: (m.bodyPreview ?? "").slice(0, 400),
    body: (m.body?.contentType === "html" ? htmlToText(content) : content).slice(0, 20_000) || null,
    received_at: m.receivedDateTime ?? new Date().toISOString(), unread: m.isRead === false, important: m.importance === "high",
  };
}

export const outlook: Connector = {
  identity: (t) => identity(t, "Outlook"),
  async sync(ctx) {
    const from = new Date(Date.now() - 30 * 86400_000).toISOString();
    const { rows, cursor, more } = await delta<GraphMessage>(ctx.integration.sync_cursor,
      `${G}/me/mailFolders('inbox')/messages/delta?$select=subject,from,receivedDateTime,isRead,importance,bodyPreview,body,conversationId&$filter=receivedDateTime+ge+${from}&$orderby=receivedDateTime+desc`,
      ctx.token, "Outlook", 4, 'odata.maxpagesize=50, outlook.body-content-type="text"');
    const r = await ctx.upsertEmails(rows.filter((m) => !m["@removed"] && m.from).map(graphToEmail));
    return { ...r, removed: 0, cursor: { ...cursor }, more };
  },
};

/* --------------------------- Microsoft Calendar --------------------------- */

interface GraphEvent { id: string; subject?: string; bodyPreview?: string; webLink?: string; start?: { dateTime: string; timeZone?: string }; end?: { dateTime: string }; isAllDay?: boolean; isCancelled?: boolean; location?: { displayName?: string }; organizer?: { emailAddress?: { name?: string; address?: string } }; attendees?: { emailAddress?: { address?: string } }[]; lastModifiedDateTime?: string; onlineMeeting?: { joinUrl?: string } | null; "@removed"?: unknown }

const utc = (dt?: string) => (dt ? (/[zZ]|[+-]\d\d:\d\d$/.test(dt) ? dt : `${dt}Z`) : null);

export const microsoftCalendar: Connector = {
  identity: (t) => identity(t, "Microsoft Calendar"),
  async sync(ctx) {
    const c = ctx.integration.sync_cursor;
    // calendarView delta is fixed to the window it started with: open a fresh window weekly so upcoming events stay covered.
    const opened = c.windowOpened ? new Date(String(c.windowOpened)).getTime() : 0;
    const fresh = !c.windowStart || Date.now() - opened > 7 * 86400_000;
    const ws = fresh ? new Date(Date.now() - 30 * 86400_000) : new Date(String(c.windowStart));
    const we = new Date(ws.getTime() + 150 * 86400_000);
    const { rows, cursor, more, listedSince } = await delta<GraphEvent>(fresh ? {} : c, `${G}/me/calendarView/delta?startDateTime=${ws.toISOString()}&endDateTime=${we.toISOString()}`,
      ctx.token, "Microsoft Calendar", 6, 'odata.maxpagesize=100, outlook.timezone="UTC"');
    const items: ItemInput[] = [];
    const removed: string[] = [];
    for (const e of rows) {
      if (e["@removed"] || e.isCancelled) { removed.push(e.id); continue; }
      const attendees = (e.attendees ?? []).map((a) => a.emailAddress?.address?.toLowerCase()).filter((x): x is string => !!x);
      items.push({
        kind: "event", external_id: e.id, title: e.subject || "(No title)", url: e.webLink ?? null, snippet: e.bodyPreview?.slice(0, 500) || null,
        owner_name: e.organizer?.emailAddress?.name ?? e.organizer?.emailAddress?.address ?? null,
        starts_at: utc(e.start?.dateTime), ends_at: utc(e.end?.dateTime), modified_at: e.lastModifiedDateTime ?? null, attendees,
        client_id: attendees.map((a) => matchClient(a, ctx.clients)).find(Boolean) ?? null,
        data: { location: e.location?.displayName || null, all_day: !!e.isAllDay, meet: e.onlineMeeting?.joinUrl ?? null },
      });
    }
    const r = await ctx.upsertItems(items);
    let gone = await ctx.removeItems("event", removed);
    // Events deleted before this window was opened aren't reported as removed, only missing from the listing.
    if (listedSince) gone += await ctx.removeStale("event", listedSince, ws.toISOString());
    return { ...r, removed: gone, cursor: { windowStart: ws.toISOString(), windowOpened: fresh ? new Date().toISOString() : c.windowOpened, ...cursor }, more };
  },
};

/* --------------------------- OneDrive and Excel --------------------------- */

interface DriveItem { id: string; name?: string; webUrl?: string; lastModifiedDateTime?: string; size?: number; file?: { mimeType?: string }; folder?: object; root?: object; deleted?: object; parentReference?: { path?: string }; createdBy?: { user?: { displayName?: string } } }
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const driveToItem = (d: DriveItem): ItemInput => ({
  kind: "file", external_id: d.id, title: d.name ?? "Untitled", url: d.webUrl ?? null, mime_type: d.folder ? "folder" : d.file?.mimeType ?? null,
  owner_name: d.createdBy?.user?.displayName ?? null, modified_at: d.lastModifiedDateTime ?? null,
  data: { size: d.size ?? null, path: d.parentReference?.path ? d.parentReference.path.replace(/^\/drive\/root:?/, "") || "/" : null, // delta responses leave the path out
    folder: !!d.folder },
});

async function readWorkbook(token: string, id: string, title: string, url: string | null): Promise<ReadResult> {
  const item = `${G}/me/drive/items/${encodeURIComponent(id)}/workbook`;
  const sheets = await api<{ value?: { name: string }[] }>(`${item}/worksheets?$select=name`, token, {}, "Excel");
  const parts: string[] = [];
  for (const s of (sheets.value ?? []).slice(0, 5)) {
    const r = await api<{ values?: unknown[][]; address?: string }>(`${item}/worksheets/${encodeURIComponent(s.name)}/usedRange(valuesOnly=true)?$select=address,values`, token, {}, "Excel");
    parts.push(`## Sheet: ${s.name}${r.address ? ` (${r.address})` : ""}\n${toCsv(r.values ?? [])}`);
  }
  return { title, mime: "text/csv", url, ...truncate(parts.join("\n\n")) };
}

async function readDriveItem(token: string, item: { external_id: string; mime_type: string | null; title: string; url: string | null }): Promise<ReadResult> {
  if (item.mime_type === XLSX || /\.xlsx$/i.test(item.title)) return readWorkbook(token, item.external_id, item.title, item.url);
  if (item.mime_type && (/^text\//.test(item.mime_type) || /json|csv|xml|markdown/.test(item.mime_type))) {
    const text = await api<string>(`${G}/me/drive/items/${encodeURIComponent(item.external_id)}/content`, token, { raw: true }, "OneDrive");
    return { title: item.title, mime: item.mime_type, url: item.url, ...truncate(text) };
  }
  throw new ProviderError(415, `OwnerOS can't read ${item.mime_type ?? "this file type"} yet. Excel workbooks, CSV and text files are supported.`, "unsupported");
}

/** Indexes the drive with its delta feed, which also reports deletions. Excel uses it limited to workbooks. */
function driveDelta(service: string, keep: (d: DriveItem) => boolean): Connector["sync"] {
  return async (ctx) => {
    const { rows, cursor, more, listedSince } = await delta<DriveItem>(ctx.integration.sync_cursor,
      `${G}/me/drive/root/delta?$select=id,name,webUrl,lastModifiedDateTime,size,file,folder,root,deleted,parentReference,createdBy`, ctx.token, service, 5, "odata.maxpagesize=200");
    const r = await ctx.upsertItems(rows.filter((d) => !d.deleted && !d.root && d.name && keep(d)).map(driveToItem));
    let removed = await ctx.removeItems("file", rows.filter((d) => d.deleted).map((d) => d.id));
    if (listedSince) removed += await ctx.removeStale("file", listedSince);
    return { ...r, removed, cursor: { ...cursor }, more };
  };
}

export const onedrive: Connector = { identity: (t) => identity(t, "OneDrive"), sync: driveDelta("OneDrive", () => true), read: readDriveItem };

export const excel: Connector = {
  identity: (t) => identity(t, "Excel"),
  sync: driveDelta("Excel", (d) => !!d.file && /\.xlsx$/i.test(d.name ?? "")),
  read: (token, item) => readWorkbook(token, item.external_id, item.title, item.url),
};

/* --------------------------------- Teams --------------------------------- */

interface GraphChat { id: string; topic?: string | null; chatType?: string; webUrl?: string; lastUpdatedDateTime?: string; lastMessagePreview?: { createdDateTime?: string; body?: { content?: string }; from?: { user?: { displayName?: string } } } | null }

export const teams: Connector = {
  identity: (t) => identity(t, "Microsoft Teams"),
  async sync(ctx) {
    const r = await api<{ value?: GraphChat[] }>(`${G}/me/chats?$expand=lastMessagePreview&$top=50&$orderby=lastMessagePreview/createdDateTime desc`, ctx.token, {}, "Microsoft Teams");
    const items: ItemInput[] = (r.value ?? []).filter((c) => c.lastMessagePreview).map((c) => ({
      kind: "message", external_id: c.id,
      title: c.topic || (c.chatType === "oneOnOne" ? `Chat with ${c.lastMessagePreview?.from?.user?.displayName ?? "a colleague"}` : "Group chat"),
      url: c.webUrl ?? null, snippet: htmlToText(c.lastMessagePreview?.body?.content ?? "").slice(0, 400),
      owner_name: c.lastMessagePreview?.from?.user?.displayName ?? null, modified_at: c.lastMessagePreview?.createdDateTime ?? c.lastUpdatedDateTime ?? null,
      data: { chat_type: c.chatType ?? null },
    }));
    const res = await ctx.upsertItems(items);
    return { ...res, removed: 0, cursor: {} };
  },
  async read(token, item) {
    const r = await api<{ value?: { createdDateTime?: string; from?: { user?: { displayName?: string } } | null; body?: { content?: string }; messageType?: string }[] }>(
      `${G}/me/chats/${encodeURIComponent(item.external_id)}/messages?$top=40`, token, {}, "Microsoft Teams");
    const lines = (r.value ?? []).filter((m) => m.messageType === "message").reverse()
      .map((m) => `${m.from?.user?.displayName ?? "Someone"} (${m.createdDateTime?.slice(0, 16).replace("T", " ") ?? ""}): ${htmlToText(m.body?.content ?? "")}`);
    return { title: item.title, mime: "text/plain", url: item.url, ...truncate(lines.join("\n")) };
  },
};

/* ------------------------- Confirmed write actions ----------------------- */

/** Graph emails an invitation to every attendee on an event, so they're listed in the description instead: OwnerOS doesn't send invitations. */
export async function msCreateEvent(token: string, e: { title: string; start: string; end: string; description?: string; attendees?: string[]; location?: string }) {
  const notes = [e.description, e.attendees?.length ? `Attendees (not invited): ${e.attendees.join(", ")}` : null].filter(Boolean).join("\n\n");
  const body = {
    subject: e.title, body: notes ? { contentType: "text", content: notes } : undefined,
    start: { dateTime: e.start, timeZone: "UTC" }, end: { dateTime: e.end, timeZone: "UTC" },
    location: e.location ? { displayName: e.location } : undefined,
  };
  const r = await api<{ id: string; webLink?: string }>(`${G}/me/events`, token, { method: "POST", body: JSON.stringify(body) }, "Microsoft Calendar");
  return { id: r.id, url: r.webLink ?? null };
}

const colName = (n: number) => { let s = ""; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

/** Writes rows directly below the sheet's used range. */
export async function excelAppendRows(token: string, itemId: string, sheet: string | undefined, rows: (string | number)[][]) {
  const wb = `${G}/me/drive/items/${encodeURIComponent(itemId)}/workbook`;
  const name = sheet || (await api<{ value?: { name: string }[] }>(`${wb}/worksheets?$select=name&$top=1`, token, {}, "Excel")).value?.[0]?.name;
  if (!name) throw new ProviderError(404, "That workbook has no worksheets.", "other");
  const used = await api<{ address?: string; rowCount?: number; rowIndex?: number }>(`${wb}/worksheets/${encodeURIComponent(name)}/usedRange(valuesOnly=true)?$select=address,rowCount,rowIndex`, token, {}, "Excel");
  const firstRow = (used.rowIndex ?? 0) + (used.rowCount ?? 0) + 1;
  const width = Math.max(...rows.map((r) => r.length));
  const address = `A${firstRow}:${colName(width - 1)}${firstRow + rows.length - 1}`;
  const values = plainCells(rows).map((r) => [...r, ...Array(width - r.length).fill("")]);
  await api(`${wb}/worksheets/${encodeURIComponent(name)}/range(address='${address}')`, token, { method: "PATCH", body: JSON.stringify({ values }) }, "Excel");
  return { range: `${name}!${address}`, rows: rows.length };
}

/* ------------------------------ Subscriptions ----------------------------- */

const RESOURCES: Record<string, { resource: string; changeType: string; minutes: number }> = {
  outlook: { resource: "me/mailFolders('inbox')/messages", changeType: "created,updated", minutes: 10_000 },
  microsoft_calendar: { resource: "me/events", changeType: "created,updated,deleted", minutes: 10_000 },
  onedrive: { resource: "me/drive/root", changeType: "updated", minutes: 40_000 },
};

export async function graphSubscribe(provider: string, token: string, notificationUrl: string, clientState: string) {
  const r = RESOURCES[provider];
  if (!r) return null;
  return api<{ id: string; expirationDateTime: string }>(`${G}/subscriptions`, token, { method: "POST", body: JSON.stringify({
    changeType: r.changeType, notificationUrl, resource: r.resource, clientState,
    expirationDateTime: new Date(Date.now() + r.minutes * 60_000).toISOString(),
  }) }, "Microsoft Graph");
}
export async function graphUnsubscribe(token: string, id: string) {
  await api(`${G}/subscriptions/${encodeURIComponent(id)}`, token, { method: "DELETE" }, "Microsoft Graph").catch(() => undefined);
}
