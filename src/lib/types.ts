// Core OwnerOS entity types. These mirror the Postgres schema in supabase/migrations.

export type Role = "owner" | "manager" | "employee";
export type DataSource = "manual" | "import" | "connected" | "demo" | "estimate";

export interface BusinessSettings {
  overtime_weekly_threshold: number; // hours per week before overtime
  overtime_daily_threshold: number | null;
  overtime_multiplier: number;
  paid_break_minutes: number; // breaks up to this length are paid
  auto_deduct_unpaid_breaks: boolean;
  forgot_clock_out_hours: number; // alert after this many hours active
  health_weights: { recency: number; payments: number; engagement: number; pipeline: number };
  contact_stale_days: number;
  expense_spike_pct: number;
  pipeline_stages?: string[];
  notification_prefs?: Record<string, boolean>;
  break_policy_note?: string;
}

export interface Business {
  id: string;
  owner_id: string;
  name: string;
  logo_url: string | null;
  industry: string | null;
  website: string | null;
  description: string | null;
  location: string | null;
  employee_count: number | null;
  size: string | null;
  revenue_model: string | null;
  currency: string;
  goals_summary: string | null;
  brand_color: string | null;
  settings: BusinessSettings;
  created_at: string;
}

export interface Membership {
  id: string;
  business_id: string;
  user_id: string;
  role: Role;
  employee_id: string | null;
  created_at: string;
}

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  phone: string | null;
  preferences: {
    theme?: "light" | "dark" | "system";
    notifications?: Record<string, boolean>;
    dashboard_layout?: string[];
    hidden_widgets?: string[];
  };
}

export interface BusinessLocation {
  id: string;
  business_id: string;
  name: string;
  address: string | null;
  is_primary: boolean;
  created_at: string;
}

export interface Product {
  id: string;
  business_id: string;
  name: string;
  kind: "product" | "service" | "subscription";
  price: number | null;
  description: string | null;
  active: boolean;
  created_at: string;
}

export interface RevenueStream {
  id: string;
  business_id: string;
  name: string;
  model: string | null;
  notes: string | null;
  created_at: string;
}

export interface Vendor {
  id: string;
  business_id: string;
  name: string;
  category: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  created_at: string;
}

export interface Employee {
  id: string;
  business_id: string;
  user_id: string | null;
  full_name: string;
  avatar_url: string | null;
  title: string | null;
  department: string | null;
  email: string | null;
  phone: string | null;
  status: "active" | "on_leave" | "inactive";
  start_date: string | null;
  manager_id: string | null;
  role: Role;
  hourly_rate: number | null;
  weekly_hours_target: number | null;
  created_at: string;
}

export type ClientStatus = "lead" | "prospect" | "active" | "inactive" | "former";

export interface Client {
  id: string;
  business_id: string;
  name: string;
  company: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  category: string | null;
  status: ClientStatus;
  tags: string[];
  notes: string | null;
  preferences: string | null;
  last_interaction_at: string | null;
  next_follow_up: string | null;
  important: boolean;
  created_at: string;
}

export interface ClientInteraction {
  id: string;
  business_id: string;
  client_id: string;
  kind: "email" | "call" | "meeting" | "note";
  summary: string;
  occurred_at: string;
  created_at: string;
}

export const DEAL_STAGES = [
  "New Lead",
  "Contacted",
  "Meeting Scheduled",
  "Proposal Sent",
  "Negotiation",
  "Active Client",
  "Completed",
  "Lost Opportunity",
] as const;
export type DealStage = (typeof DEAL_STAGES)[number];

export interface Deal {
  id: string;
  business_id: string;
  client_id: string | null;
  title: string;
  value: number;
  stage: string;
  expected_close: string | null;
  next_action: string | null;
  position: number;
  created_at: string;
}

export interface Contact {
  id: string;
  business_id: string;
  name: string;
  company: string | null;
  phone: string | null;
  email: string | null;
  category: "Client" | "Partner" | "Supplier" | "Investor" | "Employee" | "Advisor" | "Other";
  avatar_url: string | null;
  notes: string | null;
  pinned: boolean;
  position: number;
  client_id: string | null;
  created_at: string;
}

