import { streamText, convertToModelMessages, isStepCount, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { requireMember, errorResponse, json, rateLimit } from "@/lib/server/auth";
import { buildAssistant } from "@/lib/server/assistant";
import { historyForProvider } from "@/lib/ai/sharing";
import { describeProviderError, enforceLimit, loadPreferences, markInvalid, recordUsage, resolveModel } from "@/lib/server/ai-providers";
import { appOrigin } from "@/lib/server/oauth";

export const maxDuration = 60;

/**
 * OwnerOS AI chat. With no provider chosen it behaves exactly as before (OwnerOS AI via the AI Gateway).
 * With a connected provider (ChatGPT, Claude, Grok), the same tools and rules apply, limited to the data areas the person shares.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { messages?: UIMessage[]; businessId?: string; provider?: string; model?: string };
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    const resolved = await resolveModel(ctx, { provider: body.provider, model: body.model, task: "chat" }).catch((e) => {
      // Keep the original contract: an unconfigured OwnerOS AI returns 503 + fallback so the page answers from rules.
      if (e?.status === 503) return null;
      throw e;
    });
    if (!resolved) return json({ error: "The AI model isn't configured on the server yet.", fallback: true }, 503);
    rateLimit(`chat:${ctx.userId}`, 20, 60_000);
    if (resolved.external) rateLimit(`chat:${ctx.userId}:${resolved.choice}`, 30, 60_000);
    const messages = (body.messages ?? []).slice(-30);
    if (!messages.length) return json({ error: "No message." }, 400);
    await enforceLimit(ctx, resolved);

    const prefs = resolved.external ? await loadPreferences(ctx).catch(() => null) : null;
    const { tools, instructions, sharedAreas } = await buildAssistant(ctx, resolved.choice, { shared: prefs?.shared_data, origin: appOrigin(req) });

    // An external provider never receives earlier answers built on data it may not read, such as after switching AI mid-chat.
    const history = resolved.external ? historyForProvider(messages, sharedAreas) : { messages, omitted: 0 };

    const result = streamText({
      model: resolved.model,
      instructions: history.omitted ? `${instructions}\n- Some earlier answers in this chat were left out because they used areas that aren't shared with you. If a question depends on them, say so.` : instructions,
      messages: await convertToModelMessages(history.messages),
      stopWhen: isStepCount(6),
      tools,
      onError: async ({ error }) => {
        const d = describeProviderError(error, resolved.choice);
        if (d.invalidKey) await markInvalid(ctx, resolved, d.message);
        await recordUsage(ctx, resolved, "chat", {}, "error", d.message);
      },
    });
    void Promise.resolve(result.totalUsage).then((u) => recordUsage(ctx, resolved, "chat", u), () => undefined);
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        messageMetadata: ({ part }) => (part.type === "start" ? { provider: resolved.choice, model: resolved.modelId } : undefined),
        onError: (error) => describeProviderError(error, resolved.choice).message,
      }),
    });
  } catch (e) {
    return errorResponse(e);
  }
}
