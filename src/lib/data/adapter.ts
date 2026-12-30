import type { TableName, Tables, TimeEntry, BreakRecord } from "../types";

export type Row<T extends TableName> = Tables[T];
export type NewRow<T extends TableName> = Omit<Partial<Row<T>>, "id" | "business_id" | "created_at"> & { id?: string };

export interface ClockResult {
  entry: TimeEntry | null;
  breakRecord?: BreakRecord | null;
}

/**
 * The single data-access contract. The UI never talks to Supabase or localStorage directly.
 * - SupabaseAdapter: live data, protected by Postgres row-level security.
 * - DemoAdapter: browser-only sample data, clearly labeled as demo throughout the UI.
 */
export interface DataAdapter {
  readonly mode: "demo" | "live";
  list<T extends TableName>(table: T, businessId: string): Promise<Row<T>[]>;
  insert<T extends TableName>(table: T, businessId: string, row: NewRow<T>): Promise<Row<T>>;
  insertMany<T extends TableName>(table: T, businessId: string, rows: NewRow<T>[]): Promise<Row<T>[]>;
  update<T extends TableName>(table: T, id: string, patch: Partial<Row<T>>): Promise<Row<T>>;
  remove<T extends TableName>(table: T, id: string): Promise<void>;
  /** Time clock operations. Live mode uses server-side functions with server timestamps. */
  clock(
    action: "clock_in" | "clock_out" | "start_break" | "end_break",
    businessId: string,
    employeeId: string,
  ): Promise<ClockResult>;
  /** Employee flags one of their own entries for correction (server function in live mode). */
  flagEntry(businessId: string, entryId: string, reason: string): Promise<void>;
  /** Runs a failed or skipped automation again for the same record. */
  retryAutomation(runId: string): Promise<void>;
  uploadFile(businessId: string, file: File, folder: string): Promise<string>;
  fileUrl(path: string): Promise<string | null>;
}
