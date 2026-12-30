"use client";
import * as React from "react";
import type { DataAdapter, NewRow, Row } from "./adapter";
import type { TableName } from "../types";
import { TRIGGER_TABLE } from "../automations";

type Listener = () => void;
interface Slot<T> {
  data: T[] | null;
  error: string | null;
  loading: boolean;
  promise: Promise<void> | null;
}

/**
 * Shared client cache. Every screen reads tables through this store, so a change anywhere
 * (e.g. clocking in, completing a task) is reflected everywhere instantly.
 */
export class DataStore {
  private slots = new Map<TableName, Slot<unknown>>();
  private listeners = new Map<TableName, Set<Listener>>();
  constructor(public adapter: DataAdapter, public businessId: string) {}

  private slot<T extends TableName>(t: T): Slot<Row<T>> {
    let s = this.slots.get(t);
    if (!s) {
      s = { data: null, error: null, loading: false, promise: null };
      this.slots.set(t, s);
    }
    return s as Slot<Row<T>>;
  }

  /** Current rows for a table (empty until loaded). */
  get<T extends TableName>(t: T): Row<T>[] {
    return (this.slot(t).data ?? []) as Row<T>[];
  }

  snapshot<T extends TableName>(t: T): Slot<Row<T>> {
    return this.slot(t);
  }

  subscribe(t: TableName, fn: Listener) {
    let set = this.listeners.get(t);
    if (!set) this.listeners.set(t, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  private emit(t: TableName) {
    const s = this.slots.get(t);
    if (s) this.slots.set(t, { ...s }); // new identity for useSyncExternalStore
    this.listeners.get(t)?.forEach((fn) => fn());
  }

  load<T extends TableName>(t: T, force = false): Promise<void> {
    const s = this.slot(t);
    if (s.promise && !force) return s.promise;
    if (s.data && !force) return Promise.resolve();
    const p = this.adapter
      .list(t, this.businessId)
      .then((rows) => {
        this.slots.set(t, { data: rows, error: null, loading: false, promise: p });
        this.emit(t);
      })
      .catch((e: Error) => {
        this.slots.set(t, { data: this.slot(t).data, error: e.message, loading: false, promise: null });
        this.emit(t);
      });
    this.slots.set(t, { ...s, loading: true, promise: p });
    return p;
  }

  private setData<T extends TableName>(t: T, fn: (rows: Row<T>[]) => Row<T>[]) {
    const s = this.slot(t);
    this.slots.set(t, { ...s, data: fn((s.data ?? []) as Row<T>[]) });
    this.emit(t);
  }

  async insert<T extends TableName>(t: T, row: NewRow<T>): Promise<Row<T>> {
    const created = await this.adapter.insert(t, this.businessId, row);
    this.setData(t, (rows) => [created, ...rows]);
    await this.showAutomationResults(t);
    return created;
  }

  async insertMany<T extends TableName>(t: T, rows: NewRow<T>[]): Promise<Row<T>[]> {
    const created = await this.adapter.insertMany(t, this.businessId, rows);
    this.setData(t, (cur) => [...created, ...cur]);
    return created;
  }

  async update<T extends TableName>(t: T, id: string, patch: Partial<Row<T>>): Promise<Row<T>> {
    // optimistic
    const prev = this.slot(t).data;
    this.setData(t, (rows) => rows.map((r) => ((r as { id: string }).id === id ? ({ ...r, ...patch } as Row<T>) : r)));
    try {
      const updated = await this.adapter.update(t, id, patch);
      this.setData(t, (rows) => rows.map((r) => ((r as { id: string }).id === id ? updated : r)));
      if (t === "time_entries") void this.load("audit_logs", true);
      await this.showAutomationResults(t);
      return updated;
    } catch (e) {
      this.slots.set(t, { ...this.slot(t), data: prev });
      this.emit(t);
      throw e;
    }
  }

  async remove<T extends TableName>(t: T, id: string): Promise<void> {
    await this.adapter.remove(t, id);
    this.setData(t, (rows) => rows.filter((r) => (r as { id: string }).id !== id));
    if (t === "tasks") void this.load("task_assignments", true);
    if (t === "automations") void this.load("automation_runs", true);
  }

  /** Automations run next to the data (in the database when live), so reload what one may have just changed. */
  private async showAutomationResults(t: TableName) {
    if (!Object.values(TRIGGER_TABLE).includes(t)) return;
    await this.load("automations");
    if (!this.get("automations").some((a) => a.enabled && TRIGGER_TABLE[a.trigger_type] === t)) return;
    await this.refreshAutomationResults();
  }

  private refreshAutomationResults() {
    const touched: TableName[] = ["automation_runs", "projects", "tasks", "task_assignments", "invoices", "clients", "notifications"];
    return this.refresh(...touched.filter((x) => x === "automation_runs" || this.slot(x).data));
  }

  async retryAutomation(runId: string) {
    await this.adapter.retryAutomation(runId);
    await this.refreshAutomationResults();
  }

  /** Clock actions run server-side in live mode (server timestamps, one active session per employee). */
  async clock(action: "clock_in" | "clock_out" | "start_break" | "end_break", employeeId: string) {
    const r = await this.adapter.clock(action, this.businessId, employeeId);
    await this.refresh("time_entries", "break_records");
    return r;
  }

  async flagEntry(entryId: string, reason: string) {
    await this.adapter.flagEntry(this.businessId, entryId, reason);
    await this.refresh("time_entries");
  }

  refresh(...tables: TableName[]) {
    return Promise.all(tables.map((t) => this.load(t, true)));
  }
}

const StoreContext = React.createContext<DataStore | null>(null);

export function StoreProvider({ store, children }: { store: DataStore; children: React.ReactNode }) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const s = React.useContext(StoreContext);
  if (!s) throw new Error("useStore must be used inside StoreProvider");
  return s;
}

export function useTable<T extends TableName>(t: T) {
  const store = useStore();
  const snap = React.useSyncExternalStore(
    (fn) => store.subscribe(t, fn),
    () => store.snapshot(t),
    () => store.snapshot(t),
  );
  React.useEffect(() => {
    void store.load(t);
  }, [store, t]);
  return {
    data: (snap.data ?? []) as Row<T>[],
    loading: snap.data == null && !snap.error,
    error: snap.error,
    reload: () => store.load(t, true),
  };
}
