import type { InsightInput } from "../insights";
export type { BusinessSettings, Role } from "../types";

/** Table rows the assistant snapshot needs (everything in InsightInput except settings/currency). */
export type InsightInputTables = Omit<InsightInput, "settings" | "currency">;

export const SNAPSHOT_TABLES = {
  clients: "clients", invoices: "invoices", payments: "payments", expenses: "expenses", records: "financial_records",
  interactions: "client_interactions", deals: "deals", tasks: "tasks", assignments: "task_assignments", employees: "employees",
  events: "events", goals: "goals", milestones: "milestones", documents: "documents", timeEntries: "time_entries",
  timesheets: "timesheets", emails: "emails", projects: "projects",
} as const;

export interface TaskProposal { title: string; description?: string; due_date?: string | null; priority?: "low" | "medium" | "high" | "urgent" }
