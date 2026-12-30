import type { DataAdapter, NewRow, Row, ClockResult } from "./adapter";
import type { TableName } from "../types";
import { readAll } from "./paged";
import { getSupabase } from "./supabase-client";

const ORDER: Partial<Record<TableName, string>> = {
  notifications: "created_at",
  emails: "received_at",
  time_entries: "clock_in",
  ai_messages: "created_at",
  integration_sync_runs: "started_at",
  bank_transactions: "date",
};

/** Financial totals are only right with every row, and connected accounts can bring in thousands. */
const COMPLETE: TableName[] = ["invoices", "payments", "expenses", "financial_records", "bank_transactions"];

export class SupabaseAdapter implements DataAdapter {
  readonly mode = "live" as const;
  private get sb() {
    return getSupabase();
  }

  async list<T extends TableName>(table: T, businessId: string): Promise<Row<T>[]> {
    const col = ORDER[table] ?? "created_at";
    return readAll<Row<T>>((from, to) => this.sb
      .from(table)
      .select("*")
      .eq("business_id", businessId)
      .order(col, { ascending: table === "ai_messages" })
      .order("id")
      .range(from, to), COMPLETE.includes(table) ? 50_000 : 5000);
  }

  async insert<T extends TableName>(table: T, businessId: string, row: NewRow<T>): Promise<Row<T>> {
    const { data, error } = await this.sb
      .from(table)
      .insert({ ...row, business_id: businessId })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return data as Row<T>;
  }

  async insertMany<T extends TableName>(table: T, businessId: string, rows: NewRow<T>[]): Promise<Row<T>[]> {
    if (!rows.length) return [];
    const { data, error } = await this.sb
      .from(table)
      .insert(rows.map((r) => ({ ...r, business_id: businessId })))
      .select();
    if (error) throw new Error(error.message);
    return (data ?? []) as Row<T>[];
  }

  async update<T extends TableName>(table: T, id: string, patch: Partial<Row<T>>): Promise<Row<T>> {
    // business_id and id are never client-updatable
    const clean = { ...patch } as Record<string, unknown>;
    delete clean.id;
    delete clean.business_id;
    delete clean.created_at;
    const { data, error } = await this.sb.from(table).update(clean).eq("id", id).select().single();
    if (error) throw new Error(error.message);
    return data as Row<T>;
  }

  async remove<T extends TableName>(table: T, id: string): Promise<void> {
    const { error } = await this.sb.from(table).delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async clock(action: "clock_in" | "clock_out" | "start_break" | "end_break", businessId: string): Promise<ClockResult> {
    // Server-side functions record timestamps with now() and enforce one active session per employee.
    const { data, error } = await this.sb.rpc(action, { p_business_id: businessId });
    if (error) throw new Error(error.message);
    return { entry: data as ClockResult["entry"] };
  }

  async flagEntry(_businessId: string, entryId: string, reason: string): Promise<void> {
    const { error } = await this.sb.rpc("flag_time_entry", { p_entry: entryId, p_reason: reason });
    if (error) throw new Error(error.message);
  }

  async retryAutomation(runId: string): Promise<void> {
    const { error } = await this.sb.rpc("retry_automation_run", { p_run: runId });
    if (error) throw new Error(error.message);
  }

  async uploadFile(businessId: string, file: File, folder: string): Promise<string> {
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const path = `${businessId}/${folder}/${crypto.randomUUID()}-${safe}`;
    const { error } = await this.sb.storage.from("vault").upload(path, file, { upsert: false });
    if (error) throw new Error(error.message);
    return path;
  }

  async fileUrl(path: string): Promise<string | null> {
    const { data, error } = await this.sb.storage.from("vault").createSignedUrl(path, 60 * 10);
    if (error) return null;
    return data.signedUrl;
  }
}
