import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { alertAreas, calendarRange, historyForProvider } from "@/lib/ai/sharing";
import { SHARE_AREAS, shareDefaults, type ShareArea } from "@/lib/ai/providers";

const shared = SHARE_AREAS.map((a) => a.id).filter((a) => shareDefaults()[a]); // clients, tasks, goals
const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: id }] }) as UIMessage;
const answer = (id: string, tool?: string, input?: unknown, metadata?: unknown) =>
  ({ id, role: "assistant", metadata, parts: [...(tool ? [{ type: `tool-${tool}`, toolCallId: id, state: "output-available", input, output: {} }] : []), { type: "text", text: id }] }) as UIMessage;
const ids = (m: UIMessage[], areas: ShareArea[] = shared) => historyForProvider(m, areas).messages.map((x) => x.id);

describe("chat history sent to an external provider", () => {
  it("leaves out answers from areas that aren't shared, and every later answer", () => {
    const chat = [user("u1"), answer("a1", "get_business_data", { section: "tasks" }), user("u2"), answer("a2", "get_business_data", { section: "finance" }), user("u3"), answer("a3"), user("u4")];
    expect(ids(chat)).toEqual(["u1", "a1", "u2", "u3", "u4"]);
    expect(historyForProvider(chat, shared).omitted).toBe(2);
    expect(ids(chat, [...shared, "finance"])).toHaveLength(7);
  });
  it("covers email, files, calendars, alerts and unknown tools", () => {
    for (const t of ["search_email", "read_file", "search_files", "list_calendar", "search_documents", "something_new"]) expect(ids([user("u"), answer("a", t, {}), user("v")])).toEqual(["u", "v"]);
    expect(ids([user("u"), answer("a", "get_business_data", { section: "alerts" })])).toEqual(["u"]);
  });
  it("leaves out rule-based and reopened answers, which don't record what they read", () => {
    expect(ids([user("u"), answer("a", undefined, undefined, { local: false })])).toEqual(["u"]);
    expect(ids([user("u"), answer("a", undefined, undefined, { local: true })], SHARE_AREAS.map((a) => a.id))).toEqual(["u", "a"]);
  });
});

describe("alerts", () => {
  it("need the area they quote", () => {
    expect(alertAreas({ category: "inbox", title: "3 emails need a response" })).toEqual(["inbox"]);
    expect(alertAreas({ category: "clients", title: "No contact with Acme in 40 days" })).toEqual(["clients", "finance"]);
  });
});

describe("calendar range", () => {
  it("covers the whole day for plain dates", () => {
    const r = calendarRange("2026-12-30", "2026-12-30")!;
    expect(r.widened).toBe(true);
    // 9 AM and 11 PM on the 30th in Auckland, London and Los Angeles.
    for (const t of ["2026-12-30T09:00:00+13:00", "2026-12-30T23:00:00Z", "2026-12-30T23:00:00-08:00"]) {
      expect(Date.parse(t)).toBeGreaterThanOrEqual(Date.parse(r.from));
      expect(Date.parse(t)).toBeLessThanOrEqual(Date.parse(r.to));
    }
  });
  it("keeps exact times and rejects nonsense", () => {
    expect(calendarRange("2026-12-30T10:00:00Z", "2026-12-30T11:00:00Z")).toMatchObject({ from: "2026-12-30T10:00:00.000Z", widened: false });
    expect(calendarRange("today", "today")).toBeNull();
  });
});
