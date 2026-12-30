import { addDays, format } from "date-fns";
import type {
  Automation, AutomationAction, AutomationResult, AutomationTask, AutomationTrigger, ClientStatus, TableName, Tables,
} from "./types";
import { uid } from "./utils";

export const TRIGGER_TABLE: Record<AutomationTrigger, TableName> = {
  deal_stage: "deals",
  client_status: "clients",
  project_completed: "projects",
  invoice_paid: "invoices",
  employee_added: "employees",
};

export const TRIGGERS: { value: AutomationTrigger; label: string; vars: string[] }[] = [
  { value: "deal_stage", label: "A deal reaches a stage", vars: ["deal", "client"] },
  { value: "client_status", label: "A client becomes…", vars: ["client"] },
  { value: "project_completed", label: "A project is completed", vars: ["project", "client"] },
  { value: "invoice_paid", label: "An invoice is fully paid", vars: ["invoice", "client", "project"] },
  { value: "employee_added", label: "Someone joins the team", vars: ["employee"] },
];

export const CLIENT_STATUSES: { value: ClientStatus; label: string }[] = [
  { value: "lead", label: "Lead" },
  { value: "prospect", label: "Prospect" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "former", label: "Former" },
];

export const ACTION_LABEL: Record<AutomationAction["type"], string> = {
  create_project: "Create a project",
  create_tasks: "Add tasks",
  create_invoice: "Draft an invoice",
  update_client: "Update the client's status",
  notify: "Notify owners and managers",
};

/** Actions that make sense for a trigger. Invoices need a deal's value; hires have no client. */
export function actionsFor(trigger: AutomationTrigger): AutomationAction["type"][] {
  if (trigger === "employee_added") return ["create_tasks", "notify"];
  return ["create_project", "create_tasks", ...(trigger === "deal_stage" ? (["create_invoice"] as const) : []), "update_client", "notify"];
}

export const newTask = (title = "", due_days: number | null = 3): AutomationTask => ({ title, due_days, priority: "medium", assignee_id: null });

export function newAction(type: AutomationAction["type"], trigger: AutomationTrigger): AutomationAction {
  switch (type) {
    case "create_project": return { type, name: trigger === "deal_stage" ? "{deal}" : "{client}", due_days: 30 };
    case "create_tasks": return { type, tasks: [newTask()] };
    case "create_invoice": return { type, percent: 100, due_days: 30 };
    case "update_client": return { type, status: "active" };
    case "notify": return { type, message: "" };
  }
}

export type AutomationDraft = Pick<Automation, "name" | "trigger_type" | "trigger_config" | "actions">;

/** Ready-made starting points. A stage left empty is filled with the business's own "won" stage. */
export const RECIPES: (AutomationDraft & { description: string })[] = [
  {
    name: "Kick off won deals",
    description: "Creates the project, the first tasks and a draft invoice for the deal's value.",
    trigger_type: "deal_stage",
    trigger_config: {},
    actions: [
      { type: "create_project", name: "{deal}", due_days: 60 },
      { type: "create_tasks", tasks: [newTask("Send a welcome note to {client}", 1), newTask("Schedule the kickoff meeting with {client}", 2), newTask("Write the project plan for {deal}", 5)] },
      { type: "create_invoice", percent: 100, due_days: 30 },
    ],
  },
  {
    name: "Respond to new leads",
    description: "Adds follow-up tasks as soon as a lead comes in, so nobody waits for a reply.",
    trigger_type: "client_status",
    trigger_config: { status: "lead" },
    actions: [{ type: "create_tasks", tasks: [{ ...newTask("Reply to {client}", 1), priority: "high" }, newTask("Follow up with {client} if there's no answer", 4)] }],
  },
  {
    name: "Wrap up finished projects",
    description: "Reminds you to ask for a review and look for the next piece of work.",
    trigger_type: "project_completed",
    trigger_config: {},
    actions: [{ type: "create_tasks", tasks: [newTask("Check that {project} is fully invoiced", 1), newTask("Ask {client} for a review", 3), newTask("Suggest next steps to {client}", 14)] }],
  },
  {
    name: "Thank clients who pay",
    description: "Tells you an invoice was paid and adds a task to say thanks.",
    trigger_type: "invoice_paid",
    trigger_config: {},
    actions: [{ type: "notify", message: "{client} paid {invoice}" }, { type: "create_tasks", tasks: [{ ...newTask("Thank {client} for paying {invoice}", 1), priority: "low" }] }],
  },
  {
    name: "Onboard new hires",
    description: "Adds the first-week checklist when someone joins the team.",
    trigger_type: "employee_added",
    trigger_config: {},
    actions: [{ type: "create_tasks", tasks: [newTask("Set up accounts and equipment for {employee}", 1), newTask("Collect paperwork from {employee}", 3), newTask("First-week check-in with {employee}", 7)] }],
  },
];

