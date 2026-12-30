-- Weekly summary email: each owner's own on/off setting, and a record of every summary prepared or sent.
-- Additive: no existing table, column or policy changes.

create table public.weekly_summary_settings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  weekday smallint not null default 1 check (weekday between 0 and 6), -- 0 = Sunday
  timezone text not null default 'UTC',
  active_since timestamptz not null default now(),                    -- when it was last turned on or moved to another day
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create table public.weekly_summaries (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('scheduled','manual')),
  period_start date not null,
  period_end date not null,
  -- preparing: safe to retry. sending: handed to the email service, never retried automatically, so nobody gets it twice.
  status text not null default 'preparing' check (status in ('preparing','sending','sent','failed','skipped')),
  attempts int not null default 1,
  written_by text,                    -- 'rules', 'owneros' or the connected AI provider
  provider_message_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One scheduled summary per person, business and week, even if the schedule fires twice.
create unique index weekly_summaries_once on public.weekly_summaries (business_id, user_id, period_end) where kind = 'scheduled';
create index on public.weekly_summaries (business_id, user_id, created_at desc);

alter table public.weekly_summary_settings enable row level security;
alter table public.weekly_summary_settings force row level security;
alter table public.weekly_summaries enable row level security;
alter table public.weekly_summaries force row level security;

-- Owners read their own rows. There are no write policies: only the server (service role) writes, after checking the caller.
create policy "own weekly summary settings" on public.weekly_summary_settings for select using (user_id = auth.uid() and public.is_owner(business_id));
create policy "own weekly summaries" on public.weekly_summaries for select using (user_id = auth.uid() and public.is_owner(business_id));

-- Explicit access: new Supabase projects no longer grant it to new tables automatically.
revoke all on public.weekly_summary_settings, public.weekly_summaries from anon, authenticated;
grant select on public.weekly_summary_settings, public.weekly_summaries to authenticated;
grant select, insert, update, delete on public.weekly_summary_settings, public.weekly_summaries to service_role;
