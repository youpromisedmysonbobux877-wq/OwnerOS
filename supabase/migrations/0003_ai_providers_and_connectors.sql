-- AI provider connections and the business connectors hub.
-- Additive: existing tables keep every column and policy they had. New tables follow the same rules:
-- business_id on every row, row-level security forced, secrets only in tables with no policies (service role only).

-- ---------------------------------------------------------------------------
-- Connected integrations: several accounts per service, sync state, errors
-- ---------------------------------------------------------------------------
alter table public.integrations
  add column if not exists account_key text not null default '',          -- provider account id/email; '' for legacy single-account rows
  add column if not exists account_email text,
  add column if not exists connected_by uuid references auth.users(id) on delete set null,
  add column if not exists share_with_managers boolean not null default false, -- may managers' AI read this account's content?
  add column if not exists ai_access boolean not null default true,            -- may OwnerOS AI read this account at all?
  add column if not exists sync_status text not null default 'idle' check (sync_status in ('idle','running','error')),
  add column if not exists sync_started_at timestamptz,
  add column if not exists sync_cursor jsonb not null default '{}'::jsonb,    -- historyId / syncToken / deltaLink per resource
  add column if not exists last_error text,
  add column if not exists last_error_at timestamptz,
  add column if not exists webhook jsonb not null default '{}'::jsonb,        -- push subscription ids and expiry
  add column if not exists updated_at timestamptz not null default now();

alter table public.integrations drop constraint if exists integrations_status_check;
alter table public.integrations add constraint integrations_status_check
  check (status in ('connected','disconnected','error','pending','expired'));

alter table public.integrations drop constraint if exists integrations_business_id_provider_key;
create unique index if not exists integrations_account_unique on public.integrations (business_id, provider, account_key);

-- Sync writes (cursor, timestamps) should not flood the audit log; connection changes still do.
drop trigger if exists audit_integrations on public.integrations;
create trigger audit_integrations after insert or delete or update of status, scopes, account_label, account_key, share_with_managers, ai_access
  on public.integrations for each row execute function public.write_audit();

-- Who may see an account's synced content: the owner, the person who connected it, or managers if shared.
create or replace function public.can_read_integration(p_integration uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.integrations i
    where i.id = p_integration and (
      public.is_owner(i.business_id)
      or i.connected_by = auth.uid()
      or (i.share_with_managers and public.is_manager(i.business_id))
    )
  )
$$;

-- Emails gain a link to the mailbox they came from (null for older rows).
alter table public.emails add column if not exists integration_id uuid references public.integrations(id) on delete set null;
alter table public.emails add column if not exists needs_reply boolean not null default false;
alter table public.emails add column if not exists project_id uuid references public.projects(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Synced items from connected services (files, calendar events, chat messages)
-- ---------------------------------------------------------------------------
create table public.integration_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  provider text not null,
  kind text not null check (kind in ('file','event','message')),
  external_id text not null,
  title text not null default '',
  url text,
  mime_type text,
  snippet text,
  owner_name text,
  modified_at timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  attendees text[] not null default '{}',
  data jsonb not null default '{}'::jsonb,
  client_id uuid references public.clients(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (integration_id, kind, external_id)
);
create index on public.integration_items (business_id, kind, starts_at);
create index on public.integration_items (business_id, kind, modified_at desc);

create table public.integration_sync_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  integration_id uuid not null references public.integrations(id) on delete cascade,
  trigger text not null check (trigger in ('initial','scheduled','manual','webhook','retry')),
  status text not null default 'running' check (status in ('running','success','error','skipped')),
  items_added int not null default 0,
  items_updated int not null default 0,
  items_removed int not null default 0,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.integration_sync_runs (integration_id, started_at desc);

-- ---------------------------------------------------------------------------
-- AI providers: each person's own connections, keys stored encrypted elsewhere
-- ---------------------------------------------------------------------------
create table public.ai_provider_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  provider text not null check (provider ~ '^[a-z0-9_]{2,32}$'),
  status text not null default 'connected' check (status in ('connected','invalid','error','disconnected')),
  key_hint text,                                   -- last 4 characters only
  account_info jsonb not null default '{}'::jsonb, -- organization / team id the provider reports
  models jsonb not null default '[]'::jsonb,       -- models the key can use, as listed by the provider
  default_model text,
  monthly_limit_usd numeric(10,2) check (monthly_limit_usd is null or monthly_limit_usd >= 0),
  last_verified_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, user_id, provider)
);

-- API keys. No policies: only the server (service role) can read or write this table.
create table public.ai_provider_secrets (
  connection_id uuid primary key references public.ai_provider_connections(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  api_key_encrypted text not null,
  created_at timestamptz not null default now()
);

create table public.ai_preferences (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  default_provider text not null default 'owneros',
  task_providers jsonb not null default '{}'::jsonb,  -- { chat: 'anthropic', email_draft: 'openai', ... }
  shared_data jsonb not null default '{}'::jsonb,     -- which business areas may be sent to external providers
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  model text not null,
  feature text not null default 'chat',
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric(12,6),          -- estimate from published list prices; null when the model has no known price
  status text not null default 'ok' check (status in ('ok','error','blocked')),
  error text,
  created_at timestamptz not null default now()
);
create index on public.ai_usage (business_id, user_id, provider, created_at desc);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['integration_items','integration_sync_runs','ai_provider_connections','ai_provider_secrets','ai_preferences','ai_usage'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- ai_provider_secrets: no policies => service role only.

create policy "read permitted items" on public.integration_items for select using (public.is_manager(business_id) and public.can_read_integration(integration_id));
-- Linking an item to a client or project; content columns are only written by the server.
create policy "link permitted items" on public.integration_items for update using (public.is_manager(business_id) and public.can_read_integration(integration_id))
  with check (public.is_manager(business_id) and public.can_read_integration(integration_id));

create or replace function public.guard_integration_item_update() returns trigger language plpgsql as $$
begin
  if current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if (new.business_id, new.integration_id, new.provider, new.kind, new.external_id, new.title, new.url, new.snippet, new.data)
     is distinct from (old.business_id, old.integration_id, old.provider, old.kind, old.external_id, old.title, old.url, old.snippet, old.data) then
    raise exception 'Only client and project links can be changed on synced items';
  end if;
  return new;
end $$;
create trigger integration_items_guard before update on public.integration_items for each row execute function public.guard_integration_item_update();

-- Mail synced from a personal mailbox follows the same rule as other synced content: owner, the person who
-- connected it, or managers when shared. Restrictive, so it only narrows the existing "managers full access"
-- policy; rows with no mailbox (everything that existed before) are unaffected.
create policy "mailbox visibility" on public.emails as restrictive for all
  using (integration_id is null or public.can_read_integration(integration_id))
  with check (integration_id is null or public.can_read_integration(integration_id));

create policy "managers read sync runs" on public.integration_sync_runs for select using (public.is_manager(business_id) and public.can_read_integration(integration_id));

create policy "own ai connections" on public.ai_provider_connections for select using (user_id = auth.uid() and public.is_manager(business_id));
create policy "own ai preferences" on public.ai_preferences for all using (user_id = auth.uid() and public.is_manager(business_id))
  with check (user_id = auth.uid() and public.is_manager(business_id));
create policy "read own ai usage" on public.ai_usage for select using ((user_id = auth.uid() and public.is_manager(business_id)) or public.is_owner(business_id));
