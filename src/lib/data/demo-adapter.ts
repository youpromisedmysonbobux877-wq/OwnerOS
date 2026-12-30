import type { DataAdapter, NewRow, Row, ClockResult } from "./adapter";
import type { TableName, Tables, TimeEntry, BreakRecord, Role } from "../types";
import { buildDemoData } from "./seed";
import { uid } from "../utils";
import { runAutomation, runMatchingAutomations } from "../automations";

type Db = { [K in TableName]: Tables[K][] };
const KEY = "owneros-demo-v2";

/**
 * Browser-only adapter for the demo workspace. Data lives in localStorage on this device,
 * so visitors can try every feature without an account. Never used when signed in.
 */
export class DemoAdapter implements DataAdapter {
  readonly mode = "demo" as const;
  private db: Db;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  /** The demo mirrors the database's row-level security for the employee view, so the portal shows exactly what a real employee could see. */
  constructor(private viewer: { role: Role; employeeId: string | null } = { role: "owner", employeeId: null }) {
    this.db = this.load();
  }

  private load(): Db {
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Db;
          const fresh = buildDemoData();
          for (const k of Object.keys(fresh) as TableName[]) if (!parsed[k]) (parsed as Record<string, unknown>)[k] = fresh[k];
          return parsed;
        }
      } catch {
        /* fall through to fresh seed */
      }
    }
    return buildDemoData();
  }

  private persist() {
    if (typeof window === "undefined") return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        window.localStorage.setItem(KEY, JSON.stringify(this.db));
      } catch {
        /* storage full: keep in memory */
      }
    }, 150);
  }

  static reset() {
    if (typeof window !== "undefined") window.localStorage.removeItem(KEY);
  }

  private tick<T>(v: T): Promise<T> {
    return new Promise((res) => setTimeout(() => res(structuredClone(v)), 60));
  }

  async list<T extends TableName>(table: T): Promise<Row<T>[]> {
    return this.tick(this.visible(table));
  }

  private visible<T extends TableName>(table: T): Row<T>[] {
    const rows = this.db[table] as Row<T>[];
    if (this.viewer.role !== "employee") return rows;
    const me = this.viewer.employeeId;
    const myTaskIds = new Set(this.db.task_assignments.filter((a) => a.employee_id === me).map((a) => a.task_id));
    const mySheetIds = new Set(this.db.timesheets.filter((t) => t.employee_id === me).map((t) => t.id));
    const myProjectIds = new Set([...this.db.projects.filter((p) => me && p.member_ids.includes(me)).map((p) => p.id), ...this.db.tasks.filter((t) => myTaskIds.has(t.id) && t.project_id).map((t) => t.project_id as string)]);
    const own = (r: unknown) => (r as { employee_id: string | null }).employee_id === me;
    const filters: Partial<Record<TableName, (r: never) => boolean>> = {
      employees: (r: Tables["employees"]) => r.id === me,
      tasks: (r: Tables["tasks"]) => myTaskIds.has(r.id),
      task_assignments: own,
      task_comments: (r: Tables["task_comments"]) => myTaskIds.has(r.task_id),
      projects: (r: Tables["projects"]) => myProjectIds.has(r.id),
      events: (r: Tables["events"]) => !!me && r.attendee_ids.includes(me),
      shifts: own, time_entries: own, break_records: own, timesheets: own,
      timesheet_approvals: (r: Tables["timesheet_approvals"]) => mySheetIds.has(r.timesheet_id),
      documents: (r: Tables["documents"]) => r.access.includes("employee"),
      notifications: own,
    };
    const f = filters[table];
    return f ? rows.filter(f as (r: Row<T>) => boolean) : [];
  }

  async insert<T extends TableName>(table: T, businessId: string, row: NewRow<T>): Promise<Row<T>> {
    const full = { id: uid(), created_at: new Date().toISOString(), ...row, business_id: businessId } as unknown as Row<T>;
    (this.db[table] as Row<T>[]).unshift(full);
    runMatchingAutomations(this.db, table, null, full);
    this.persist();
    return this.tick(full);
  }

  async insertMany<T extends TableName>(table: T, businessId: string, rows: NewRow<T>[]): Promise<Row<T>[]> {
    const out: Row<T>[] = [];
    for (const r of rows) {
      const full = { id: uid(), created_at: new Date().toISOString(), ...r, business_id: businessId } as unknown as Row<T>;
      (this.db[table] as Row<T>[]).unshift(full);
      out.push(full);
    }
    this.persist();
    return this.tick(out);
  }

  async update<T extends TableName>(table: T, id: string, patch: Partial<Row<T>>): Promise<Row<T>> {
    const rows = this.db[table] as (Row<T> & { id: string })[];
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0) throw new Error("Record not found");
    const before = rows[i];
    const after = { ...before, ...patch, id: before.id, business_id: (before as { business_id: string }).business_id };
    rows[i] = after;
    runMatchingAutomations(this.db, table, before, after);
    if (table === "time_entries" && (patch as Partial<TimeEntry>).edit_reason) {
      this.db.audit_logs.unshift({
        id: uid(),
        business_id: (before as { business_id: string }).business_id,
        actor_name: "You (demo)",
        action: "time_entry.edited",
        entity: "time_entries",
        entity_id: id,
        reason: (patch as Partial<TimeEntry>).edit_reason ?? null,
        before: { clock_in: (before as unknown as TimeEntry).clock_in, clock_out: (before as unknown as TimeEntry).clock_out },
        after: { clock_in: (after as unknown as TimeEntry).clock_in, clock_out: (after as unknown as TimeEntry).clock_out },
        created_at: new Date().toISOString(),
      });
    }
    this.persist();
    return this.tick(after);
  }

  async remove<T extends TableName>(table: T, id: string): Promise<void> {
    const rows = this.db[table] as { id: string }[];
    const i = rows.findIndex((r) => r.id === id);
    if (i >= 0) rows.splice(i, 1);
    if (table === "automations") this.db.automation_runs = this.db.automation_runs.filter((r) => r.automation_id !== id);
    if (table === "tasks") this.db.task_assignments = this.db.task_assignments.filter((a) => a.task_id !== id);
    this.persist();
    return this.tick(undefined);
  }

  /** Mirrors the server-side clock functions. In demo mode timestamps come from this browser. */
  async clock(
    action: "clock_in" | "clock_out" | "start_break" | "end_break",
    businessId: string,
    employeeId: string,
  ): Promise<ClockResult> {
    const now = new Date().toISOString();
    const active = this.db.time_entries.find((t) => t.employee_id === employeeId && !t.clock_out);
    const emp = this.db.employees.find((e) => e.id === employeeId);
    const notify = (kind: string, title: string) =>
      this.db.notifications.unshift({ id: uid(), business_id: businessId, user_id: null, employee_id: null, kind, title, body: null, link: "/pulse", read: false, created_at: now });
    if (action === "clock_in") {
      if (active) throw new Error("You're already clocked in. Clock out before starting a new session.");
      const entry: TimeEntry = { id: uid(), business_id: businessId, employee_id: employeeId, project_id: null, clock_in: now, clock_out: null, notes: null, edited: false, edit_reason: null, flagged: false, flag_reason: null, created_at: now };
      this.db.time_entries.unshift(entry);
      notify("clock_in", `${emp?.full_name ?? "An employee"} clocked in`);
      this.persist();
      return this.tick({ entry });
    }
    if (!active) throw new Error("You're not clocked in.");
    const openBreak = this.db.break_records.find((b) => b.time_entry_id === active.id && !b.end_at);
    if (action === "clock_out") {
      if (openBreak) openBreak.end_at = now;
      active.clock_out = now;
      notify("clock_out", `${emp?.full_name ?? "An employee"} clocked out`);
      this.persist();
      return this.tick({ entry: active });
    }
    if (action === "start_break") {
      if (openBreak) throw new Error("A break is already in progress.");
      const br: BreakRecord = { id: uid(), business_id: businessId, time_entry_id: active.id, employee_id: employeeId, start_at: now, end_at: null, paid: false, created_at: now };
      this.db.break_records.unshift(br);
      this.persist();
      return this.tick({ entry: active, breakRecord: br });
    }
    if (!openBreak) throw new Error("No break in progress.");
    openBreak.end_at = now;
    this.persist();
    return this.tick({ entry: active, breakRecord: openBreak });
  }

  async flagEntry(businessId: string, entryId: string, reason: string): Promise<void> {
    const e = this.db.time_entries.find((t) => t.id === entryId);
    if (!e) throw new Error("Time entry not found.");
    e.flagged = true;
    e.flag_reason = reason.slice(0, 1000);
    const emp = this.db.employees.find((x) => x.id === e.employee_id);
    this.db.notifications.unshift({ id: uid(), business_id: businessId, user_id: null, employee_id: null, kind: "time_flag", title: `${emp?.full_name ?? "An employee"} flagged a time entry`, body: reason.slice(0, 200), link: "/team?tab=timesheets", read: false, created_at: new Date().toISOString() });
    this.persist();
    return this.tick(undefined);
  }

  async retryAutomation(runId: string): Promise<void> {
    const run = this.db.automation_runs.find((r) => r.id === runId && r.status !== "done");
    const automation = this.db.automations.find((a) => a.id === run?.automation_id);
    if (!run || !automation) throw new Error("That run can't be retried");
    this.db.automation_runs = this.db.automation_runs.filter((r) => r.id !== runId);
    runAutomation(this.db, automation, run.record_id);
    this.persist();
    return this.tick(undefined);
  }

  async uploadFile(_businessId: string, file: File): Promise<string> {
    // Demo files stay in this browser tab only.
    return URL.createObjectURL(file);
  }

  async fileUrl(path: string): Promise<string | null> {
    return path.startsWith("blob:") ? path : null;
  }
}
