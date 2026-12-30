import "server-only";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { AuthContext } from "./auth";
import { loadSnapshot } from "./snapshot-loader";
import { listCalendar, readItem, readableIntegrations, searchEmails, searchItems } from "./connected-data";
import { syncStale } from "./sync";
import { systemPrompt } from "../ai/prompt";
import { SECTIONS, SECTION_AREA, alertAreas, calendarRange, type Section } from "../ai/sharing";
import { AI_CHOICE_LABEL, SHARE_AREAS, shareDefaults, type AiChoice, type ShareArea } from "../ai/providers";

export interface AssistantSetup { tools: ToolSet; instructions: string; sharedAreas: ShareArea[]; withheld: string[] }

/**
 * Builds the assistant's tools and instructions for one request.
 * - The built-in OwnerOS AI keeps exactly the access it always had.
 * - An external provider only gets tools for the areas the person chose to share, and nothing their role can't already read.
 */
export async function buildAssistant(ctx: AuthContext, choice: AiChoice, opts: { shared?: Record<string, boolean> | null; origin?: string } = {}): Promise<AssistantSetup> {
  const external = choice !== "owneros";
  const prefs = { ...shareDefaults(), ...(opts.shared ?? {}) } as Record<ShareArea, boolean>;
  const allowed = (a: ShareArea) => !external || prefs[a] === true;
  const sharedAreas = SHARE_AREAS.map((a) => a.id).filter(allowed);
  const withheld = SHARE_AREAS.filter((a) => !allowed(a.id)).map((a) => a.label);
  const sections = SECTIONS.filter((s) => s === "alerts" ? sharedAreas.some((a) => a !== "connected") : SECTION_AREA[s].every(allowed));

  // Connected services. Accounts are filtered per person; AI access can be switched off per account.
  const accounts = await readableIntegrations(ctx, "ai").catch(() => []);
  const { snapshot, tables } = await loadSnapshot(ctx.sb, ctx.business, ctx.role, { mailboxes: accounts.map((a) => a.id) });
  const tools: ToolSet = {};

  if (sections.length) {
    tools.get_business_data = tool({
      description: "Read current data for one area of the business. Returns only what this user is allowed to see.",
      inputSchema: z.object({ section: z.enum(sections as [Section, ...Section[]]) }),
      execute: async ({ section }) => section === "alerts" ? snapshot.alerts.filter((a) => alertAreas(a).every(allowed)) : snapshot[section],
    });
  }
  if (allowed("documents")) {
    tools.search_documents = tool({
      description: "Search the Business Vault by name, tags, and extracted text. Returns matching excerpts.",
      inputSchema: z.object({ query: z.string().min(2).max(100) }),
      execute: async ({ query }) => {
        const q = query.toLowerCase();
        return tables.documents
          .filter((d) => [d.name, d.notes, d.extracted_text, ...(d.tags ?? [])].some((x) => x?.toLowerCase().includes(q)))
          .slice(0, 5)
          .map((d) => ({ name: d.name, category: d.category, expires_at: d.expires_at, excerpt: (d.extracted_text ?? d.notes ?? "").slice(0, 1200) }));
      },
    });
  }
  tools.propose_tasks = tool({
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
  });

  const connected = accounts.filter((a) => a.status === "connected");
  const services = connected.map((a) => `${a.provider}${a.account_label ? ` (${a.account_label})` : ""}`);
  const freshen = async (providers: string[]) => {
    const ids = connected.filter((a) => providers.includes(a.provider)).map((a) => a.id);
    if (ids.length) await syncStale(ctx.businessId, 15 * 60_000, 8_000, opts.origin, ids).catch(() => undefined);
  };

  if (allowed("inbox")) {
    tools.search_email = tool({
      description: "Search synced email from the connected Gmail and Outlook accounts (subject, sender, preview). Use for questions like who emailed, what needs a reply, or messages from a client.",
      inputSchema: z.object({
        query: z.string().max(100).optional().describe("Words to match in subject, sender or preview. Omit to list recent mail."),
        days: z.number().int().min(1).max(90).optional().describe("How far back to look. Default 14."),
        needs_reply_only: z.boolean().optional(),
      }),
      execute: async ({ query, days, needs_reply_only }) => { await freshen(["gmail", "outlook"]); return searchEmails(ctx, { query, days, needsReplyOnly: needs_reply_only }); },
    });
  }
  if (allowed("connected")) {
    tools.list_calendar = tool({
      description: "List meetings between two dates from connected Google and Microsoft calendars, plus OwnerOS events, with any matching client record.",
      inputSchema: z.object({ from: z.string().describe("ISO date or datetime"), to: z.string().describe("ISO date or datetime") }),
      execute: async ({ from, to }) => { await freshen(["google_calendar", "microsoft_calendar"]); 
        const range = calendarRange(from, to);
        if (!range) return { error: "Use ISO dates, such as 2026-01-31." };
        const events = await listCalendar(ctx, range.from, range.to, { clients: allowed("clients") });
        return range.widened ? { ...events, note: "Times are UTC. The search covers those dates in every time zone, so it can include events just before or after: check each start time." } : events;
      },
    });
    tools.search_files = tool({
      description: "Search connected Google Drive, Docs, Sheets, OneDrive and Excel files by name, or Teams chats (kind: message). Returns item_ids to read.",
      inputSchema: z.object({ query: z.string().max(100).optional(), kind: z.enum(["file", "message"]).optional(), service: z.enum(["google_drive", "google_docs", "google_sheets", "onedrive", "excel", "teams"]).optional() }),
      execute: async ({ query, kind, service }) => searchItems(ctx, { query, kind, provider: service }),
    });
    tools.read_file = tool({
      description: "Read the content of one connected file, spreadsheet or Teams chat by item_id (from search_files). Spreadsheets come back as CSV per sheet.",
      inputSchema: z.object({ item_id: z.string().uuid() }),
      execute: async ({ item_id }) => {
        try { return await readItem(ctx, item_id, "ai"); } catch (e) { return { error: (e as Error).message }; }
      },
    });
    tools.propose_action = tool({
      description: "Propose a change in a connected service for the person to confirm: a calendar event, a new Google Doc, or rows to add to a spreadsheet. Nothing happens until they click Confirm.",
      inputSchema: z.object({
        type: z.enum(["calendar_event", "create_doc", "append_rows"]),
        summary: z.string().max(200).describe("One line describing the change"),
        title: z.string().max(200).optional(),
        start: z.string().optional().describe("ISO datetime, calendar_event only"),
        end: z.string().optional(),
        attendees: z.array(z.string().email()).max(20).optional(),
        content: z.string().max(20_000).optional().describe("Document text, or event description"),
        item_id: z.string().uuid().optional().describe("Spreadsheet item_id, append_rows only"),
        sheet: z.string().max(100).optional(),
        rows: z.array(z.array(z.union([z.string(), z.number()])).max(30)).max(200).optional(),
      }),
      execute: async (a) => ({ status: "proposed — awaiting the user's confirmation; nothing has been changed", action: a }),
    });
  }

  const label = AI_CHOICE_LABEL[choice];
  let instructions = systemPrompt(ctx.business.name, ctx.role, snapshot.today);
  instructions += `\n\nConnected services available to you: ${services.length ? services.join(", ") : "none yet (suggest connecting them in Integrations when relevant)"}.
- For email, calendar, files, spreadsheets and Teams questions, use search_email, list_calendar, search_files and read_file. Base the answer on what they return; say which account or file it came from.
- To create a calendar event, a document, or add spreadsheet rows, call propose_action. Never say it was done: the person confirms it.`;
  if (external) {
    instructions += `\n\nYou are running as ${label} through the business owner's own API connection.
- The person chose not to share these areas with external AI providers: ${withheld.length ? withheld.join(", ") : "none"}. If a question needs them, say they're not shared and that this can be changed in Integrations → AI providers → Data sharing.
- You have no memory of other conversations and no access to the person's ${label} account history.`;
  }
  return { tools, instructions, sharedAreas, withheld };
}
