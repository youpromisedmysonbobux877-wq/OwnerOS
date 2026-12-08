-- OwnerOS database schema
-- Every business-owned table carries business_id and is protected by row-level security.
-- Roles: owner (full access), manager (team + operations, no financials), employee (own work only).

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Identity & tenancy
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null default '',
  avatar_url text,
  phone text,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  name text not null check (length(name) between 1 and 160),
  logo_url text,
  industry text,
  website text,
  description text,
  location text,
  employee_count int check (employee_count is null or employee_count >= 0),
  size text,
  revenue_model text,
  currency char(3) not null default 'USD',
  goals_summary text,
  brand_color text,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create type public.member_role as enum ('owner', 'manager', 'employee');

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  full_name text not null,
  avatar_url text,
  title text,
  department text,
  email text,
  phone text,
  status text not null default 'active' check (status in ('active','on_leave','inactive')),
  start_date date,
  manager_id uuid references public.employees(id) on delete set null,
  role public.member_role not null default 'employee',
  hourly_rate numeric(10,2) check (hourly_rate is null or hourly_rate >= 0),
  weekly_hours_target numeric(5,2),
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);
create index on public.employees (business_id);
create index on public.employees (user_id);

create table public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.member_role not null default 'employee',
  employee_id uuid references public.employees(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (business_id, user_id)
);
create index on public.business_members (user_id);

-- Fine-grained permission overrides (e.g. a manager allowed to approve timesheets)
create table public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  role public.member_role not null,
  permission text not null,
  allowed boolean not null default true,
  created_at timestamptz not null default now(),
  unique (business_id, role, permission)
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  employee_id uuid references public.employees(id) on delete cascade,
  email text not null,
  role public.member_role not null default 'employee',
  token uuid not null default gen_random_uuid(),
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helper functions (security definer so policies don't recurse)
-- ---------------------------------------------------------------------------
create or replace function public.member_role_of(p_business uuid)
returns public.member_role language sql stable security definer set search_path = public as $$
  select role from public.business_members where business_id = p_business and user_id = auth.uid()
$$;

create or replace function public.is_member(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.business_members where business_id = p_business and user_id = auth.uid())
$$;

create or replace function public.is_owner(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.member_role_of(p_business) = 'owner', false)
$$;

create or replace function public.is_manager(p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.member_role_of(p_business) in ('owner','manager'), false)
$$;

create or replace function public.my_employee_id(p_business uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select employee_id from public.business_members where business_id = p_business and user_id = auth.uid()
$$;

create or replace function public.has_permission(p_business uuid, p_permission text)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.member_role_of(p_business) = 'owner' then true
    else coalesce((select allowed from public.role_permissions
                   where business_id = p_business and role = public.member_role_of(p_business) and permission = p_permission), false)
  end
$$;

-- ---------------------------------------------------------------------------
-- Business profile
-- ---------------------------------------------------------------------------
create table public.locations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, address text, is_primary boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, kind text not null default 'service' check (kind in ('product','service','subscription')),
  price numeric(12,2), description text, active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.revenue_streams (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, model text, notes text,
  created_at timestamptz not null default now()
);
create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, category text, email text, phone text, notes text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- CRM
-- ---------------------------------------------------------------------------
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, company text, email text, phone text, website text, category text,
  status text not null default 'lead' check (status in ('lead','prospect','active','inactive','former')),
  tags text[] not null default '{}', notes text, preferences text,
  last_interaction_at timestamptz, next_follow_up date, important boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.clients (business_id, status);

create table public.client_interactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  kind text not null check (kind in ('email','call','meeting','note')),
  summary text not null, occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index on public.client_interactions (client_id, occurred_at desc);

create table public.deals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  title text not null, value numeric(12,2) not null default 0 check (value >= 0),
  stage text not null default 'New Lead', expected_close date, next_action text, position int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.deals (business_id, stage);

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, company text, phone text, email text,
  category text not null default 'Other' check (category in ('Client','Partner','Supplier','Investor','Employee','Advisor','Other')),
  avatar_url text, notes text, pinned boolean not null default false, position int not null default 0,
  client_id uuid references public.clients(id) on delete set null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Finance (owner only)
-- ---------------------------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  name text not null, description text,
  status text not null default 'active' check (status in ('planning','active','on_hold','completed')),
  start_date date, due_date date, budget numeric(12,2), member_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.projects (business_id, status);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  number text not null, issue_date date not null, due_date date not null,
  status text not null default 'draft' check (status in ('draft','sent','paid','partial','void')),
  items jsonb not null default '[]'::jsonb, tax_rate numeric(5,2) not null default 0,
  total numeric(12,2) not null default 0 check (total >= 0),
  amount_paid numeric(12,2) not null default 0 check (amount_paid >= 0),
  notes text, source text not null default 'manual' check (source in ('manual','import','connected','demo','estimate')),
  created_at timestamptz not null default now(),
  unique (business_id, number),
  check (due_date >= issue_date)
);
create index on public.invoices (business_id, issue_date);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0), paid_at timestamptz not null default now(), method text,
  created_at timestamptz not null default now()
);
create index on public.payments (invoice_id);

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  date date not null, vendor text, category text not null default 'Other',
  amount numeric(12,2) not null check (amount > 0), description text,
  recurring boolean not null default false, recurrence text check (recurrence in ('monthly','quarterly','yearly')),
  receipt_path text, source text not null default 'manual',
  created_at timestamptz not null default now()
);
create index on public.expenses (business_id, date);

