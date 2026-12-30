"use client";
import * as React from "react";
import { AlertTriangle, ArrowUp, Copy, Database, MessageSquareShare, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/app/primitives";
import { MarkdownLite } from "./markdown-lite";
import { ActionCard, type ProposedAction } from "./action-card";
import { BrandLogo } from "@/components/integrations/brand-logo";
import { useApi } from "@/lib/api-client";
import { AI_CHOICE_LABEL, type AiChoice } from "@/lib/ai/providers";
import type { TaskProposal } from "@/lib/ai/types";

export interface Turn { role: "user" | "assistant"; content: string }
interface Answer { status: "loading" | "done" | "error"; text?: string; error?: string; model?: string; ms?: number; usage?: { input: number; output: number }; tools?: { name: string; input: unknown }[]; proposals?: TaskProposal[]; actions?: ProposedAction[] }
interface Column { choice: AiChoice; model?: string; thread: Turn[]; answer: Answer; followUps: { q: string; a: Answer }[] }
export interface Round { id: string; question: string; columns: Column[] }

const TOOL_LABEL: Record<string, string> = { get_business_data: "business data", search_documents: "Vault", search_email: "email", list_calendar: "calendar", search_files: "files", read_file: "a file", propose_tasks: "", propose_action: "" };

function readList(tools?: { name: string; input: unknown }[]) {
  const names = [...new Set((tools ?? []).map((t) => (t.name === "get_business_data" ? `${(t.input as { section?: string })?.section ?? "business"} data` : TOOL_LABEL[t.name] ?? t.name)).filter(Boolean))];
  return names.length ? names.join(", ") : "nothing from OwnerOS";
}

/** Sends the same question to several providers at once and shows the answers side by side. Each runs on its own. */
export function useCompare(onPersist: (question: string, answers: { label: string; text: string }[]) => void) {
  const api = useApi();
  const [rounds, setRounds] = React.useState<Round[]>([]);
  const patch = (roundId: string, idx: number, fn: (c: Column) => Column) =>
    setRounds((rs) => rs.map((r) => (r.id === roundId ? { ...r, columns: r.columns.map((c, i) => (i === idx ? fn(c) : c)) } : r)));

  const ask = React.useCallback(async (thread: Turn[], choice: AiChoice, model?: string): Promise<Answer> => {
    const r = await api<Answer & { text?: string }>("/api/ai/ask", { body: { provider: choice, model, messages: thread } });
    if (!r.ok) return { status: "error", error: r.body.error ?? "This provider didn't answer." };
    return { status: "done", text: r.body.text ?? "", model: r.body.model, ms: r.body.ms, usage: r.body.usage, tools: r.body.tools, proposals: r.body.proposals, actions: r.body.actions };
  }, [api]);

  const run = React.useCallback(async (question: string, targets: { choice: AiChoice; model?: string }[]) => {
    const id = Math.random().toString(36).slice(2);
    const thread: Turn[] = [{ role: "user", content: question }];
    setRounds((rs) => [...rs, { id, question, columns: targets.map((t) => ({ ...t, thread, answer: { status: "loading" }, followUps: [] })) }]);
    const results = await Promise.all(targets.map(async (t, idx) => {
      const a = await ask(thread, t.choice, t.model);
      patch(id, idx, (c) => ({ ...c, answer: a, thread: a.status === "done" ? [...thread, { role: "assistant", content: a.text ?? "" }] : thread }));
      return { label: `${AI_CHOICE_LABEL[t.choice]}${a.model ? ` (${a.model})` : ""}`, text: a.status === "done" ? a.text ?? "" : `Error: ${a.error}` };
    }));
    onPersist(question, results);
  }, [ask, onPersist]);

  const retry = async (roundId: string, idx: number) => {
    const col = rounds.find((r) => r.id === roundId)?.columns[idx];
    if (!col) return;
    patch(roundId, idx, (c) => ({ ...c, answer: { status: "loading" } }));
    const thread = col.thread.filter((t, i) => !(i === col.thread.length - 1 && t.role === "assistant"));
    const a = await ask(thread, col.choice, col.model);
    patch(roundId, idx, (c) => ({ ...c, answer: a, thread: a.status === "done" ? [...thread, { role: "assistant", content: a.text ?? "" }] : thread }));
  };

  const followUp = async (roundId: string, idx: number, q: string) => {
    const col = rounds.find((r) => r.id === roundId)?.columns[idx];
    if (!col) return;
    const thread: Turn[] = [...col.thread, { role: "user", content: q }];
    const n = col.followUps.length;
    patch(roundId, idx, (c) => ({ ...c, followUps: [...c.followUps, { q, a: { status: "loading" } }] }));
    const a = await ask(thread, col.choice, col.model);
    patch(roundId, idx, (c) => ({ ...c, thread: a.status === "done" ? [...thread, { role: "assistant", content: a.text ?? "" }] : col.thread, followUps: c.followUps.map((f, i) => (i === n ? { q, a } : f)) }));
  };

  return { rounds, run, retry, followUp, clear: () => setRounds([]) };
}

function AnswerBody({ a, renderProposal }: { a: Answer; renderProposal: (p: TaskProposal, i: number) => React.ReactNode }) {
  if (a.status === "loading") return <div className="flex items-center gap-2 py-3 text-[12.5px] text-muted-foreground"><Spinner className="size-3.5" /> Thinking…</div>;
  if (a.status === "error") return <div className="flex items-start gap-1.5 rounded-md bg-danger-soft px-2.5 py-2 text-[12.5px] text-destructive"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" />{a.error}</div>;
  return (
    <div className="grid gap-2.5">
      <MarkdownLite text={a.text || "(No answer)"} />
      {!!a.proposals?.length && <div className="grid gap-2"><div className="text-[12px] text-muted-foreground">Suggested tasks. Nothing is created until you click.</div>{a.proposals.map(renderProposal)}</div>}
      {!!a.actions?.length && <div className="grid gap-2"><div className="text-[12px] text-muted-foreground">Proposed changes. Nothing happens until you confirm.</div>{a.actions.map((x, i) => <ActionCard key={i} action={x} />)}</div>}
    </div>
  );
}

function ColumnView({ col, onRetry, onFollowUp, onContinue, renderProposal }: { col: Column; onRetry: () => void; onFollowUp: (q: string) => void; onContinue: () => void; renderProposal: (p: TaskProposal, i: number) => React.ReactNode }) {
  const [q, setQ] = React.useState("");
  const a = col.answer;
  const last = col.followUps.at(-1)?.a ?? a;
  const copy = async (text?: string) => { if (!text) return; await navigator.clipboard.writeText(text); toast.success("Copied"); };
  return (
    <div className="flex min-w-0 flex-col gap-3 surface rounded-xl border p-3.5" aria-busy={a.status === "loading"}>
      <div className="flex items-center gap-2">
        <BrandLogo id={col.choice === "owneros" ? "owneros" : col.choice} size={24} />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold">{AI_CHOICE_LABEL[col.choice]}</div>
          <div className="truncate text-[11px] text-muted-foreground">{a.model ?? col.model ?? "default model"}</div>
        </div>
        {a.status === "done" && <Button size="icon-sm" variant="ghost" aria-label="Copy response" onClick={() => copy(a.text)}><Copy className="size-3.5" /></Button>}
        {a.status === "error" && <Button size="xs" variant="outline" onClick={onRetry}><RotateCw className="size-3" /> Retry</Button>}
      </div>
      {a.status === "done" && (
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          <Badge variant="default" className="h-5 gap-1 px-1.5"><Database className="size-3" /> Read: {readList(a.tools)}</Badge>
          {a.ms != null && <Badge variant="outline" className="h-5 px-1.5">{(a.ms / 1000).toFixed(1)}s</Badge>}
          {a.usage && <Badge variant="outline" className="h-5 px-1.5">{(a.usage.input + a.usage.output).toLocaleString()} tokens</Badge>}
        </div>
      )}
      <AnswerBody a={a} renderProposal={renderProposal} />
      {col.followUps.map((f, i) => (
        <div key={i} className="grid gap-2 border-t pt-3">
          <div className="ml-auto max-w-[90%] rounded-2xl rounded-br-md bg-primary px-3 py-1.5 text-[12.5px] text-primary-foreground">{f.q}</div>
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1"><AnswerBody a={f.a} renderProposal={renderProposal} /></div>
            {f.a.status === "done" && <Button size="icon-sm" variant="ghost" aria-label="Copy response" onClick={() => copy(f.a.text)}><Copy className="size-3.5" /></Button>}
          </div>
        </div>
      ))}
      {a.status === "done" && (
        <div className="mt-auto grid gap-2 border-t pt-3">
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (q.trim() && last.status !== "loading") { onFollowUp(q.trim()); setQ(""); } }}>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Follow up with ${AI_CHOICE_LABEL[col.choice]}…`} className="h-8 text-[12.5px]" maxLength={2000} aria-label={`Follow-up question for ${AI_CHOICE_LABEL[col.choice]}`} />
            <Button type="submit" size="icon-sm" aria-label="Send follow-up" disabled={!q.trim() || last.status === "loading"}><ArrowUp className="size-3.5" /></Button>
          </form>
          <Button size="xs" variant="ghost" className="justify-start" onClick={onContinue}><MessageSquareShare className="size-3" /> Continue in chat with {AI_CHOICE_LABEL[col.choice]}</Button>
        </div>
      )}
    </div>
  );
}

export function CompareRounds({ compare, onContinue, renderProposal }: { compare: ReturnType<typeof useCompare>; onContinue: (choice: AiChoice, model: string | undefined, thread: Turn[]) => void; renderProposal: (p: TaskProposal, i: number) => React.ReactNode }) {
  return (
    <div className="grid gap-6">
      {compare.rounds.map((r) => {
        const done = r.columns.filter((c) => c.answer.status === "done");
        const fastest = done.length > 1 ? done.reduce((a, b) => ((a.answer.ms ?? 1e9) <= (b.answer.ms ?? 1e9) ? a : b)) : null;
        return (
          <div key={r.id} className="grid gap-3">
            <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-[13.5px] whitespace-pre-wrap text-primary-foreground">{r.question}</div>
            {done.length > 1 && (
              <div className="text-[12px] text-muted-foreground">
                Comparing {r.columns.length} answers · {done.length} finished{fastest ? ` · fastest: ${AI_CHOICE_LABEL[fastest.choice]}` : ""} · check figures against your data before acting.
              </div>
            )}
            <div className={`grid grid-cols-1 gap-3 ${r.columns.length === 2 ? "lg:grid-cols-2" : r.columns.length >= 3 ? "lg:grid-cols-2 2xl:grid-cols-3" : ""}`}>
              {r.columns.map((c, i) => (
                <ColumnView key={i} col={c} renderProposal={renderProposal}
                  onRetry={() => compare.retry(r.id, i)} onFollowUp={(q) => compare.followUp(r.id, i, q)} onContinue={() => onContinue(c.choice, c.answer.model ?? c.model, c.thread)} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