export interface InvoiceItem {
  description: string;
  quantity: number;
  unit_price: number;
  product_id?: string | null;
}

export type InvoiceStatus = "draft" | "sent" | "paid" | "partial" | "void";

export interface Invoice {
  id: string;
  business_id: string;
  client_id: string | null;
  project_id: string | null;
  number: string;
  issue_date: string;
  due_date: string;
  status: InvoiceStatus;
  items: InvoiceItem[];
  tax_rate: number;
  total: number;
  amount_paid: number;
  notes: string | null;
  source: DataSource;
  /** Migration 0004. Skips automatic late reminders for this invoice. */
  reminders_paused?: boolean;
  created_at: string;
  /** Set on rows synced from a bank or accounting account (migration 0005). */
  integration_id?: string | null;
  external_id?: string | null;
}

export interface Payment {
  id: string;
  business_id: string;
  invoice_id: string;
  amount: number;
  paid_at: string;
  method: string | null;
  created_at: string;
}

export interface Expense {
  id: string;
  business_id: string;
  date: string;
  vendor: string | null;
  category: string;
  amount: number;
  description: string | null;
  recurring: boolean;
  recurrence: "monthly" | "quarterly" | "yearly" | null;
  receipt_path: string | null;
  source: DataSource;
  created_at: string;
  integration_id?: string | null;
  external_id?: string | null;
}

/** Aggregated or imported figures: cash balances, payables, historical totals. */
export interface FinancialRecord {
  id: string;
  business_id: string;
  period: string; // first day of month, yyyy-MM-dd
  kind: "revenue" | "expense" | "cash_balance" | "accounts_payable";
  amount: number;
  category: string | null;
  source: DataSource;
  created_at: string;
  integration_id?: string | null;
  external_id?: string | null;
}

export interface BankAccount {
  id: string;
  business_id: string;
  integration_id: string;
  external_id: string;
  institution_id: string | null;
  name: string;
  mask: string | null;
  type: string;
  subtype: string | null;
  currency: string | null;
  current_balance: number | null;
  available_balance: number | null;
  balance_at: string | null;
  created_at: string;
}

export interface BankTransaction {
  id: string;
  business_id: string;
  integration_id: string;
  account_id: string;
  external_id: string;
  date: string;
  name: string;
  amount: number; // positive = money out, negative = money in
  currency: string | null;
  category: string | null;
  pending: boolean;
  expense_override: "include" | "exclude" | null;
  created_at: string;
}

export interface Project {
  id: string;
  business_id: string;
  client_id: string | null;
  name: string;
  description: string | null;
  status: "planning" | "active" | "on_hold" | "completed";
  start_date: string | null;
  due_date: string | null;
  budget: number | null;
  member_ids: string[];
  created_at: string;
}

