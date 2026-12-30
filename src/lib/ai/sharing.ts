/** Rules for what an external AI provider may receive. Pure functions, so they can be tested on their own. */
import type { UIMessage } from "ai";
import { SHARE_AREAS, type ShareArea } from "./providers";

export const SECTIONS = ["finance", "clients", "pipeline", "tasks", "team", "goals", "documents", "inbox", "alerts"] as const;
export type Section = (typeof SECTIONS)[number];

/** Which sharing switches control each snapshot section. Alerts mix areas, so each alert is filtered on its own (alertAreas). */
export const SECTION_AREA: Record<Exclude<Section, "alerts">, ShareArea[]> = {
  finance: ["finance"], clients: ["clients"], pipeline: ["clients"], tasks: ["tasks"], team: ["team"], goals: ["goals"], documents: ["documents"], inbox: ["inbox"],
};

/** Areas one alert draws on. Stale-client alerts quote the client's lifetime revenue; clock and timesheet alerts are "team". */
export function alertAreas(a: { category: ShareArea; title: string }): ShareArea[] {
  return a.category === "clients" && a.title.startsWith("No contact with") ? ["clients", "finance"] : [a.category];
}

const ALL = SHARE_AREAS.map((a) => a.id);
const TOOL_AREA: Record<string, ShareArea[]> = {
  propose_tasks: [], propose_action: [], search_documents: ["documents"], search_email: ["inbox"],
  // Calendar answers can include client records.
  list_calendar: ["connected", "clients"], search_files: ["connected"], read_file: ["connected"],
};
function toolAreas(name: string, input: unknown): ShareArea[] {
  if (name === "get_business_data") return SECTION_AREA[(input as { section?: string } | undefined)?.section as keyof typeof SECTION_AREA] ?? ALL;
  return TOOL_AREA[name] ?? ALL;
}

/**
 * Chat history as an external provider may see it. The page sends the whole conversation, including answers another AI
 * gave from data this provider isn't allowed to read. From the first answer that used an area that isn't shared, earlier
 * assistant messages are left out: later answers may repeat what it read. The person's own messages always stay.
 */
export function historyForProvider(messages: UIMessage[], shared: ShareArea[]): { messages: UIMessage[]; omitted: number } {
  const ok = new Set(shared);
  let tainted = false;
  const kept = messages.filter((m) => {
    if (m.role === "user") return true;
    tainted ||= m.role !== "assistant" || m.parts.some((p) => {
      if (p.type === "dynamic-tool") return true;
      return p.type.startsWith("tool-") && toolAreas(p.type.slice(5), (p as { input?: unknown }).input).some((a) => !ok.has(a));
    });
    // The rule-based assistant answers from every area without recording which.
    tainted ||= (m.metadata as { local?: boolean } | undefined)?.local !== undefined && ok.size < ALL.length;
    return !tainted;
  });
  return { messages: kept, omitted: messages.length - kept.length };
}

/** Turns the model's from/to into a query range. A plain date means that whole day; without a known time zone, it covers the day in every time zone. */
export function calendarRange(from: string, to: string): { from: string; to: string; widened: boolean } | null {
  const plain = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
  const a = new Date(from).getTime(), b = new Date(to).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return {
    from: new Date(plain(from) ? a - 14 * 3600_000 : a).toISOString(),
    to: new Date(plain(to) ? b + 36 * 3600_000 : b).toISOString(),
    widened: plain(from) || plain(to),
  };
}