create table public.financial_records (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  period date not null, kind text not null check (kind in ('revenue','expense','cash_balance','accounts_payable')),
  amount numeric(14,2) not null, category text, source text not null default 'manual',
  created_at timestamptz not null default now()
);
create index on public.financial_records (business_id, period);

-- ---------------------------------------------------------------------------
-- Work management
-- ---------------------------------------------------------------------------
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  title text not null check (length(title) between 1 and 300), description text,
  priority text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  status text not null default 'not_started' check (status in ('not_started','assigned','in_progress','under_review','completed')),
  start_date date, due_date date, estimated_hours numeric(6,2), notes text,
  attachments text[] not null default '{}', recurring text check (recurring in ('daily','weekly','monthly')),
  position int not null default 0, created_by text, completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.tasks (business_id, status, due_date);

create table public.task_assignments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (task_id, employee_id)
);
create index on public.task_assignments (employee_id);

create table public.task_comments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  task_id uuid not null references public.tasks(id) on delete cascade,
  author_name text not null,
  kind text not null default 'comment' check (kind in ('comment','feedback','revision_request','submission')),
  body text not null, created_at timestamptz not null default now()
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title text not null, start_at timestamptz not null, end_at timestamptz not null,
  client_id uuid references public.clients(id) on delete set null, location text, notes text,
  attendee_ids uuid[] not null default '{}', source text not null default 'manual', external_id text,
  created_at timestamptz not null default now(),
  check (end_at >= start_at)
);
create index on public.events (business_id, start_at);

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  start_at timestamptz not null, end_at timestamptz not null, notes text,
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);

-- ---------------------------------------------------------------------------
-- Time tracking
-- ---------------------------------------------------------------------------
create table public.time_entries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  project_id uuid references public.projects(id) on delete set null,
  clock_in timestamptz not null default now(),
  clock_out timestamptz,
  notes text, edited boolean not null default false, edit_reason text,
  flagged boolean not null default false, flag_reason text,
  created_at timestamptz not null default now(),
  check (clock_out is null or clock_out >= clock_in)
);
-- One active session per employee, enforced by the database
create unique index time_entries_one_active on public.time_entries (employee_id) where clock_out is null;
create index on public.time_entries (business_id, clock_in);

