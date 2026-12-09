"use client";
import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { format, parseISO } from "date-fns";
import { ArrowUp, Bookmark, Check, ListPlus, MessageSquarePlus, Square, Sparkles, Trash2, Info, Search, Database, Mail, CalendarDays, FileText, Columns3, ExternalLink } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { PageHeader, DemoTag, Spinner } from "@/components/app/primitives";
import { RequireRole } from "@/components/providers/guards";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { MarkdownLite } from "@/components/ai/markdown-lite";
import { ActionCard, type ProposedAction } from "@/components/ai/action-card";
import { CompareRounds, useCompare, type Turn } from "@/components/ai/compare";
import { BrandLogo } from "@/components/integrations/brand-logo";
import { useAiConnections, useAiPreferences } from "@/components/integrations/ai-providers";
import { SimpleSelect } from "@/components/forms/form-utils";
import { AI_CHOICE_LABEL, AI_PROVIDERS, SHARE_AREAS, aiProvider, type AiChoice } from "@/lib/ai/providers";
import { useStore, useTable } from "@/lib/data/store";
import { useSession } from "@/lib/session";
import { useSettings } from "@/lib/hooks";
import { buildSnapshot } from "@/lib/ai/snapshot";
import { localAnswer } from "@/lib/ai/local";
import { SNAPSHOT_TABLES, type TaskProposal } from "@/lib/ai/types";
import { cn } from "@/lib/utils";
import type { AiConversation } from "@/lib/types";

const SUGGESTED = [
  "Summarize how the business is doing",
  "Which invoices are overdue?",
  "Where is my money going?",
  "Which clients need follow-up?",
  "What should I focus on this week?",
  "Is anyone on the team overloaded?",
  "How are my goals tracking?",
  "Which documents expire soon?",
];

type ProposalOutput = { proposals: TaskProposal[] };

/** All snapshot tables, read through the same store (and so the same permissions) as the rest of the app. */
function useClientSnapshot() {
  const { business, role } = useSession();
  const settings = useSettings();
  const t = {
    clients: useTable(SNAPSHOT_TABLES.clients), invoices: useTable(SNAPSHOT_TABLES.invoices), payments: useTable(SNAPSHOT_TABLES.payments),
    expenses: useTable(SNAPSHOT_TABLES.expenses), records: useTable(SNAPSHOT_TABLES.records), interactions: useTable(SNAPSHOT_TABLES.interactions),
    deals: useTable(SNAPSHOT_TABLES.deals), tasks: useTable(SNAPSHOT_TABLES.tasks), assignments: useTable(SNAPSHOT_TABLES.assignments),
    employees: useTable(SNAPSHOT_TABLES.employees), events: useTable(SNAPSHOT_TABLES.events), goals: useTable(SNAPSHOT_TABLES.goals),
    milestones: useTable(SNAPSHOT_TABLES.milestones), documents: useTable(SNAPSHOT_TABLES.documents), timeEntries: useTable(SNAPSHOT_TABLES.timeEntries),
    timesheets: useTable(SNAPSHOT_TABLES.timesheets), emails: useTable(SNAPSHOT_TABLES.emails), projects: useTable(SNAPSHOT_TABLES.projects),
  };
  const loading = Object.values(t).some((x) => x.loading);
  return React.useCallback(() => {
    const d = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.data])) as unknown as Parameters<typeof buildSnapshot>[0];
    return buildSnapshot(d, { role, settings, currency: business?.currency ?? "USD", businessName: business?.name ?? "your business" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, role, settings, business, ...Object.values(t).map((x) => x.data)]);
}

const uid = () => Math.random().toString(36).slice(2, 12);
const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

function localMessage(text: string, proposals: TaskProposal[]): UIMessage {
  const parts: UIMessage["parts"] = [{ type: "text", text }];
  if (proposals.length) {
    parts.push({ type: "tool-propose_tasks", toolCallId: uid(), state: "output-available", input: { tasks: proposals }, output: { proposals } } as UIMessage["parts"][number]);
  }
  return { id: uid(), role: "assistant", parts, metadata: { local: true } };
}

