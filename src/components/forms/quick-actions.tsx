"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, UserPlus, Receipt, Wallet, ListChecks, UserRoundPlus, CalendarPlus, Upload, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useSession } from "@/lib/session";
import { ClientForm } from "./client-form";
import { InvoiceForm } from "./invoice-form";
import { ExpenseForm } from "./expense-form";
import { TaskForm, type TaskDefaults } from "./task-form";
import { EmployeeForm } from "./employee-form";
import { EventForm, type EventDefaults } from "./event-form";
import { DocumentForm } from "./document-form";

export type QuickKind = "client" | "invoice" | "expense" | "task" | "employee" | "meeting" | "document";
interface Ctx {
  open: (kind: QuickKind, opts?: { task?: TaskDefaults; event?: EventDefaults; clientId?: string | null }) => void;
}
const QuickCtx = React.createContext<Ctx>({ open: () => {} });
export const useQuickActions = () => React.useContext(QuickCtx);

export const QUICK_ACTIONS: { kind: QuickKind | "ai"; label: string; icon: React.ComponentType<{ className?: string }>; ownerOnly?: boolean }[] = [
  { kind: "client", label: "Add a client", icon: UserPlus },
  { kind: "invoice", label: "Create an invoice", icon: Receipt, ownerOnly: true },
  { kind: "expense", label: "Add an expense", icon: Wallet, ownerOnly: true },
  { kind: "task", label: "Assign a task", icon: ListChecks },
  { kind: "employee", label: "Add an employee", icon: UserRoundPlus },
  { kind: "meeting", label: "Schedule a meeting", icon: CalendarPlus },
  { kind: "document", label: "Upload a document", icon: Upload },
  { kind: "ai", label: "Ask OwnerOS AI", icon: Sparkles },
];

export function QuickActionsProvider({ children }: { children: React.ReactNode }) {
  const [kind, setKind] = React.useState<QuickKind | null>(null);
  const [taskDefaults, setTaskDefaults] = React.useState<TaskDefaults | undefined>();
  const [eventDefaults, setEventDefaults] = React.useState<EventDefaults | undefined>();
  const [clientId, setClientId] = React.useState<string | null>(null);
  const value = React.useMemo<Ctx>(
    () => ({
      open: (k, opts) => {
        setTaskDefaults(opts?.task);
        setEventDefaults(opts?.event);
        setClientId(opts?.clientId ?? null);
        setKind(k);
      },
    }),
    [],
  );
  const close = (o: boolean) => !o && setKind(null);
  return (
    <QuickCtx.Provider value={value}>
      {children}
      <ClientForm open={kind === "client"} onOpenChange={close} />
      <InvoiceForm open={kind === "invoice"} onOpenChange={close} defaultClientId={clientId} />
      <ExpenseForm open={kind === "expense"} onOpenChange={close} />
      <TaskForm open={kind === "task"} onOpenChange={close} defaults={taskDefaults} />
      <EmployeeForm open={kind === "employee"} onOpenChange={close} />
      <EventForm open={kind === "meeting"} onOpenChange={close} defaults={eventDefaults} />
      <DocumentForm open={kind === "document"} onOpenChange={close} />
    </QuickCtx.Provider>
  );
}

export function QuickCreateButton() {
  const { open } = useQuickActions();
  const { role } = useSession();
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" className="gap-1.5">
          <Plus className="size-3.5" /> <span className="hidden sm:inline">New</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {QUICK_ACTIONS.filter((a) => !a.ownerOnly || role === "owner").map((a, i, arr) => (
          <React.Fragment key={a.kind}>
            {a.kind === "ai" && i > 0 && arr.length > 1 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => (a.kind === "ai" ? router.push("/ai") : open(a.kind))}>
              <a.icon /> {a.label}
            </DropdownMenuItem>
          </React.Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
