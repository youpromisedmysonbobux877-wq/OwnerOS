import { afterEach, describe, expect, it, vi } from "vitest";
import { api, classifyEmail, htmlToText, matchClient, plainCells, ProviderError, toCsv, truncate, type SyncContext, type IntegrationRow } from "@/lib/server/connectors/types";
import { gmail, gmailToEmail, googleAppendRows, googleCalendar, googleDocs, googleDrive } from "@/lib/server/connectors/google";
import { excelAppendRows, graphToEmail, microsoftCalendar, msCreateEvent, onedrive, excel, outlook } from "@/lib/server/connectors/microsoft";

const clients = [
  { id: "c1", name: "Ada", company: "Acme", email: "ada@acme.com" },
  { id: "c2", name: "Bo", company: null, email: "bo@gmail.com" },
];

describe("client matching", () => {
  it("matches exact email first, then company domain", () => {
    expect(matchClient("ADA@acme.com", clients)).toBe("c1");
    expect(matchClient("billing@acme.com", clients)).toBe("c1");
  });
  it("never matches on free-mail domains", () => {
    expect(matchClient("bo@gmail.com", clients)).toBe("c2");
    expect(matchClient("someone@gmail.com", clients)).toBeNull();
    expect(matchClient(null, clients)).toBeNull();
  });
});

describe("email classification", () => {
  it("flags questions from people, not automated senders", () => {
    expect(classifyEmail({ from_email: "ada@acme.com", subject: "Quote", snippet: "Can you send the revised numbers?", body: null }, "c1"))
      .toEqual({ needsReply: true, category: "client", automated: false });
    expect(classifyEmail({ from_email: "no-reply@bank.com", subject: "Your statement", snippet: "Please review", body: null }, null))
      .toEqual({ needsReply: false, category: "financial", automated: true });
    expect(classifyEmail({ from_email: "x@y.com", subject: "Partnership", snippet: "We are interested in working together", body: null }, null).category).toBe("opportunity");
  });
});

describe("text helpers", () => {
  it("strips html safely", () => {
    expect(htmlToText("<style>p{}</style><p>Hi&nbsp;there</p><script>alert(1)</script><b>Bye</b>")).toBe("Hi there\n Bye");
  });
  it("quotes csv cells and truncates long text", () => {
    expect(toCsv([["a,b", 'say "hi"', null]])).toBe('"a,b","say ""hi""",');
    expect(truncate("abcdef", 3)).toEqual({ text: "abc", truncated: true });
  });
});

describe("mail mapping", () => {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  it("maps Gmail messages, preferring plain text", () => {
    const e = gmailToEmail({
      id: "m1", threadId: "t1", labelIds: ["INBOX", "UNREAD"], snippet: "snip", internalDate: "1700000000000",
      payload: { headers: [{ name: "From", value: '"Ada Lovelace" <Ada@Acme.com>' }, { name: "Subject", value: "Hello" }], parts: [{ mimeType: "text/html", body: { data: b64("<p>html</p>") } }, { mimeType: "text/plain", body: { data: b64("plain body") } }] },
    });
    expect(e).toMatchObject({ external_id: "m1", from_name: "Ada Lovelace", from_email: "ada@acme.com", subject: "Hello", body: "plain body", unread: true, important: false });
    expect(e.received_at).toBe(new Date(1700000000000).toISOString());
  });
  it("maps Outlook messages", () => {
    const e = graphToEmail({ id: "o1", subject: "Hi", from: { emailAddress: { name: "Bo", address: "Bo@X.com" } }, isRead: false, importance: "high", body: { contentType: "html", content: "<div>Yo</div>" } });
    expect(e).toMatchObject({ external_id: "o1", from_email: "bo@x.com", unread: true, important: true, body: "Yo" });
  });
});

