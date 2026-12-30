-- Bank (Plaid) and accounting (QuickBooks, Xero) data sync.
-- Additive: existing columns and policies stay. Synced rows are marked with the account they came from, so they can be
-- updated in place, never stored twice, and removed cleanly. Everything here is owner-only, like the other financial tables.

-- ---------------------------------------------------------------------------
-- Where a financial row came from. Null for everything entered or imported by hand.
-- ---------------------------------------------------------------------------
alter table public.invoices add column if not exists integration_id uuid references public.integrations(id) on delete set null;
alter table public.invoices add column if not exists external_id text;
alter table public.payments add column if not exists integration_id uuid references public.integrations(id) on delete set null;
alter table public.payments add column if not exists external_id text;
alter table public.expenses add column if not exists integration_id uuid references public.integrations(id) on delete set null;
alter table public.expenses add column if not exists external_id text;
alter table public.financial_records add column if not exists integration_id uuid references public.integrations(id) on delete set null;
alter table public.financial_records add column if not exists external_id text;

create unique index if not exists invoices_external_unique on public.invoices (integration_id, external_id);
create unique index if not exists payments_external_unique on public.payments (integration_id, external_id);
create unique index if not exists expenses_external_unique on public.expenses (integration_id, external_id);
create unique index if not exists financial_records_external_unique on public.financial_records (integration_id, external_id);

-- Bank accounts only: count this account's spending as expenses. Off whenever an accounting service is connected,
-- because the same purchase would be counted twice.
alter table public.integrations add column if not exists import_expenses boolean not null default false;

-- A sync can touch thousands of rows; those writes come from the server with no signed-in user and are recorded in
-- integration_sync_runs instead. Changes made by a person are still audited, on every row.
drop trigger if exists audit_invoices on public.invoices;
create trigger audit_invoices after update or delete on public.invoices for each row
  when (old.integration_id is null or auth.uid() is not null) execute function public.write_audit();
drop trigger if exists audit_expenses on public.expenses;
create trigger audit_expenses after update or delete on public.expenses for each row
  when (old.integration_id is null or auth.uid() is not null) execute function public.write_audit();

-- ---------------------------------------------------------------------------
-- Which OwnerOS client each QuickBooks / Xero customer is
-- ---------------------------------------------------------------------------
create table public.accounting_contacts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  external_id text not null,
  name text not null default '',
  email text,
  client_id uuid references public.clients(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (integration_id, external_id)
);

-- ---------------------------------------------------------------------------
-- Bank accounts and transactions
-- ---------------------------------------------------------------------------
create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  external_id text not null,
  institution_id text,
  name text not null default 'Account',
  mask text,                                        -- last 2-4 digits only; full account numbers are never requested
  type text not null default 'other',               -- depository, credit, loan, investment, other
  subtype text,
  currency text,
  current_balance numeric(14,2),
  available_balance numeric(14,2),
  balance_at timestamptz,
  created_at timestamptz not null default now(),
  unique (integration_id, external_id)
);
create index on public.bank_accounts (business_id);

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  account_id uuid not null references public.bank_accounts(id) on delete cascade,
  external_id text not null,
  date date not null,
  name text not null default '',
  amount numeric(14,2) not null,                    -- positive = money out, negative = money in
  currency text,
  category text,                                    -- the bank data provider's category
  pending boolean not null default false,
  expense_override text check (expense_override in ('include','exclude')), -- the owner's own choice, kept across syncs
  created_at timestamptz not null default now(),
  unique (integration_id, external_id)
);
create index on public.bank_transactions (business_id, date desc);

-- ---------------------------------------------------------------------------
-- Row-level security: the owner reads; only the server writes
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['accounting_contacts','bank_accounts','bank_transactions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('create policy "owner reads" on public.%I for select using (public.is_owner(business_id))', t);
    -- Explicit grants: new public tables are no longer exposed to the API roles automatically.
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
