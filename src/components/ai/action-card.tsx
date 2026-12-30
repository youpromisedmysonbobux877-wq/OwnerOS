"use client";
import * as React from "react";
import { format } from "date-fns";
import { CalendarPlus, Check, ExternalLink, FilePlus2, TableProperties } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/app/primitives";
import { SimpleSelect } from "@/components/forms/form-utils";
import { useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useApi } from "@/lib/api-client";
import { INTEGRATIONS } from "@/lib/integrations";

export interface ProposedAction {
  type: "calendar_event" | "create_doc" | "append_rows";
  summary: string;
  title?: string;
  start?: string;
  end?: string;
  attendees?: string[];
  content?: string;
  item_id?: string;
  sheet?: string;
  rows?: (string | number)[][];
}

const ACCOUNT_SERVICES: Record<ProposedAction["type"], string[]> = { calendar_event: ["google_calendar", "microsoft_calendar"], create_doc: ["google_docs"], append_rows: [] };
const safeDate = (s?: string) => { const d = s ? new Date(s) : null; return d && !isNaN(d.getTime()) ? d : null; };

/** A change the AI proposed in a connected service. Nothing happens until the person presses Confirm. */
export function ActionCard({ action }: { action: ProposedAction }) {
  const { mode } = useSession();
  const api = useApi();
  const accounts = useTable("integrations").data.filter((i) => i.status === "connected" && ACCOUNT_SERVICES[action.type].includes(i.provider));
  const target = useTable("integration_items").data.find((i) => i.id === action.item_id);
  const [account, setAccount] = React.useState<string | null>(null);
  const [state, setState] = React.useState<"idle" | "busy" | "done">("idle");
  const [url, setUrl] = React.useState<string | null>(null);
  React.useEffect(() => { if (!account && accounts[0]) setAccount(accounts[0].id); }, [account, accounts]);
  const Icon = action.type === "calendar_event" ? CalendarPlus : action.type === "create_doc" ? FilePlus2 : TableProperties;
  const start = safeDate(action.start), end = safeDate(action.end);
  const needsAccount = action.type !== "append_rows";

  const confirm = async () => {
    setState("busy");
    const payload = action.type === "append_rows"
      ? { type: action.type, itemId: action.item_id, sheet: action.sheet, rows: action.rows }
      : { type: action.type, integrationId: account, title: action.title ?? action.summary, start: start?.toISOString(), end: end?.toISOString(), content: action.content, attendees: action.attendees };
    const r = await api<{ result?: { url?: string } }>("/api/integrations/actions", { body: { action: payload } });
    if (!r.ok) { setState("idle"); toast.error(r.body.error ?? "Couldn't make that change."); return; }
    setUrl(r.body.result?.url ?? null);
    setState("done");
    toast.success("Done. The change was made in your connected account.");
  };

  return (
    <div className="flex items-start gap-3 surface rounded-lg border p-3 text-[13px]">
      <Icon className="mt-0.5 size-4 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{action.summary}</div>
        <div className="mt-0.5 grid gap-0.5 text-[12px] text-muted-foreground">
          {action.title && action.title !== action.summary && <div>{action.title}</div>}
          {start && <div>{format(start, "EEE MMM d, h:mm a")}{end ? ` – ${format(end, "h:mm a")}` : ""}</div>}
          {!!action.attendees?.length && <div>Attendees: {action.attendees.join(", ")} (no invitations are sent)</div>}
          {action.type === "append_rows" && (
            <>
              <div>{action.rows?.length ?? 0} row{action.rows?.length === 1 ? "" : "s"} to {target ? <span className="font-medium text-foreground">{target.title}</span> : "a spreadsheet OwnerOS can't find"}{action.sheet ? `, tab “${action.sheet}”` : ", first tab"}</div>
              <div className="mt-1 max-h-48 overflow-auto rounded-md border">
                <table className="w-full text-left text-[11.5px]"><tbody>
                  {(action.rows ?? []).map((r, i) => <tr key={i} className="border-b last:border-0">{r.map((c, j) => <td key={j} className="px-2 py-1 align-top break-words whitespace-pre-wrap">{String(c)}</td>)}</tr>)}
                </tbody></table>
              </div>
            </>
          )}
          {action.content && <div className="line-clamp-3 whitespace-pre-wrap">{action.content}</div>}
        </div>
        {needsAccount && state !== "done" && (
          accounts.length ? (
            accounts.length > 1 && <SimpleSelect className="mt-2 h-8 w-64 text-xs" value={account} onChange={setAccount} options={accounts.map((a) => ({ value: a.id, label: `${INTEGRATIONS.find((d) => d.id === a.provider)?.name}: ${a.account_label ?? "account"}` }))} />
          ) : <div className="mt-1 text-[12px] text-warning">Connect {action.type === "create_doc" ? "Google Docs" : "Google Calendar or Microsoft Calendar"} in Integrations to do this.</div>
        )}
      </div>
      {state === "done" ? (
        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-success"><Check className="size-3.5" /> Done {url && <a href={url} target="_blank" rel="noreferrer" aria-label="Open"><ExternalLink className="size-3" /></a>}</span>
      ) : (
        <Button size="xs" variant="outline" disabled={state === "busy" || mode === "demo" || (needsAccount ? !account : !target || !action.rows?.length) || (action.type === "calendar_event" && (!start || !end))} onClick={confirm}>
          {state === "busy" ? <Spinner className="size-3" /> : "Confirm"}
        </Button>
      )}
    </div>
  );
}