/* ----------------------- fetch-level behaviour ----------------------- */

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown; headers?: Record<string, string> };
function mockFetch(handler: Handler) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    const r = handler(url, init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }));
  return calls;
}
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("api()", () => {
  it("retries rate limits and outages, honouring Retry-After", async () => {
    let n = 0;
    const calls = mockFetch(() => (++n < 3 ? { status: n === 1 ? 429 : 503, headers: { "retry-after": "0" } } : { status: 200, body: { ok: 1 } }));
    vi.useFakeTimers();
    const p = api("https://x.test/a", "tok");
    await vi.runAllTimersAsync();
    await expect(p).resolves.toEqual({ ok: 1 });
    expect(calls).toHaveLength(3);
  });
  it("maps expired tokens to a reconnect error and never retries them", async () => {
    const calls = mockFetch(() => ({ status: 401 }));
    await expect(api("https://x.test/a", "tok", {}, "Gmail")).rejects.toMatchObject({ kind: "auth", message: expect.stringMatching(/Reconnect/) });
    expect(calls).toHaveLength(1);
  });
  it("explains missing permissions", async () => {
    mockFetch(() => ({ status: 403, body: { error: "insufficientPermissions scope" } }));
    const e = await api("https://x.test/a", "tok", {}, "Google Drive").catch((x) => x);
    expect(e).toBeInstanceOf(ProviderError);
    expect(e.kind).toBe("permission");
  });
});

function ctxFor(cursor: Record<string, unknown>) {
  const emails: unknown[] = []; const items: unknown[] = []; const removed: string[] = []; const stale: unknown[][] = []; const read: [string, boolean][] = [];
  const ctx: SyncContext = {
    integration: { id: "i1", business_id: "b1", provider: "gmail", sync_cursor: cursor } as unknown as IntegrationRow,
    token: "tok", clients,
    upsertEmails: async (e) => { emails.push(...e); return { added: e.length, updated: 0 }; },
    upsertItems: async (i) => { items.push(...i); return { added: i.length, updated: 0 }; },
    removeItems: async (_k, ids) => { removed.push(...ids); return ids.length; },
    removeStale: async (...a) => { stale.push(a); return 1; },
    setUnread: async (c) => { read.push(...c); return c.size; },
  };
  return { ctx, emails, items, removed, stale, read };
}

describe("Gmail sync", () => {
  const msg = (id: string) => ({ id, threadId: id, labelIds: ["INBOX"], payload: { headers: [{ name: "From", value: "a@b.com" }] } });
  it("is incremental from the stored historyId and never fetches a message twice", async () => {
    const calls = mockFetch((u) => {
      if (u.endsWith("/profile")) return { status: 200, body: { historyId: "200" } };
      if (u.includes("/history?")) return { status: 200, body: { history: [{ messagesAdded: [{ message: { id: "m1" } }, { message: { id: "m2" } }] }, { messagesAdded: [{ message: { id: "m1" } }] }] } };
      const id = /messages\/(\w+)/.exec(u)![1];
      return { status: 200, body: msg(id) };
    });
    const { ctx, emails } = ctxFor({ historyId: "100" });
    const r = await gmail.sync(ctx);
    expect(calls.some((u) => u.includes("startHistoryId=100"))).toBe(true);
    expect(calls.filter((u) => u.includes("/messages/m1"))).toHaveLength(1);
    expect(emails).toHaveLength(2);
    expect(r.cursor).toEqual({ historyId: "200" });
  });
  it("falls back to a fresh 30-day window when history has expired", async () => {
    const calls = mockFetch((u) => {
      if (u.endsWith("/profile")) return { status: 200, body: { historyId: "900" } };
      if (u.includes("/history?")) return { status: 404 };
      if (u.includes("/messages?q=")) return { status: 200, body: { messages: [{ id: "m9" }] } };
      return { status: 200, body: msg("m9") };
    });
    const { ctx, emails } = ctxFor({ historyId: "1" });
    await gmail.sync(ctx);
    expect(calls.some((u) => u.includes("newer_than%3A30d"))).toBe(true);
    expect(emails).toHaveLength(1);
  });
});

