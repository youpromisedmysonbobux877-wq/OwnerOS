import { z } from "zod";
import { requireMember, errorResponse, json, rateLimit, HttpError, adminClient } from "@/lib/server/auth";
import { getAccessTokenFor } from "@/lib/server/oauth";
import { readableIntegrations } from "@/lib/server/connected-data";
import { googleAppendRows, googleCreateDoc, googleCreateEvent } from "@/lib/server/connectors/google";
import { excelAppendRows, msCreateEvent } from "@/lib/server/connectors/microsoft";

const Action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("calendar_event"), integrationId: z.string().uuid(), title: z.string().min(1).max(200), start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }), content: z.string().max(5000).optional(), attendees: z.array(z.string().email()).max(20).optional() }),
  z.object({ type: z.literal("create_doc"), integrationId: z.string().uuid(), title: z.string().min(1).max(200), content: z.string().max(100_000).optional() }),
  z.object({ type: z.literal("append_rows"), itemId: z.string().uuid(), sheet: z.string().max(100).optional(), rows: z.array(z.array(z.union([z.string().max(2000), z.number()])).min(1).max(30)).min(1).max(200) }),
]);

/**
 * Carries out a change in a connected service that the person explicitly confirmed in the app.
 * The AI only proposes these; this endpoint is called by the Confirm button, never by the model.
 */
export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => ({}));
    const ctx = await requireMember(req, (raw as { businessId?: string }).businessId, ["owner", "manager"]);
    rateLimit(`action:${ctx.userId}`, 10, 60_000);
    const parsed = Action.safeParse((raw as { action?: unknown }).action);
    if (!parsed.success) throw new HttpError(400, "That change is missing details. Check the title, times and values.");
    const a = parsed.data;
    const accounts = await readableIntegrations(ctx, "view");
    let integrationId: string;
    let target: { external_id: string } | null = null;
    if (a.type === "append_rows") {
      const { data: item } = await ctx.sb.from("integration_items").select("integration_id, external_id, provider").eq("id", a.itemId).eq("business_id", ctx.businessId).maybeSingle();
      if (!item || !["google_sheets", "excel"].includes(item.provider)) throw new HttpError(404, "Spreadsheet not found. Connect Google Sheets or Excel and sync first.");
      integrationId = item.integration_id; target = item;
    } else integrationId = a.integrationId;
    const account = accounts.find((x) => x.id === integrationId);
    if (!account || account.status !== "connected") throw new HttpError(403, "You can't make changes in that account.");
    if (ctx.role !== "owner") {
      const { data: i } = await ctx.sb.from("integrations").select("connected_by").eq("id", integrationId).maybeSingle();
      if (i?.connected_by !== ctx.userId) throw new HttpError(403, "Only the owner, or the person who connected this account, can make changes in it.");
    }
    const token = await getAccessTokenFor(integrationId);
    let result: Record<string, unknown>;
    if (a.type === "calendar_event") {
      if (new Date(a.end) <= new Date(a.start)) throw new HttpError(400, "The event must end after it starts.");
      const e = { title: a.title, start: new Date(a.start).toISOString(), end: new Date(a.end).toISOString(), description: a.content, attendees: a.attendees };
      if (account.provider === "google_calendar") result = await googleCreateEvent(token, e);
      else if (account.provider === "microsoft_calendar") result = await msCreateEvent(token, { ...e, start: e.start.replace("Z", ""), end: e.end.replace("Z", "") });
      else throw new HttpError(400, "Choose a Google or Microsoft calendar.");
    } else if (a.type === "create_doc") {
      if (account.provider !== "google_docs") throw new HttpError(400, "Choose a connected Google Docs account.");
      result = await googleCreateDoc(token, { title: a.title, content: a.content ?? "" });
    } else {
      result = account.provider === "google_sheets" ? await googleAppendRows(token, target!.external_id, a.sheet, a.rows) : await excelAppendRows(token, target!.external_id, a.sheet, a.rows);
    }
    await adminClient().from("audit_logs").insert({ business_id: ctx.businessId, actor_id: ctx.userId, action: `integration.${a.type}`, entity: "integration", entity_id: integrationId, after: { provider: account.provider, ...result } });
    return json({ ok: true, result });
  } catch (e) {
    return errorResponse(e);
  }
}