export const TASK_STATUSES = ["not_started", "assigned", "in_progress", "under_review", "completed"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type DisplayTaskStatus = TaskStatus | "overdue";
export type Priority = "low" | "medium" | "high" | "urgent";

export interface Task {
  id: string;
  business_id: string;
  project_id: string | null;
  client_id: string | null;
  title: string;
  description: string | null;
  priority: Priority;
  status: TaskStatus;
  start_date: string | null;
  due_date: string | null;
  estimated_hours: number | null;
  notes: string | null;
  attachments: string[];
  recurring: "daily" | "weekly" | "monthly" | null;
  position: number;
  created_by: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface TaskAssignment {
  id: string;
  business_id: string;
  task_id: string;
  employee_id: string;
  created_at: string;
}

export interface TaskComment {
  id: string;
  business_id: string;
  task_id: string;
  author_name: string;
  kind: "comment" | "feedback" | "revision_request" | "submission";
  body: string;
  created_at: string;
}

export interface CalendarEvent {
  id: string;
  business_id: string;
  title: string;
  start_at: string;
  end_at: string;
  client_id: string | null;
  location: string | null;
  notes: string | null;
  attendee_ids: string[];
  source: DataSource;
  created_at: string;
}

export interface Shift {
  id: string;
  business_id: string;
  employee_id: string;
  start_at: string;
  end_at: string;
  notes: string | null;
  created_at: string;
}

export interface TimeEntry {
  id: string;
  business_id: string;
  employee_id: string;
  project_id: string | null;
  clock_in: string;
  clock_out: string | null;
  notes: string | null;
  edited: boolean;
  edit_reason: string | null;
  flagged: boolean;
  flag_reason: string | null;
  created_at: string;
}

export interface BreakRecord {
  id: string;
  business_id: string;
  time_entry_id: string;
  employee_id: string;
  start_at: string;
  end_at: string | null;
  paid: boolean;
  created_at: string;
}

export interface Timesheet {
  id: string;
  business_id: string;
  employee_id: string;
  period_start: string;
  period_end: string;
  status: "open" | "submitted" | "approved" | "changes_requested";
  submitted_at: string | null;
  total_hours: number | null;
  created_at: string;
}

export interface TimesheetApproval {
  id: string;
  business_id: string;
  timesheet_id: string;
  actor_name: string;
  action: "submitted" | "approved" | "changes_requested" | "reopened";
  comment: string | null;
  created_at: string;
}

export interface Goal {
  id: string;
  business_id: string;
  title: string;
  description: string | null;
  metric: "monthly_revenue" | "profit_margin" | "active_clients" | "employees" | "manual";
  target_value: number;
  current_value: number;
  unit: string | null;
  start_date: string;
  target_date: string;
  priority: Priority;
  owner_employee_id: string | null;
  project_ids: string[];
  status: "active" | "completed" | "paused";
  history: { date: string; value: number }[];
  created_at: string;
}

export interface Milestone {
  id: string;
  business_id: string;
  goal_id: string;
  title: string;
  due_date: string | null;
  done: boolean;
  created_at: string;
}

export const DOC_CATEGORIES = [
  "Contracts",
  "Invoices",
  "Receipts",
  "Tax documents",
  "Licenses and permits",
  "Business plans",
  "Proposals",
  "Employee documents",
  "Vendor agreements",
  "Insurance documents",
  "Marketing materials",
  "Other",
] as const;

export interface DocumentRecord {
  id: string;
  business_id: string;
  name: string;
  folder: string | null;
  category: string;
  tags: string[];
  notes: string | null;
  storage_path: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  expires_at: string | null;
  client_id: string | null;
  project_id: string | null;
  access: Role[];
  extracted_text: string | null;
  summary: string | null;
  uploaded_by: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  business_id: string;
  user_id: string | null; // null = all owners/managers
  employee_id: string | null; // targeted employee
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  read: boolean;
  created_at: string;
}

export interface Integration {
  id: string;
  business_id: string;
  provider: string;
  status: "connected" | "disconnected" | "error" | "pending" | "expired";
  account_label: string | null;
  scopes: string[];
  last_synced_at: string | null;
  created_at: string;
  /** Added with the connectors hub (migration 0003). Optional so older rows and the demo still type-check. */
  account_key?: string;
  account_email?: string | null;
  connected_by?: string | null;
  share_with_managers?: boolean;
  /** Bank accounts only: spending counts as expenses. */
  import_expenses?: boolean;
  ai_access?: boolean;
  sync_status?: "idle" | "running" | "error";
  sync_started_at?: string | null;
  last_error?: string | null;
  last_error_at?: string | null;
  updated_at?: string;
}

export interface IntegrationItem {
  id: string;
  business_id: string;
  integration_id: string;
  provider: string;
  kind: "file" | "event" | "message";
  external_id: string;
  title: string;
  url: string | null;
  mime_type: string | null;
  snippet: string | null;
  owner_name: string | null;
  modified_at: string | null;
  starts_at: string | null;
  ends_at: string | null;
  attendees: string[];
  data: Record<string, unknown>;
  client_id: string | null;
  project_id: string | null;
  deleted: boolean;
  created_at: string;
  updated_at: string;
}

export interface IntegrationSyncRun {
  id: string;
  business_id: string;
  integration_id: string;
  trigger: "initial" | "scheduled" | "manual" | "webhook" | "retry";
  status: "running" | "success" | "error" | "skipped";
  items_added: number;
  items_updated: number;
  items_removed: number;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  created_at: string;
}

export interface AiProviderConnection {
  id: string;
  business_id: string;
  user_id: string;
  provider: string;
  status: "connected" | "invalid" | "error" | "disconnected";
  key_hint: string | null;
  account_info: Record<string, string>;
  models: { id: string; name?: string }[];
  default_model: string | null;
  monthly_limit_usd: number | null;
  last_verified_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface AiPreferences {
  id: string;
  business_id: string;
  user_id: string;
  default_provider: string;
  task_providers: Record<string, string>;
  shared_data: Record<string, boolean>;
  created_at: string;
  updated_at: string;
}

export interface AiUsage {
  id: string;
  business_id: string;
  user_id: string;
  provider: string;
  model: string;
  feature: string;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number | null;
  status: "ok" | "error" | "blocked";
  error: string | null;
  created_at: string;
}

export interface Email {
  id: string;
  business_id: string;
  provider: string;
  thread_id: string | null;
  from_name: string;
  from_email: string;
  subject: string;
  snippet: string;
  body: string | null;
  received_at: string;
  unread: boolean;
  category: "client" | "financial" | "opportunity" | "internal" | "other";
  action_required: boolean;
  important: boolean;
  client_id: string | null;
  source: DataSource;
  created_at: string;
  integration_id?: string | null;
  needs_reply?: boolean;
  project_id?: string | null;
}

export interface AiConversation {
  id: string;
  business_id: string;
  user_id: string;
  title: string;
  created_at: string;
}

export interface AiMessage {
  id: string;
  business_id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export interface AiRecommendation {
  id: string;
  business_id: string;
  key: string | null; // stable id of a rule-based insight, so dismiss/complete persists
  title: string;
  body: string;
  category: string;
  status: "open" | "saved" | "done" | "dismissed";
  link: string | null;
  source: "ai" | "rules";
  created_at: string;
}

export interface Competitor {
  id: string;
  business_id: string;
  name: string;
  website: string | null;
  products: string | null;
  pricing: string | null;
  positioning: string | null;
  marketing: string | null;
  notes: string | null;
  sources: { title: string; url: string; accessed: string }[];
  researched_at: string | null;
  created_at: string;
}

export interface RolePermission {
  id: string;
  business_id: string;
  role: Role;
  permission: string;
  allowed: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  business_id: string;
  actor_name: string;
  action: string;
  entity: string;
  entity_id: string | null;
  reason: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  created_at: string;
}

/** Client portal (migration 0007). Clients never read these tables directly; see src/lib/client-portal.ts. */
export interface ClientPortalUser {
  id: string;
  business_id: string;
  client_id: string;
  email: string;
  user_id: string | null;
  status: "invited" | "active" | "revoked";
  token_expires_at: string | null;
  accepted_at: string | null;
  last_seen_at: string | null;
  created_at: string;
}

export type QuoteStatus = "draft" | "sent" | "approved" | "declined" | "withdrawn";

export interface Quote {
  id: string;
  business_id: string;
  client_id: string | null;
  number: string;
  title: string;
  issue_date: string;
  valid_until: string | null;
  status: QuoteStatus;
  items: InvoiceItem[];
  tax_rate: number;
  total: number;
  notes: string | null;
  revision: number;
  sent_at: string | null;
  responded_at: string | null;
  responded_by_name: string | null;
  responded_by_email: string | null;
  response_note: string | null;
  invoice_id: string | null;
  source: "manual" | "demo";
  created_at: string;
}

export interface ClientFile {
  id: string;
  business_id: string;
  client_id: string;
  name: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  from_client: boolean;
  uploaded_by: string | null;
  created_at: string;
}

export interface ClientMessage {
  id: string;
  business_id: string;
  client_id: string;
  from_client: boolean;
  author_id?: string | null;
  author_name: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

/** Opening periods per weekday ("0" = Sunday), as local HH:mm times in the page's time zone. */
export type BookingHours = Record<string, { start: string; end: string }[]>;

export interface BookingPage {
  id: string;
  business_id: string;
  slug: string;
  enabled: boolean;
  title: string;
  intro: string | null;
  timezone: string;
  hours: BookingHours;
  blocked_dates: string[];
  slot_step_minutes: number;
  buffer_minutes: number;
  min_notice_minutes: number;
  max_days_ahead: number;
  calendar_integration_id: string | null;
  send_invites: boolean;
  created_at: string;
  updated_at: string;
}

export interface BookingService {
  id: string;
  business_id: string;
  name: string;
  description: string | null;
  duration_minutes: number;
  price_label: string | null;
  location: string | null;
  active: boolean;
  position: number;
  created_at: string;
}

export interface Booking {
  id: string;
  business_id: string;
  service_id: string | null;
  service_name: string;
  client_id: string | null;
  event_id: string | null;
  name: string;
  email: string;
  phone: string | null;
  notes: string | null;
  start_at: string;
  end_at: string;
  location: string | null;
  timezone: string;
  status: "confirmed" | "cancelled";
  cancelled_at: string | null;
  cancelled_by: "client" | "business" | null;
  manage_token: string;
  calendar_integration_id: string | null;
  external_event_id: string | null;
  calendar_status: "none" | "pending" | "synced" | "removed" | "error";
  calendar_error: string | null;
  invited: boolean;
  emailed: boolean;
  created_at: string;
}

export type AutomationTrigger = "deal_stage" | "client_status" | "project_completed" | "invoice_paid" | "employee_added";

export interface AutomationTask {
  title: string;
  due_days: number | null;
  priority: Priority;
  assignee_id: string | null;
}

export type AutomationAction =
  | { type: "create_project"; name: string; due_days: number | null }
  | { type: "create_tasks"; tasks: AutomationTask[] }
  | { type: "create_invoice"; percent: number; due_days: number }
  | { type: "update_client"; status: ClientStatus }
  | { type: "notify"; message: string };

export interface Automation {
  id: string;
  business_id: string;
  name: string;
  enabled: boolean;
  trigger_type: AutomationTrigger;
  trigger_config: { stage?: string; status?: ClientStatus };
  actions: AutomationAction[];
  created_at: string;
}

export interface AutomationResult {
  type: "project" | "task" | "invoice" | "client" | "notification" | "skipped";
  id?: string;
  label: string;
}

/** Written only by the automation engine (migration 0009), never by the browser. */
export interface AutomationRun {
  id: string;
  business_id: string;
  automation_id: string;
  record_id: string;
  record_label: string;
  status: "done" | "skipped" | "failed";
  results: AutomationResult[];
  error: string | null;
  created_at: string;
}

export interface Tables {
  locations: BusinessLocation;
  products: Product;
  revenue_streams: RevenueStream;
  vendors: Vendor;
  employees: Employee;
  clients: Client;
  client_interactions: ClientInteraction;
  deals: Deal;
  contacts: Contact;
  invoices: Invoice;
  payments: Payment;
  expenses: Expense;
  financial_records: FinancialRecord;
  bank_accounts: BankAccount;
  bank_transactions: BankTransaction;
  projects: Project;
  tasks: Task;
  task_assignments: TaskAssignment;
  task_comments: TaskComment;
  events: CalendarEvent;
  shifts: Shift;
  time_entries: TimeEntry;
  break_records: BreakRecord;
  timesheets: Timesheet;
  timesheet_approvals: TimesheetApproval;
  goals: Goal;
  milestones: Milestone;
  documents: DocumentRecord;
  notifications: Notification;
  integrations: Integration;
  integration_items: IntegrationItem;
  integration_sync_runs: IntegrationSyncRun;
  ai_provider_connections: AiProviderConnection;
  ai_preferences: AiPreferences;
  ai_usage: AiUsage;
  emails: Email;
  ai_conversations: AiConversation;
  ai_messages: AiMessage;
  ai_recommendations: AiRecommendation;
  competitors: Competitor;
  audit_logs: AuditLog;
  role_permissions: RolePermission;
  client_portal_users: ClientPortalUser;
  quotes: Quote;
  client_files: ClientFile;
  client_messages: ClientMessage;
  booking_pages: BookingPage;
  booking_services: BookingService;
  bookings: Booking;
  automations: Automation;
  automation_runs: AutomationRun;
}
export type TableName = keyof Tables;