/** The stage that means "won". Stage names are editable, so return null rather than guess wrongly. */
export function wonStage(stages: string[]): string | null {
  return stages.find((s) => s === "Active Client") ?? stages.find((s) => /\bwon\b/i.test(s)) ?? null;
}

export function describeTrigger(a: Pick<Automation, "trigger_type" | "trigger_config">): string {
  switch (a.trigger_type) {
    case "deal_stage": return `When a deal reaches “${a.trigger_config.stage ?? "a stage"}”`;
    case "client_status": return `When a client becomes ${a.trigger_config.status ?? "a status"}`;
    case "project_completed": return "When a project is completed";
    case "invoice_paid": return "When an invoice is fully paid";
    case "employee_added": return "When someone joins the team";
  }
}

export function describeAction(a: AutomationAction): string {
  switch (a.type) {
    case "create_project": return "Create a project";
    case "create_tasks": return `Add ${a.tasks.length} task${a.tasks.length === 1 ? "" : "s"}`;
    case "create_invoice": return a.percent < 100 ? `Draft a ${a.percent}% invoice` : "Draft an invoice";
    case "update_client": return `Set client to ${a.status}`;
    case "notify": return "Send a notification";
  }
}

/** First problem with a draft in plain words, or null when it can be saved. */
export function validateAutomation(a: AutomationDraft): string | null {
  if (!a.name.trim()) return "Give the automation a name.";
  if (a.name.trim().length > 120) return "Keep the name under 120 characters.";
  if (a.trigger_type === "deal_stage" && !a.trigger_config.stage) return "Choose the deal stage that starts this.";
  if (a.trigger_type === "client_status" && !a.trigger_config.status) return "Choose the client status that starts this.";
  if (!a.actions.length) return "Add at least one step.";
  if (a.actions.length > 10) return "Use at most 10 steps.";
  const badDays = (d: number | null) => d != null && (!Number.isInteger(d) || d < 0 || d > 3650);
  for (const x of a.actions) {
    if (!actionsFor(a.trigger_type).includes(x.type)) return `“${ACTION_LABEL[x.type]}” doesn't work with this trigger. Remove that step.`;
    if (x.type === "create_project" && !x.name.trim()) return "Give the project a name.";
    if (x.type === "notify" && !x.message.trim()) return "Write the notification message.";
    if (x.type === "create_tasks") {
      if (!x.tasks.length || x.tasks.some((t) => !t.title.trim())) return "Every task needs a name.";
      if (x.tasks.length > 20) return "Use at most 20 tasks per step.";
      if (x.tasks.some((t) => badDays(t.due_days))) return "Due days must be a whole number, zero or more.";
    }
    if (x.type === "create_invoice" && !(x.percent >= 1 && x.percent <= 100)) return "The invoice share must be between 1% and 100%.";
    if ((x.type === "create_project" || x.type === "create_invoice") && badDays(x.due_days)) return "Due days must be a whole number, zero or more.";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Demo engine. Live workspaces run the same rules inside Postgres (migration 0009); keep the two in step.
// ---------------------------------------------------------------------------
type Db = { [K in TableName]: Tables[K][] };
type AnyRow = Record<string, unknown>;

export function fillTemplate(text: string, vars: Record<string, string>) {
  return Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(v), text).trim();
}

export function matches(a: Automation, table: TableName, before: AnyRow | null, after: AnyRow): boolean {
  if (!a.enabled || TRIGGER_TABLE[a.trigger_type] !== table) return false;
  const became = (field: string, value: unknown) => value != null && after[field] === value && before?.[field] !== value;
  switch (a.trigger_type) {
    case "deal_stage": return became("stage", a.trigger_config.stage);
    case "client_status": return became("status", a.trigger_config.status);
    case "project_completed": return !!before && became("status", "completed");
    case "invoice_paid": return !!before && became("status", "paid");
    case "employee_added": return !before;
  }
}

export function runMatchingAutomations(db: Db, table: TableName, before: unknown, after: unknown) {
  const hits = db.automations.filter((a) => matches(a, table, before as AnyRow | null, after as AnyRow));
  for (const a of hits.sort((x, y) => x.created_at.localeCompare(y.created_at))) runAutomation(db, a, (after as { id: string }).id);
}

export function runAutomation(db: Db, a: Automation, recordId: string) {
  if (db.automation_runs.some((r) => r.automation_id === a.id && r.record_id === recordId && r.status === "done")) return;
  const now = new Date();
  const day = (n: number | null) => (n == null ? null : format(addDays(now, n), "yyyy-MM-dd"));
  const today = format(now, "yyyy-MM-dd");
  const base = () => ({ id: uid(), business_id: a.business_id, created_at: now.toISOString() });
  const record = (db[TRIGGER_TABLE[a.trigger_type]] as unknown as (AnyRow & { id: string })[]).find((r) => r.id === recordId);
  if (!record) return;
  const label = String(record.title ?? record.number ?? record.full_name ?? (a.trigger_type === "client_status" ? record.company ?? record.name : record.name));
  const clientId = (a.trigger_type === "client_status" ? recordId : (record.client_id as string | null)) ?? null;
  let projectId = (a.trigger_type === "project_completed" ? recordId : (record.project_id as string | null)) ?? null;
  const client = db.clients.find((c) => c.id === clientId);
  const vars: Record<string, string> = {
    client: client ? client.company ?? client.name : "the client",
    deal: a.trigger_type === "deal_stage" ? label : "the deal",
    project: db.projects.find((p) => p.id === projectId)?.name ?? "the project",
    invoice: a.trigger_type === "invoice_paid" ? label : "the invoice",
    employee: a.trigger_type === "employee_added" ? label : "the new hire",
  };
  const results: AutomationResult[] = [];
  const note = (title: string, body: string, link: string, employee_id: string | null = null, kind = "automation") => {
    const n = { ...base(), user_id: null, employee_id, kind, title, body, link, read: false };
    db.notifications.unshift(n);
    return n.id;
  };

  for (const act of a.actions) {
    if (act.type === "create_project") {
      const p: Tables["projects"] = { ...base(), client_id: clientId, name: fillTemplate(act.name, vars).slice(0, 300), description: null, status: "active", start_date: today, due_date: day(act.due_days), budget: null, member_ids: [] };
      db.projects.unshift(p);
      projectId = p.id;
      vars.project = p.name;
      results.push({ type: "project", id: p.id, label: p.name });
    } else if (act.type === "create_tasks") {
      for (const t of act.tasks.slice(0, 20)) {
        const title = fillTemplate(t.title, vars).slice(0, 300);
        if (!title) continue;
        const who = db.employees.find((e) => e.id === t.assignee_id && e.status !== "inactive");
        const due = day(t.due_days);
        const row: Tables["tasks"] = { ...base(), project_id: projectId, client_id: clientId, title, description: null, priority: t.priority, status: who ? "assigned" : "not_started", start_date: today, due_date: due, estimated_hours: null, notes: null, attachments: [], recurring: null, position: 0, created_by: "Automation", completed_at: null };
        db.tasks.unshift(row);
        if (who) {
          db.task_assignments.unshift({ ...base(), task_id: row.id, employee_id: who.id });
          note(`New task: ${title}`, `Assigned automatically${due ? ` · due ${due}` : ""}`, "/portal/tasks", who.id, "task_assigned");
        }
        results.push({ type: "task", id: row.id, label: title });
      }
    } else if (act.type === "create_invoice") {
      const total = Math.round(Number(record.value ?? 0) * act.percent) / 100;
      if (a.trigger_type !== "deal_stage" || !(total > 0)) {
        results.push({ type: "skipped", label: "No invoice: the deal has no value" });
        continue;
      }
      const nums = db.invoices.map((i) => parseInt(i.number.replace(/\D/g, ""), 10)).filter((n) => !Number.isNaN(n));
      const number = `INV-${(nums.length ? Math.max(...nums) : 1000) + 1}`;
      const description = `${vars.deal}${act.percent < 100 ? ` (${act.percent}%)` : ""}`;
      const inv: Tables["invoices"] = { ...base(), client_id: clientId, project_id: projectId, number, issue_date: today, due_date: day(act.due_days)!, status: "draft", items: [{ description, quantity: 1, unit_price: total, product_id: null }], tax_rate: 0, total, amount_paid: 0, notes: null, source: "demo" };
      db.invoices.unshift(inv);
      vars.invoice = number;
      results.push({ type: "invoice", id: inv.id, label: number });
    } else if (act.type === "update_client") {
      if (!client) {
        results.push({ type: "skipped", label: "Client not updated: none is linked" });
        continue;
      }
      client.status = act.status;
      results.push({ type: "client", id: client.id, label: `${vars.client} set to ${act.status}` });
    } else {
      const title = fillTemplate(act.message, vars).slice(0, 300);
      results.push({ type: "notification", id: note(title, `From your automation "${a.name}"`, "/dashboard"), label: title });
    }
  }

  const made = results.filter((r) => r.type !== "skipped");
  if (made.length && !made.some((r) => r.type === "notification")) {
    const has = (t: AutomationResult["type"]) => made.some((r) => r.type === t);
    const tasks = made.filter((r) => r.type === "task").length;
    const words: Partial<Record<AutomationResult["type"], string>> = { project: "a project", invoice: "a draft invoice", client: "a client update", task: `${tasks} task${tasks === 1 ? "" : "s"}` };
    const body = [...new Set(made.map((r) => words[r.type]))].join(", ");
    note(`${a.name}: ${label}`, `Automatically added ${body}`, has("project") || has("task") ? "/tasks" : has("client") ? "/clients" : "/financials?tab=invoices");
  }
  db.automation_runs.unshift({ ...base(), automation_id: a.id, record_id: recordId, record_label: label, status: made.length ? "done" : "skipped", results, error: null });
}
