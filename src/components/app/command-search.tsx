"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Search, Users, ListChecks, Receipt, FileText, UserCircle, CornerDownLeft } from "lucide-react";
import { Dialog as D } from "radix-ui";
import { useTable } from "@/lib/data/store";
import { OWNER_NAV } from "./nav";
import { useSession } from "@/lib/session";
import { cn } from "@/lib/utils";

interface Result {
  id: string;
  label: string;
  sub?: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  group: string;
}

export function CommandSearch() {
  const [open, setOpen] = React.useState(false);
  const [q, setQ] = React.useState("");
  const [idx, setIdx] = React.useState(0);
  const router = useRouter();
  const { role } = useSession();
  const clients = useTable("clients").data;
  const tasks = useTable("tasks").data;
  const invoices = useTable("invoices").data;
  const docs = useTable("documents").data;
  const employees = useTable("employees").data;

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = React.useMemo<Result[]>(() => {
    const s = q.trim().toLowerCase();
    const pages = OWNER_NAV.filter((n) => n.roles.includes(role)).map((n) => ({ id: n.href, label: n.label, href: n.href, icon: n.icon, group: "Go to" }));
    if (!s) return pages.slice(0, 8);
    const m = (t: string | null | undefined) => (t ?? "").toLowerCase().includes(s);
    return [
      ...pages.filter((p) => m(p.label)),
      ...clients.filter((c) => m(c.name) || m(c.company) || m(c.email)).slice(0, 5).map((c) => ({ id: c.id, label: c.name, sub: c.company ?? undefined, href: `/clients?client=${c.id}`, icon: Users, group: "Clients" })),
      ...tasks.filter((t) => m(t.title)).slice(0, 5).map((t) => ({ id: t.id, label: t.title, href: `/tasks?task=${t.id}`, icon: ListChecks, group: "Tasks" })),
      ...(role === "owner" ? invoices.filter((i) => m(i.number)).slice(0, 4).map((i) => ({ id: i.id, label: i.number, href: `/financials?tab=invoices&invoice=${i.id}`, icon: Receipt, group: "Invoices" })) : []),
      ...docs.filter((d) => m(d.name) || d.tags.some(m)).slice(0, 4).map((d) => ({ id: d.id, label: d.name, sub: d.category, href: `/vault?doc=${d.id}`, icon: FileText, group: "Documents" })),
      ...employees.filter((e) => m(e.full_name) || m(e.title)).slice(0, 4).map((e) => ({ id: e.id, label: e.full_name, sub: e.title ?? undefined, href: `/team?employee=${e.id}`, icon: UserCircle, group: "Team" })),
    ];
  }, [q, clients, tasks, invoices, docs, employees, role]);

  const go = (r: Result) => {
    setOpen(false);
    setQ("");
    router.push(r.href);
  };

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex h-8 w-full max-w-72 items-center gap-2 rounded-lg border bg-card px-2.5 text-[13px] text-muted-foreground shadow-[inset_0_1px_0_var(--edge-light)] transition duration-200 hover:border-border-strong hover:text-foreground"
      >
        <Search className="size-3.5" />
        <span className="flex-1 text-left">Search…</span>
        <kbd className="hidden rounded border bg-muted px-1.5 text-[10px] font-medium sm:inline">⌘K</kbd>
      </button>
      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-50 bg-[#04050a]/50 backdrop-blur-[3px] data-[state=open]:animate-in data-[state=open]:fade-in-0" />
          <D.Content className="fixed top-[14vh] left-1/2 z-50 w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 overflow-hidden rounded-xl border border-border-strong floating data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98]">
            <D.Title className="sr-only">Search</D.Title>
            <div className="flex items-center gap-2 border-b px-4">
              <Search className="size-4 text-muted-foreground" />
              <input
                autoFocus
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") setIdx((i) => Math.min(results.length - 1, i + 1));
                  if (e.key === "ArrowUp") setIdx((i) => Math.max(0, i - 1));
                  if (e.key === "Enter" && results[idx]) go(results[idx]);
                }}
                placeholder="Search clients, tasks, invoices, documents, people…"
                className="h-12 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            <div className="max-h-80 overflow-y-auto p-1.5 scrollbar-thin">
              {results.length === 0 && <div className="px-3 py-8 text-center text-sm text-muted-foreground">No results for “{q}”</div>}
              {results.map((r, i) => {
                const Icon = r.icon;
                const showGroup = i === 0 || results[i - 1].group !== r.group;
                return (
                  <React.Fragment key={r.group + r.id}>
                    {showGroup && <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-muted-foreground">{r.group}</div>}
                    <button
                      onMouseEnter={() => setIdx(i)}
                      onClick={() => go(r)}
                      className={cn("flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px]", i === idx && "bg-accent")}
                    >
                      <Icon className="size-4 text-muted-foreground" />
                      <span className="flex-1 truncate">{r.label}</span>
                      {r.sub && <span className="truncate text-xs text-muted-foreground">{r.sub}</span>}
                      {i === idx && <CornerDownLeft className="size-3.5 text-muted-foreground" />}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </D.Content>
        </D.Portal>
      </D.Root>
    </>
  );
}
