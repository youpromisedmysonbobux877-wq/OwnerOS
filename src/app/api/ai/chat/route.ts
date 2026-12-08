import { streamText, convertToModelMessages, tool, isStepCount, createUIMessageStreamResponse, toUIMessageStream, type UIMessage } from "ai";
import { z } from "zod";
import { requireMember, errorResponse, json, rateLimit } from "@/lib/server/auth";
import { loadSnapshot } from "@/lib/server/snapshot-loader";
import { AI_MODEL, aiConfigured, systemPrompt } from "@/lib/ai/prompt";

export const maxDuration = 60;

const SECTIONS = ["finance", "clients", "pipeline", "tasks", "team", "goals", "documents", "inbox", "alerts"] as const;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { messages?: UIMessage[]; businessId?: string };
    const ctx = await requireMember(req, body.businessId, ["owner", "manager"]);
    if (!aiConfigured()) return json({ error: "The AI model isn't configured on the server yet.", fallback: true }, 503);
    rateLimit(`chat:${ctx.userId}`, 20, 60_000);
    const messages = (body.messages ?? []).slice(-30);
    if (!messages.length) return json({ error: "No message." }, 400);

    const { snapshot, tables } = await loadSnapshot(ctx.sb, ctx.business, ctx.role);

    const result = streamText({
      model: AI_MODEL,
      instructions: systemPrompt(ctx.business.name, ctx.role, snapshot.today),
      messages: await convertToModelMessages(messages),
      stopWhen: isStepCount(6),
      tools: {
        get_business_data: tool({
          description: "Read current data for one area of the business. Returns only what this user is allowed to see.",
          inputSchema: z.object({ section: z.enum(SECTIONS) }),
          execute: async ({ section }) => snapshot[section],
        }),
        search_documents: tool({
          description: "Search the Business Vault by name, tags, and extracted text. Returns matching excerpts.",
          inputSchema: z.object({ query: z.string().min(2).max(100) }),
          execute: async ({ query }) => {
            const q = query.toLowerCase();
            return tables.documents
              .filter((d) => [d.name, d.notes, d.extracted_text, ...(d.tags ?? [])].some((x) => x?.toLowerCase().includes(q)))
              .slice(0, 5)
              .map((d) => ({ name: d.name, category: d.category, expires_at: d.expires_at, excerpt: (d.extracted_text ?? d.notes ?? "").slice(0, 1200) }));
          },
        }),
        propose_tasks: tool({
          description: "Propose tasks or follow-ups for the person to review. Nothing is created until they confirm in the app.",
          inputSchema: z.object({
            tasks: z.array(z.object({
              title: z.string().max(140),
              description: z.string().max(600).optional(),
              due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
              priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
            })).min(1).max(6),
          }),
          execute: async ({ tasks }) => ({ status: "proposed — awaiting the user's confirmation; nothing has been created", tasks }),
        }),
      },
    });
    return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) });
  } catch (e) {
    return errorResponse(e);
  }
}
