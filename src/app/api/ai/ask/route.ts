import { generateText, isStepCount, type ModelMessage } from "ai";
import { requireMember, errorResponse, json, rateLimit, HttpError } from "@/lib/server/auth";
import { buildAssistant } from "@/lib/server/assistant";
import { describeProviderError, enforceLimit, loadPreferences, markInvalid, recordUsage, resolveModel } from "@/lib/server/ai-providers";
import { appOrigin } from "@/lib/server/oauth";

export const maxDuration = 60;

interface AskBody { businessId?: string; provider?: string; model?: string; messages?: { role: "user" | "assistant"; content: string }[] }

/**
 * One complete answer from one provider (no streaming). Used by multi-model comparison and by
 * follow-up questions to a specific provider. Each provider runs independently, so one failing never blocks the others.
 */
export async function POST(req: Request) {
  let body: AskBody = {};
  try {
    body = (await req.json()) as AskBody;
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    rateLimit(`ask:${ctx.userId}`, 30, 60_000);
    const msgs = (body.messages ?? []).filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string").slice(-12);
    if (!msgs.length || msgs[msgs.length - 1].role !== "user") throw new HttpError(400, "Ask a question first.");
    if (msgs.some((m) => m.content.length > 20_000)) throw new HttpError(400, "That message is too long.");

    const resolved = await resolveModel(ctx, { provider: body.provider, model: body.model, task: "chat" });
    if (resolved.external) rateLimit(`chat:${ctx.userId}:${resolved.choice}`, 30, 60_000);
    await enforceLimit(ctx, resolved);
    const prefs = resolved.external ? await loadPreferences(ctx).catch(() => null) : null;
    const { tools, instructions, sharedAreas } = await buildAssistant(ctx, resolved.choice, { shared: prefs?.shared_data, origin: appOrigin(req) });
    const started = Date.now();
    try {
      const r = await generateText({ model: resolved.model, instructions, messages: msgs as ModelMessage[], tools, stopWhen: isStepCount(6) });
      await recordUsage(ctx, resolved, "compare", r.totalUsage);
      const calls = r.steps.flatMap((s) => s.toolCalls.map((c) => ({ name: c.toolName, input: c.input })));
      const results = r.steps.flatMap((s) => s.toolResults.map((t) => ({ name: t.toolName, output: t.output })));
      return json({
        provider: resolved.choice, model: resolved.modelId, text: r.text, ms: Date.now() - started,
        usage: { input: r.totalUsage.inputTokens ?? 0, output: r.totalUsage.outputTokens ?? 0 },
        tools: calls, sharedAreas: resolved.external ? sharedAreas : null,
        proposals: results.filter((t) => t.name === "propose_tasks").flatMap((t) => (t.output as { tasks?: unknown[] }).tasks ?? []),
        actions: results.filter((t) => t.name === "propose_action").map((t) => (t.output as { action: unknown }).action),
      });
    } catch (e) {
      const d = describeProviderError(e, resolved.choice);
      if (d.invalidKey) await markInvalid(ctx, resolved, d.message);
      await recordUsage(ctx, resolved, "compare", {}, "error", d.message);
      return json({ error: d.message, provider: resolved.choice }, d.status);
    }
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, provider: body.provider ?? null }, e.status);
    return errorResponse(e);
  }
}