function ProposalCard({ p, onCreate }: { p: TaskProposal; onCreate: (p: TaskProposal) => Promise<void> }) {
  const [state, setState] = React.useState<"idle" | "busy" | "done">("idle");
  return (
    <div className="flex items-start gap-3 surface rounded-lg border p-3">
      <ListPlus className="mt-0.5 size-4 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{p.title}</div>
        {p.description && <div className="mt-0.5 text-[12px] text-muted-foreground">{p.description}</div>}
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {p.priority && <Badge variant="default" className="capitalize">{p.priority}</Badge>}
          {p.due_date && <Badge variant="default">Due {format(parseISO(p.due_date), "MMM d")}</Badge>}
        </div>
      </div>
      {state === "done" ? (
        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-success"><Check className="size-3.5" /> Created</span>
      ) : (
        <Button size="xs" variant="outline" disabled={state === "busy"} onClick={async () => { setState("busy"); try { await onCreate(p); setState("done"); } catch (e) { setState("idle"); toast.error((e as Error).message); } }}>
          {state === "busy" ? <Spinner className="size-3" /> : "Create task"}
        </Button>
      )}
    </div>
  );
}

function ToolNote({ name, input }: { name: string; input: unknown }) {
  const i = input as { section?: string; query?: string } | undefined;
  const label = name === "get_business_data" ? `Read ${i?.section ?? "business"} data` : name === "search_documents" ? `Searched documents for “${i?.query ?? ""}”`
    : name === "search_email" ? `Searched email${i?.query ? ` for “${i.query}”` : ""}` : name === "list_calendar" ? "Read calendar" : name === "search_files" ? `Searched connected files${i?.query ? ` for “${i.query}”` : ""}` : name === "read_file" ? "Read a connected file" : null;
  if (!label) return null;
  const Icon = name === "search_documents" || name === "search_files" ? Search : name === "search_email" ? Mail : name === "list_calendar" ? CalendarDays : name === "read_file" ? FileText : Database;
  return <div className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-[11.5px] text-muted-foreground"><Icon className="size-3" />{label}</div>;
}

function Message({ m, onCreate, onSave }: { m: UIMessage; onCreate: (p: TaskProposal) => Promise<void>; onSave: (m: UIMessage) => void }) {
  if (m.role === "user") {
    return <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-[13.5px] whitespace-pre-wrap text-primary-foreground">{textOf(m)}</div>;
  }
  const local = (m.metadata as { local?: boolean } | undefined)?.local;
  const meta = m.metadata as { local?: boolean; provider?: AiChoice; model?: string } | undefined;
  const proposals: TaskProposal[] = [];
  const actions: ProposedAction[] = [];
  const notes: React.ReactNode[] = [];
  m.parts.forEach((part, idx) => {
    if (part.type.startsWith("tool-")) {
      const tp = part as unknown as { type: string; state: string; input?: unknown; output?: unknown };
      const name = tp.type.slice(5);
      if (name === "propose_tasks") { if (tp.state === "output-available") proposals.push(...((tp.output as ProposalOutput)?.proposals ?? (tp.output as { tasks?: TaskProposal[] })?.tasks ?? [])); }
      else if (name === "propose_action") { if (tp.state === "output-available" && (tp.output as { action?: ProposedAction })?.action) actions.push((tp.output as { action: ProposedAction }).action); }
      else notes.push(<ToolNote key={idx} name={name} input={tp.input} />);
    }
  });
  const text = textOf(m);
  return (
    <div className="max-w-[92%] space-y-2.5">
      <div className="flex items-center gap-2 text-[11.5px] font-medium text-muted-foreground">
        {meta?.provider && meta.provider !== "owneros" ? <BrandLogo id={meta.provider} size={20} className="rounded-md" /> : <span className="grid size-5 place-items-center rounded-md bg-brand-soft text-brand"><Sparkles className="size-3" /></span>}
        {meta?.provider ? AI_CHOICE_LABEL[meta.provider] : "OwnerOS AI"}
        {meta?.provider && meta.provider !== "owneros" && meta.model && <span className="font-normal">{meta.model}</span>}
        <Badge variant="default" className="h-4 px-1.5 text-[10px]">{local ? "Rule-based answer" : "AI-generated"}</Badge>
      </div>
      {notes.length > 0 && <div className="flex flex-wrap gap-1.5">{notes}</div>}
      {text && <MarkdownLite text={text} />}
      {proposals.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-[12px] text-muted-foreground">Suggested tasks. Nothing is created until you click.</div>
          {proposals.map((p, i) => <ProposalCard key={i} p={p} onCreate={onCreate} />)}
        </div>
      )}
      {actions.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="text-[12px] text-muted-foreground">Proposed changes in your connected accounts. Nothing happens until you confirm.</div>
          {actions.map((a, i) => <ActionCard key={i} action={a} />)}
        </div>
      )}
      {text && (
        <div className="flex gap-1">
          <Button size="xs" variant="ghost" onClick={() => onSave(m)}><Bookmark className="size-3" /> Save recommendation</Button>
        </div>
      )}
    </div>
  );
}