describe("Google Calendar sync", () => {
  it("does a full resync when the sync token is gone (410), and removes cancelled events", async () => {
    const calls = mockFetch((u) => {
      if (u.includes("syncToken=old")) return { status: 410 };
      return { status: 200, body: { items: [{ id: "e1", summary: "Review", attendees: [{ email: "ada@acme.com" }], start: { dateTime: "2026-12-10T10:00:00Z" } }, { id: "e2", status: "cancelled" }], nextSyncToken: "new" } };
    });
    const { ctx, items, removed } = ctxFor({ syncToken: "old" });
    const r = await googleCalendar.sync(ctx);
    expect(calls[1]).toContain("timeMin=");
    expect(items).toMatchObject([{ external_id: "e1", client_id: "c1" }]);
    expect(removed).toEqual(["e2"]);
    expect(r.cursor).toEqual({ syncToken: "new" });
  });
});

const DAY = 86400_000;
const ok = (body: unknown) => ({ status: 200, body });

describe("confirmed writes", () => {
  const post = { method: "POST", body: "{}" };
  it("are never repeated after a timeout or server error, only after a rate limit", async () => {
    let calls = mockFetch(() => ({ status: 503 }));
    await expect(api("https://x.test/a", "t", post, "Google Sheets")).rejects.toThrow(/may or may not/);
    expect(calls).toHaveLength(1);
    let n = 0;
    calls = mockFetch(() => (++n === 1 ? { status: 429, headers: { "retry-after": "0.01" } } : ok({ ok: 1 })));
    await expect(api("https://x.test/a", "t", post)).resolves.toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
    const f = vi.fn(async () => { throw new Error("timeout"); });
    vi.stubGlobal("fetch", f);
    await expect(api("https://x.test/a", "t", post)).rejects.toThrow(/may or may not/);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("store formula-like text as text, and leave numbers alone", async () => {
    expect(plainCells([["=IMPORTDATA(A1)", " +A1", "@x", "-12.5", "+3%", "Rent", 4]])).toEqual([["'=IMPORTDATA(A1)", "' +A1", "'@x", "-12.5", "+3%", "Rent", 4]]);
    const bodies: string[] = [];
    mockFetch((u, init) => { if (init?.body) bodies.push(String(init.body)); return ok({ value: [{ name: "S" }], rowCount: 1, rowIndex: 0 }); });
    await googleAppendRows("t", "s1", undefined, [["=A1"]]);
    await excelAppendRows("t", "w1", undefined, [["=A1"]]);
    expect(bodies.map((b) => JSON.parse(b).values)).toEqual([[["'=A1"]], [["'=A1"]]]);
  });
  it("don't put attendees on Microsoft events, because Graph would email them", async () => {
    let sent: Record<string, unknown> = {};
    mockFetch((_u, init) => { sent = JSON.parse(String(init?.body)); return ok({ id: "e" }); });
    await msCreateEvent("t", { title: "Plan", start: "2026-12-10T10:00:00", end: "2026-12-10T11:00:00", description: "Agenda", attendees: ["ada@acme.com"] });
    expect(sent.attendees).toBeUndefined();
    expect(sent.body).toMatchObject({ content: "Agenda\n\nAttendees (not invited): ada@acme.com" });
  });
});

describe("Gmail sync, larger mailboxes", () => {
  const msg = (id: string) => ({ id, threadId: id, labelIds: ["INBOX"], payload: { headers: [] } });
  const idOf = (u: string) => /messages\/(\w+)\?/.exec(u)![1];
  it("stops at a history record and continues from it, so no message is skipped", async () => {
    const history = Array.from({ length: 350 }, (_, i) => ({ id: String(1001 + i), messagesAdded: [{ message: { id: `m${i}` } }] }));
    mockFetch((u) => {
      if (u.endsWith("/profile")) return ok({ historyId: "5000" });
      if (u.includes("/history?")) return ok({ history: history.filter((h) => Number(h.id) > Number(/startHistoryId=(\d+)/.exec(u)![1])) });
      return ok(msg(idOf(u)));
    });
    const a = ctxFor({ historyId: "1000" });
    const r1 = await gmail.sync(a.ctx);
    expect(r1).toMatchObject({ more: true, cursor: { historyId: "1200" } });
    const b = ctxFor(r1.cursor);
    const r2 = await gmail.sync(b.ctx);
    expect(r2).toMatchObject({ more: false, cursor: { historyId: "5000" } });
    expect(a.emails.length + b.emails.length).toBe(350);
  });
  it("keeps the cursor when a message can't be fetched, but skips deleted ones", async () => {
    let status = 403;
    mockFetch((u) => {
      if (u.endsWith("/profile")) return ok({ historyId: "9" });
      if (u.includes("/history?")) return ok({ history: [{ id: "2", messagesAdded: [{ message: { id: "a" } }, { message: { id: "b" } }] }] });
      return idOf(u) === "a" ? { status } : ok(msg("b"));
    });
    const one = ctxFor({ historyId: "1" });
    await expect(gmail.sync(one.ctx)).rejects.toMatchObject({ kind: "permission" });
    expect(one.emails).toHaveLength(1);
    status = 404;
    await expect(gmail.sync(ctxFor({ historyId: "1" }).ctx)).resolves.toMatchObject({ cursor: { historyId: "9" } });
  });
  it("continues the first import page by page, and applies read changes", async () => {
    mockFetch((u) => {
      if (u.endsWith("/profile")) return ok({ historyId: "50" });
      if (u.includes("/history?")) return ok({ history: [{ id: "51", labelsRemoved: [{ message: { id: "x" }, labelIds: ["UNREAD"] }] }] });
      if (u.includes("/messages?q=")) return ok(u.includes("pageToken=p2") ? { messages: [{ id: "y" }] } : { messages: [{ id: "x" }], nextPageToken: "p2" });
      return ok(msg(idOf(u)));
    });
    const r1 = await gmail.sync(ctxFor({}).ctx);
    expect(r1).toMatchObject({ more: true, cursor: { historyId: "50", backfill: "p2" } });
    const r2 = await gmail.sync(ctxFor(r1.cursor).ctx);
    expect(r2.cursor).toEqual({ historyId: "50" });
    const third = ctxFor(r2.cursor);
    await gmail.sync(third.ctx);
    expect(third.read).toEqual([["x", false]]);
  });
});

describe("Google listings, larger accounts", () => {
  it("continues a long calendar listing with the same window and clears leftovers at the end", async () => {
    let page = 0;
    const calls = mockFetch(() => ok(++page < 10 ? { items: [{ id: `e${page}` }], nextPageToken: `p${page}` } : { items: [{ id: "e10" }], nextSyncToken: "done" }));
    const a = ctxFor({});
    const r1 = await googleCalendar.sync(a.ctx);
    expect(r1).toMatchObject({ more: true, cursor: { pageToken: "p8" } });
    expect(a.stale).toHaveLength(0);
    const b = ctxFor(r1.cursor);
    const r2 = await googleCalendar.sync(b.ctx);
    expect(r2.cursor).toEqual({ syncToken: "done" });
    expect(b.stale).toHaveLength(1);
    expect(new Set(calls.map((u) => /timeMin=([^&]+)/.exec(u)![1])).size).toBe(1);
  });
  it("continues a long Drive listing, then follows changes", async () => {
    let page = 0;
    mockFetch((u) => {
      if (u.includes("startPageToken?") || u.endsWith("startPageToken")) return ok({ startPageToken: "100" });
      if (u.includes("/changes?")) return ok({ changes: [{ fileId: "gone", removed: true }], newStartPageToken: "101" });
      return ok(++page < 5 ? { files: [{ id: `f${page}`, name: "F", mimeType: "x" }], nextPageToken: `l${page}` } : { files: [{ id: "f5", name: "F", mimeType: "x" }] });
    });
    const r1 = await googleDrive.sync(ctxFor({}).ctx);
    expect(r1).toMatchObject({ more: true, cursor: { pageToken: "100", list: "l3" } });
    const r2 = await googleDrive.sync(ctxFor(r1.cursor).ctx);
    expect(r2.cursor).toEqual({ pageToken: "100" });
    const c = ctxFor(r2.cursor);
    expect((await googleDrive.sync(c.ctx)).cursor).toEqual({ pageToken: "101" });
    expect(c.removed).toEqual(["gone"]);
  });
  it("removes trashed Google Docs and ignores other file types", async () => {
    const doc = "application/vnd.google-apps.document";
    mockFetch(() => ok({ changes: [{ fileId: "t", file: { id: "t", name: "Old prices", mimeType: doc, trashed: true } }, { fileId: "d", file: { id: "d", name: "New", mimeType: doc } }, { fileId: "p", file: { id: "p", name: "Pic", mimeType: "image/png" } }], newStartPageToken: "2" }));
    const { ctx, items, removed } = ctxFor({ pageToken: "1" });
    await googleDocs.sync(ctx);
    expect(removed).toEqual(["t"]);
    expect(items).toMatchObject([{ external_id: "d" }]);
  });
});

describe("Microsoft sync", () => {
  it("imports OneDrive files although delta responses have no path, and skips the root", async () => {
    mockFetch(() => ok({ value: [{ id: "r", name: "root", root: {} }, { id: "f", name: "a.pdf", file: {}, parentReference: { driveId: "d", id: "r" } }, { id: "x", deleted: {} }], "@odata.deltaLink": "D" }));
    const one = ctxFor({});
    const r = await onedrive.sync(one.ctx);
    expect(one.items).toMatchObject([{ external_id: "f" }]);
    expect(one.removed).toEqual(["x"]);
    expect(r.cursor).toEqual({ deltaLink: "D" });
  });
  it("limits Excel to workbooks and notices deleted ones", async () => {
    mockFetch(() => ok({ value: [{ id: "w", name: "Budget.xlsx", file: {} }, { id: "f", name: "a.pdf", file: {} }, { id: "x", deleted: {} }], "@odata.deltaLink": "D2" }));
    const { ctx, items, removed } = ctxFor({ deltaLink: "https://graph/D" });
    await excel.sync(ctx);
    expect(items).toMatchObject([{ external_id: "w" }]);
    expect(removed).toEqual(["x"]);
  });
  it("starts over when Microsoft expired the saved position", async () => {
    const calls = mockFetch((u) => (u === "https://graph/old" ? { status: 410 } : ok({ value: [], "@odata.deltaLink": "new" })));
    const r = await outlook.sync(ctxFor({ deltaLink: "https://graph/old" }).ctx);
    expect(calls).toHaveLength(2);
    expect(r.cursor).toEqual({ deltaLink: "new" });
  });
  it("syncs the calendar incrementally for a week, then opens a new window and clears deleted meetings", async () => {
    const calls = mockFetch(() => ok({ value: [], "@odata.deltaLink": "https://graph/next" }));
    const first = ctxFor({});
    const r1 = await microsoftCalendar.sync(first.ctx);
    expect(first.stale).toHaveLength(1);
    const second = ctxFor(r1.cursor);
    const r2 = await microsoftCalendar.sync(second.ctx);
    expect(calls[1]).toBe("https://graph/next");
    expect(second.stale).toHaveLength(0);
    const third = ctxFor({ ...r2.cursor, windowOpened: new Date(Date.now() - 8 * DAY).toISOString() });
    await microsoftCalendar.sync(third.ctx);
    expect(calls[2]).toContain("calendarView/delta?startDateTime=");
    expect(third.stale).toHaveLength(1);
  });
});
