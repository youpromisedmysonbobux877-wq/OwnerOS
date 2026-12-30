import { afterEach, describe, expect, it, vi } from "vitest";
import { api, classifyEmail, htmlToText, matchClient, ProviderError, toCsv, truncate, type SyncContext, type IntegrationRow } from "@/lib/server/connectors/types";
import { gmail, gmailToEmail, googleCalendar } from "@/lib/server/connectors/google";
import { graphToEmail } from "@/lib/server/connectors/microsoft";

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

type Handler = (url: string) => { status: number; body?: unknown; headers?: Record<string, string> };
function mockFetch(handler: Handler) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    const r = handler(url);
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
  const emails: unknown[] = []; const items: unknown[] = []; const removed: string[] = [];
  const ctx: SyncContext = {
    integration: { id: "i1", business_id: "b1", provider: "gmail", sync_cursor: cursor } as unknown as IntegrationRow,
    token: "tok", clients,
    upsertEmails: async (e) => { emails.push(...e); return { added: e.length, updated: 0 }; },
    upsertItems: async (i) => { items.push(...i); return { added: i.length, updated: 0 }; },
    removeItems: async (_k, ids) => { removed.push(...ids); return ids.length; },
  };
  return { ctx, emails, items, removed };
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