function AiChat() {
  const store = useStore();
  const router = useRouter();
  const params = useSearchParams();
  const { mode, business, profile, accessToken } = useSession();
  const conversations = useTable("ai_conversations").data;
  const allMessages = useTable("ai_messages").data;
  const getSnapshot = useClientSnapshot();
  const [convId, setConvId] = React.useState<string | null>(null);
  const [input, setInput] = React.useState("");
  const [localBusy, setLocalBusy] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState<AiConversation | null>(null);
  const [aiDown, setAiDown] = React.useState(mode === "demo");
  const convRef = React.useRef<string | null>(null);
  const endRef = React.useRef<HTMLDivElement>(null);
  const prefilled = React.useRef(false);

  // Which AI answers: OwnerOS AI (built in) or a provider this person connected in Integrations.
  const conns = useAiConnections();
  const { prefs } = useAiPreferences();
  const connected = conns.filter((c) => c.status === "connected");
  const preferred = (prefs.task_providers.chat || prefs.default_provider || "owneros") as AiChoice;
  const [choice, setChoice] = React.useState<AiChoice>("owneros");
  const [model, setModel] = React.useState<string | undefined>(undefined);
  const touched = React.useRef(false);
  React.useEffect(() => {
    if (!touched.current && (preferred === "owneros" || connected.some((c) => c.provider === preferred))) setChoice(preferred);
  }, [preferred, connected]);
  const reqRef = React.useRef({ choice, model });
  React.useEffect(() => { reqRef.current = { choice, model }; }, [choice, model]);
  const [compareMode, setCompareMode] = React.useState(false);
  const [targets, setTargets] = React.useState<AiChoice[]>([]);
  const local = aiDown && choice === "owneros";

  const transport = React.useMemo(() => new DefaultChatTransport({
    api: "/api/ai/chat",
    headers: async () => { const t = await accessToken(); return t ? { Authorization: `Bearer ${t}` } : ({} as Record<string, string>); },
    body: () => ({ businessId: business?.id }),
  }), [accessToken, business?.id]);

  const persist = React.useCallback(async (role: "user" | "assistant", content: string, title?: string) => {
    let id = convRef.current;
    if (!id) {
      const c = await store.insert("ai_conversations", { title: (title ?? content).slice(0, 70), user_id: profile?.id ?? "" });
      id = c.id; convRef.current = id; setConvId(id);
    }
    await store.insert("ai_messages", { conversation_id: id, role, content });
  }, [store, profile?.id]);

  const answerLocally = React.useCallback(async (question: string) => {
    setLocalBusy(true);
    await new Promise((r) => setTimeout(r, 350));
    const { text, proposals } = localAnswer(question, getSnapshot());
    const reply = localMessage(text, proposals);
    setLocalBusy(false);
    return reply;
  }, [getSnapshot]);

  const { messages, sendMessage, status, stop, setMessages, error, clearError } = useChat({
    transport,
    onFinish: ({ message }) => { const t = textOf(message); if (t) void persist("assistant", t); },
    onError: async (e) => {
      if (reqRef.current.choice === "owneros" && /fallback|503|not configured/i.test(e.message)) {
        setAiDown(true);
        clearError();
        const lastUser = [...messagesRef.current].reverse().find((m) => m.role === "user");
        if (lastUser) { const reply = await answerLocally(textOf(lastUser)); setMessages((ms) => [...ms, reply]); void persist("assistant", textOf(reply)); }
      }
    },
  });
  const messagesRef = React.useRef(messages);
  React.useEffect(() => { messagesRef.current = messages; }, [messages]);
  React.useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, localBusy]);

  const persistCompare = React.useCallback(async (question: string, answers: { label: string; text: string }[]) => {
    const c = await store.insert("ai_conversations", { title: `Compare: ${question}`.slice(0, 70), user_id: profile?.id ?? "" });
    await store.insert("ai_messages", { conversation_id: c.id, role: "user", content: question });
    for (const a of answers) await store.insert("ai_messages", { conversation_id: c.id, role: "assistant", content: `**${a.label}**\n\n${a.text}` });
  }, [store, profile?.id]);
  const compare = useCompare(persistCompare);
  const compareOptions: { id: AiChoice; label: string }[] = [
    ...(!aiDown ? [{ id: "owneros" as AiChoice, label: "OwnerOS AI" }] : []),
    ...AI_PROVIDERS.filter((p) => connected.some((c) => c.provider === p.id)).map((p) => ({ id: p.id as AiChoice, label: p.product })),
  ];
  React.useEffect(() => { if (compareMode && targets.length === 0) setTargets(compareOptions.slice(0, 3).map((o) => o.id)); }, [compareMode, targets.length, compareOptions]);

  const busy = status === "submitted" || status === "streaming" || localBusy;

  const ask = React.useCallback(async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setInput("");
    if (compareMode) {
      const t = targets.filter((x) => compareOptions.some((o) => o.id === x));
      if (t.length < 2) { toast.error("Choose at least two AIs to compare."); setInput(question); return; }
      void compare.run(question, t.map((c) => ({ choice: c, model: c === choice ? model : undefined })));
      return;
    }
    void persist("user", question);
    if (aiDown && choice === "owneros") {
      const userMsg: UIMessage = { id: uid(), role: "user", parts: [{ type: "text", text: question }] };
      setMessages((ms) => [...ms, userMsg]);
      const reply = await answerLocally(question);
      setMessages((ms) => [...ms, reply]);
      void persist("assistant", textOf(reply));
    } else {
      // Provider and model travel with each message, so switching AI never rebuilds the chat transport.
      void sendMessage({ text: question }, { body: { provider: choice, model: choice === "owneros" ? undefined : model } });
    }
  }, [busy, aiDown, persist, setMessages, answerLocally, sendMessage, compareMode, targets, compareOptions, compare, choice, model]);

  React.useEffect(() => {
    const p = params.get("prompt");
    if (p && !prefilled.current) { prefilled.current = true; setInput(p); router.replace("/ai"); }
  }, [params, router]);

  const openConversation = (c: AiConversation) => {
    stop();
    convRef.current = c.id; setConvId(c.id);
    const ms = allMessages.filter((m) => m.conversation_id === c.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
    setMessages(ms.map((m) => ({ id: m.id, role: m.role, parts: [{ type: "text", text: m.content }], metadata: { local: aiDown } })));
  };
  const newChat = () => { stop(); convRef.current = null; setConvId(null); setMessages([]); setInput(""); compare.clear(); };
  const continueInChat = (c: AiChoice, m: string | undefined, thread: Turn[]) => {
    stop(); touched.current = true; setCompareMode(false); setChoice(c); setModel(c === "owneros" ? undefined : m);
    convRef.current = null; setConvId(null);
    setMessages(thread.map((t) => ({ id: uid(), role: t.role, parts: [{ type: "text", text: t.content }], metadata: t.role === "assistant" ? { provider: c, model: m } : undefined })));
  };
  const errorText = (e: Error) => { try { return (JSON.parse(e.message) as { error?: string }).error ?? e.message; } catch { return e.message; } };
  const def = choice === "owneros" ? null : aiProvider(choice);
  const conn = connected.find((c) => c.provider === choice);
  const shared = SHARE_AREAS.filter((a) => prefs.shared_data[a.id]).map((a) => a.label);

  const createTask = async (p: TaskProposal) => {
    await store.insert("tasks", {
      title: p.title, description: p.description ?? null, priority: p.priority ?? "medium", status: "not_started",
      due_date: p.due_date ?? null, position: 0, created_by: profile?.full_name ?? null, notes: "Suggested by OwnerOS AI, confirmed by you.",
    });
    toast.success("Task created", { action: { label: "View", onClick: () => router.push("/tasks") } });
  };
  const saveRec = async (m: UIMessage) => {
    const text = textOf(m);
    const firstUser = [...messages].slice(0, messages.indexOf(m)).reverse().find((x) => x.role === "user");
    await store.insert("ai_recommendations", {
      key: null, title: (firstUser ? textOf(firstUser) : "AI recommendation").slice(0, 120), body: text, category: "assistant",
      status: "saved", link: "/ai", source: (m.metadata as { local?: boolean } | undefined)?.local ? "rules" : "ai",
    });
    toast.success("Saved to your recommendations");
  };
  const deleteConversation = async (c: AiConversation) => {
    await Promise.all(allMessages.filter((m) => m.conversation_id === c.id).map((m) => store.remove("ai_messages", m.id)));
    await store.remove("ai_conversations", c.id);
    if (convId === c.id) newChat();
  };

  const sorted = [...conversations].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="hidden flex-col gap-2 lg:flex">
        <Button variant="outline" size="sm" onClick={newChat} className="justify-start"><MessageSquarePlus className="size-4" /> New conversation</Button>
        <div className="mt-2 px-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">History</div>
        <div className="max-h-[60vh] space-y-0.5 overflow-y-auto">
          {sorted.length === 0 && <div className="px-2 py-3 text-[12.5px] text-muted-foreground">Your conversations will appear here.</div>}
          {sorted.map((c) => (
            <div key={c.id} className={cn("group flex items-center gap-1 rounded-md pr-1 hover:bg-accent/60", convId === c.id && "bg-accent")}>
              <button className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-[13px]" onClick={() => openConversation(c)} title={c.title}>{c.title}</button>
              <button aria-label="Delete conversation" className="rounded p-1 text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive focus:opacity-100" onClick={() => setConfirmDelete(c)}><Trash2 className="size-3.5" /></button>
            </div>
          ))}
        </div>
      </aside>

      <section className="flex min-w-0 min-h-[calc(100dvh-220px)] flex-col surface rounded-xl border">
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-muted-foreground">
            <Info className="size-3.5 shrink-0" />
            <span className="truncate">{compareMode ? "Comparing answers side by side. Each AI gets the same question and the data it's allowed to read." : def ? `${def.product} answers through your ${def.vendor} API key, using only the OwnerOS data you share.` : local ? (mode === "demo" ? "Demo mode: answers come from built-in rules over the demo data." : "The AI model isn't configured, so answers come from built-in rules over your data.") : "Answers use only your OwnerOS data. Check important numbers before acting."}</span>
          </div>
          <Button variant="ghost" size="xs" className="lg:hidden" onClick={newChat}><MessageSquarePlus className="size-3.5" /> New</Button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-5 sm:px-6">
          {messages.length === 0 && compare.rounds.length === 0 && (
            <div className="mx-auto max-w-xl py-8 text-center">
              <div className="mx-auto grid size-11 place-items-center rounded-xl bg-brand-soft text-brand"><Sparkles className="size-5" /></div>
              <h2 className="mt-3 text-[17px] font-semibold">Ask about {business?.name ?? "your business"}</h2>
              <p className="mt-1 text-[13px] text-muted-foreground text-pretty">I read your financials, clients, tasks, team, goals and documents. I can suggest tasks, but I never create anything, send email or move money without you.</p>
              <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {SUGGESTED.map((s) => (
                  <button key={s} onClick={() => ask(s)} className="rounded-lg border px-3 py-2 text-left text-[13px] transition hover:bg-accent/50">{s}</button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => <Message key={m.id} m={m} onCreate={createTask} onSave={saveRec} />)}
          {busy && status !== "streaming" && <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground"><Spinner className="size-3.5" /> {def ? `Asking ${def.product}…` : "Looking at your data…"}</div>}
          {error && !local && <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[12.5px] text-destructive">{def ? `${def.product}: ` : "Something went wrong: "}{errorText(error).slice(0, 300)} {def && <Link href="/integrations?tab=ai" className="font-medium underline underline-offset-2">Check the connection</Link>}</div>}
          {compare.rounds.length > 0 && <CompareRounds compare={compare} onContinue={continueInChat} renderProposal={(p, i) => <ProposalCard key={i} p={p} onCreate={createTask} />} />}
          <div ref={endRef} />
        </div>

        <form className="border-t p-3" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {!compareMode && (
              <>
                <SimpleSelect className="h-8 w-auto min-w-40 text-[12.5px]" value={choice}
                  onChange={(v) => { if (!v) return; touched.current = true; setChoice(v as AiChoice); setModel(undefined); }}
                  options={[{ value: "owneros", label: "OwnerOS AI" }, ...AI_PROVIDERS.filter((p) => connected.some((c) => c.provider === p.id)).map((p) => ({ value: p.id, label: `${p.product} · ${p.vendor}` }))]} />
                {def && conn && (
                  <SimpleSelect className="h-8 w-auto min-w-40 text-[12.5px]" value={model ?? conn.default_model ?? def.defaultModel}
                    onChange={(v) => setModel(v ?? undefined)}
                    options={((conn.models.length ? conn.models : def.models) as { id: string; name?: string }[]).map((m) => ({ value: m.id, label: def.models.find((k) => k.id === m.id)?.label ?? m.name ?? m.id }))} />
                )}
              </>
            )}
            {compareMode && (
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="AIs to compare">
                {compareOptions.map((o) => {
                  const on = targets.includes(o.id);
                  return <button type="button" key={o.id} aria-pressed={on} onClick={() => setTargets((t) => (on ? t.filter((x) => x !== o.id) : [...t, o.id]))} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] transition-colors", on ? "border-brand/40 bg-brand-soft text-brand" : "text-muted-foreground hover:bg-accent")}><BrandLogo id={o.id} size={16} className="rounded" /> {o.label}{on && <Check className="size-3" />}</button>;
                })}
              </div>
            )}
            <Button type="button" size="sm" variant={compareMode ? "secondary" : "ghost"} className="h-8" disabled={!compareMode && compareOptions.length < 2}
              title={compareOptions.length < 2 ? "Connect at least two AI providers in Integrations to compare answers" : undefined}
              onClick={() => setCompareMode((v) => !v)} aria-pressed={compareMode}>
              <Columns3 className="size-3.5" /> {compareMode ? "Comparing" : "Compare AIs"}
            </Button>
            {connected.length === 0 && <Link href="/integrations?tab=ai" className="ml-auto inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground">Connect ChatGPT, Claude or Grok <ExternalLink className="size-3" /></Link>}
          </div>
          {(def || compareMode) && (
            <p className="mb-2 text-[11.5px] text-muted-foreground">
              {compareMode ? "External providers" : `Questions go to ${def!.vendor}`} through your own API key{compareMode ? "s" : ""}. They can read: {shared.length ? shared.join(", ") : "none of your business data"}. <Link href="/integrations?tab=ai" className="underline underline-offset-2">Change</Link>
            </p>
          )}
          <div className="flex items-end gap-2 rounded-xl border bg-background p-2 focus-within:ring-2 focus-within:ring-ring/30">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(input); } }}
              placeholder={compareMode ? "Ask several AIs the same question…" : def ? `Ask ${def.product} about your business…` : "Ask anything about your business…"}
              rows={1}
              maxLength={2000}
              className="max-h-40 min-h-9 resize-none border-0 bg-transparent p-1.5 shadow-none focus-visible:ring-0"
            />
            {status === "streaming" || status === "submitted" ? (
              <Button type="button" size="icon" variant="outline" aria-label="Stop" onClick={() => stop()}><Square className="size-3.5" /></Button>
            ) : (
              <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim() || busy}><ArrowUp className="size-4" /></Button>
            )}
          </div>
        </form>
      </section>

      <ConfirmDialog
        open={!!confirmDelete}
        onOpenChange={(o) => !o && setConfirmDelete(null)}
        title="Delete this conversation?"
        description="The messages are removed for good. Tasks you created from it stay."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => { if (confirmDelete) await deleteConversation(confirmDelete); }}
      />
    </div>
  );
}

export default function AiPage() {
  return (
    <RequireRole roles={["owner", "manager"]}>
      <PageHeader title={<span className="inline-flex items-center gap-2">OwnerOS AI <DemoTag /></span>} description="Your business assistant. It answers from your own data, labels estimates, and asks before doing anything." />
      <React.Suspense fallback={null}><AiChat /></React.Suspense>
    </RequireRole>
  );
}
