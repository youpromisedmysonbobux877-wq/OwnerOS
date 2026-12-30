import { beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import type { AuthContext } from "@/lib/server/auth";
import type { WeeklySummary } from "@/lib/weekly/summary";

const state = vi.hoisted(() => ({ reply: "" as string | Error, prompt: "", shared: {} as Record<string, boolean>, external: true }));
const usage = vi.hoisted(() => vi.fn(async (...args: unknown[]) => { void args; }));
vi.mock("@/lib/server/ai-providers", async (original) => ({
  ...(await original<typeof import("@/lib/server/ai-providers")>()),
  resolveModel: async () => ({
    choice: state.external ? "anthropic" : "owneros", modelId: "m", external: state.external, connectionId: "c", monthlyLimitUsd: null,
    model: new MockLanguageModelV4({
      doGenerate: async (o) => {
        state.prompt = JSON.stringify(o.prompt);
        if (state.reply instanceof Error) throw state.reply;
        return { content: [{ type: "text", text: state.reply }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } }, warnings: [] };
      },
    }),
  }),
  enforceLimit: async () => undefined, markInvalid: async () => undefined, recordUsage: usage, loadPreferences: async () => ({ shared_data: state.shared }),
}));
const { writeWeeklyText } = await import("@/lib/server/weekly-ai");

const s: WeeklySummary = {
  business: "Acme", currency: "USD", start: "2026-12-21", end: "2026-12-27", hasData: true,
  changes: [{ id: "tasks", area: "tasks", label: "Tasks completed", value: "4", note: "2 the week before" }],
  owed: { total: 900, overdue: 900, people: [{ id: "a", name: "Alder", balance: 900, overdue: 900, daysLate: 20, invoices: 2 }] },
  steps: [{ id: "chase-a", area: "finance", title: "Ask Alder for $900.00", detail: "Oldest invoice is 20 days late.", link: "/financials" }],
};
const reply = (headline: string, reasons = [{ id: "chase-a", why: "It is 20 days late." }]) => JSON.stringify({ headline, overview: "Alder still owes $900.00.", reasons });

describe("weekly summary writing", () => {
  beforeEach(() => { state.shared = { finance: true }; state.external = true; usage.mockClear(); });

  it("uses AI wording when every figure checks out, and drops unknown steps", async () => {
    state.reply = reply("Alder is 20 days late.", [{ id: "chase-a", why: "It is 20 days late." }, { id: "made-up", why: "Do this." }]);
    expect(await writeWeeklyText({} as AuthContext, s)).toEqual({ headline: "Alder is 20 days late", overview: "Alder still owes $900.00.", reasons: { "chase-a": "It is 20 days late." }, writtenBy: "Claude", provider: "anthropic" });
  });
  it("falls back to plain wording when AI adds a figure of its own", async () => {
    state.reply = reply("Alder owes $1,900");
    expect(await writeWeeklyText({} as AuthContext, s)).toMatchObject({ provider: "rules", writtenBy: null, headline: "$900.00 is overdue" });
  });
  it("still produces a summary when the AI fails, and logs the failure", async () => {
    state.reply = new Error("down");
    expect((await writeWeeklyText({} as AuthContext, s)).provider).toBe("rules");
    expect(usage.mock.calls.at(-1)?.[4]).toBe("error");
  });
  it("never sends financials to a connected provider unless they're shared", async () => {
    state.shared = { finance: false }; state.reply = reply("4 tasks done");
    await writeWeeklyText({} as AuthContext, s);
    expect(state.prompt).toContain("Tasks completed");
    expect(state.prompt).not.toMatch(/900|Alder/);
  });
});