create table public.break_records (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  time_entry_id uuid not null references public.time_entries(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  start_at timestamptz not null default now(), end_at timestamptz, paid boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_at is null or end_at >= start_at)
);
create unique index break_records_one_open on public.break_records (time_entry_id) where end_at is null;

create table public.timesheets (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  period_start date not null, period_end date not null,
  status text not null default 'open' check (status in ('open','submitted','approved','changes_requested')),
  submitted_at timestamptz, total_hours numeric(7,2),
  created_at timestamptz not null default now(),
  unique (employee_id, period_start)
);

create table public.timesheet_approvals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  timesheet_id uuid not null references public.timesheets(id) on delete cascade,
  actor_name text not null,
  action text not null check (action in ('submitted','approved','changes_requested','reopened')),
  comment text, created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Goals, documents, notifications, integrations, AI, research, audit
-- ---------------------------------------------------------------------------
create table public.goals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title text not null, description text,
  metric text not null default 'manual' check (metric in ('monthly_revenue','profit_margin','active_clients','employees','manual')),
  target_value numeric(14,2) not null, current_value numeric(14,2) not null default 0, unit text,
  start_date date not null default current_date, target_date date not null,
  priority text not null default 'medium' check (priority in ('low','medium','high','urgent')),
  owner_employee_id uuid references public.employees(id) on delete set null,
  project_ids uuid[] not null default '{}',
  status text not null default 'active' check (status in ('active','completed','paused')),
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  goal_id uuid not null references public.goals(id) on delete cascade,
  title text not null, due_date date, done boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, folder text, category text not null default 'Other', tags text[] not null default '{}',
  notes text, storage_path text, mime_type text, size_bytes bigint, expires_at date,
  client_id uuid references public.clients(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  access public.member_role[] not null default '{owner,manager}',
  extracted_text text, summary text, uploaded_by text,
  created_at timestamptz not null default now()
);
create index on public.documents (business_id, category);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  employee_id uuid references public.employees(id) on delete cascade, -- null = owners/managers feed
  kind text not null, title text not null, body text, link text, read boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.notifications (business_id, employee_id, created_at desc);

create table public.integrations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null,
  status text not null default 'pending' check (status in ('connected','disconnected','error','pending')),
  account_label text, scopes text[] not null default '{}', last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, provider)
);

-- OAuth tokens: never readable from the browser. Only the service role (server) touches this table.
create table public.integration_tokens (
  integration_id uuid primary key references public.integrations(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  access_token_encrypted text not null,
  refresh_token_encrypted text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.emails (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null, thread_id text, external_id text,
  from_name text not null, from_email text not null, subject text not null default '', snippet text not null default '', body text,
  received_at timestamptz not null, unread boolean not null default true,
  category text not null default 'other' check (category in ('client','financial','opportunity','internal','other')),
  action_required boolean not null default false, important boolean not null default false,
  client_id uuid references public.clients(id) on delete set null,
  source text not null default 'connected',
  created_at timestamptz not null default now(),
  unique (business_id, provider, external_id)
);

create table public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  title text not null default 'New conversation',
  created_at timestamptz not null default now()
);
create table public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant')), content text not null,
  created_at timestamptz not null default now()
);
create table public.ai_recommendations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  key text, title text not null, body text not null default '', category text not null default 'general',
  status text not null default 'open' check (status in ('open','saved','done','dismissed')),
  link text, source text not null default 'ai' check (source in ('ai','rules')),
  created_at timestamptz not null default now()
);

create table public.competitors (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null, website text, products text, pricing text, positioning text, marketing text, notes text,
  sources jsonb not null default '[]'::jsonb, researched_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  actor_id uuid default auth.uid(), actor_name text not null default '',
  action text not null, entity text not null, entity_id uuid, reason text,
  before jsonb, after jsonb,
  created_at timestamptz not null default now()
);
create index on public.audit_logs (business_id, created_at desc);
