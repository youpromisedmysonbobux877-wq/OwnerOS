-- Online invoice payments (Stripe Checkout) and invoice emails.
-- Additive: one new column on invoices, everything else is new. All new tables carry business_id with row-level
-- security forced. Owners can read; only the server (service role) writes. Secrets have no policies at all.

alter table public.invoices add column if not exists reminders_paused boolean not null default false;

-- The business's own Stripe account. Money goes straight to it; OwnerOS never holds funds.
create table public.payment_accounts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  provider text not null default 'stripe' check (provider in ('stripe')),
  status text not null default 'connected' check (status in ('connected','error')),
  livemode boolean not null default false,
  key_hint text,                          -- last 4 characters only
  webhook_id text,                        -- Stripe webhook endpoint OwnerOS created; null = confirmed by return page and daily check
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.payment_account_secrets (
  account_id uuid primary key references public.payment_accounts(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  api_key_encrypted text not null,
  webhook_secret_encrypted text,
  created_at timestamptz not null default now()
);

-- One stable, unguessable public link per invoice (/pay/<token>).
create table public.invoice_pay_links (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_at timestamptz not null default now()
);

create table public.invoice_checkouts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  stripe_session_id text not null unique,
  payment_intent text,
  url text,
  amount numeric(12,2) not null check (amount > 0),
  currency char(3) not null,
  livemode boolean not null default false,
  -- processing: the client finished checkout with a slow method (e.g. bank debit) and the money hasn't cleared yet
  status text not null default 'open' check (status in ('open','processing','paid','failed','expired')),
  payment_id uuid references public.payments(id) on delete set null,
  expires_at timestamptz not null,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.invoice_checkouts (invoice_id, status);
create index on public.invoice_checkouts (business_id, status);
create index on public.invoice_checkouts (payment_intent);

-- Automatic reminders are off until the owner turns them on.
create table public.invoice_reminder_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  enabled boolean not null default false,
  days_after int[] not null default '{1,7,14}'
    check (cardinality(days_after) between 1 and 6 and 1 <= all(days_after) and 90 >= all(days_after)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.invoice_emails (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  kind text not null check (kind in ('invoice','reminder')),
  step int,                               -- reminders: which "days after due" this one is
  to_email text not null,
  status text not null default 'sending' check (status in ('sending','sent','failed')),
  attempts int not null default 1,
  provider_id text,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.invoice_emails (invoice_id, created_at desc);
-- The same reminder can't be claimed twice, even if two scheduled runs overlap.
-- Moving an invoice's due date doesn't re-send steps that already went out.
create unique index invoice_reminder_once on public.invoice_emails (invoice_id, step) where kind = 'reminder';

do $$
declare t text;
begin
  foreach t in array array['payment_accounts','payment_account_secrets','invoice_pay_links','invoice_checkouts','invoice_reminder_settings','invoice_emails'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
  foreach t in array array['payment_accounts','invoice_pay_links','invoice_checkouts','invoice_reminder_settings','invoice_emails'] loop
    execute format('create policy "owner reads" on public.%I for select using (public.is_owner(business_id))', t);
  end loop;
end $$;
-- payment_account_secrets: no policies => service role only.

-- May this invoice be paid online right now? Invoices synced from accounting software are paid and reconciled there.
create or replace function public.invoice_payable_online(p_invoice uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.invoices i join public.payment_accounts a on a.business_id = i.business_id and a.status = 'connected'
    where i.id = p_invoice and i.status in ('sent','partial') and i.source <> 'connected' and i.total - i.amount_paid > 0.005
  )
$$;

-- Path of the invoice's pay page ("/pay/<token>"), or null when a Pay button should be hidden.
-- Creates the link on first use, so callers must not be marked STABLE. Not callable from the browser:
-- use it from the server or from another security definer function that has already checked access.
create or replace function public.invoice_pay_path(p_invoice uuid) returns text
language plpgsql security definer set search_path = public as $$
declare tok text;
begin
  if not public.invoice_payable_online(p_invoice) then return null; end if;
  insert into public.invoice_pay_links (invoice_id, business_id) select id, business_id from public.invoices where id = p_invoice
    on conflict (invoice_id) do nothing;
  select token into tok from public.invoice_pay_links where invoice_id = p_invoice;
  return '/pay/' || tok;
end $$;

-- Records a confirmed Stripe payment exactly once, however many times Stripe or the return page reports it.
-- The amount is what Stripe says was paid. Returns true only for the call that recorded it.
create or replace function public.record_checkout_payment(p_session text, p_amount numeric, p_payment_intent text, p_paid_at timestamptz default now())
returns boolean language plpgsql security definer set search_path = public as $$
declare c public.invoice_checkouts; inv public.invoices; pay uuid; owner_emp uuid; paid numeric(12,2);
begin
  if p_amount is null or p_amount <= 0 then raise exception 'Invalid amount'; end if;
  select * into c from public.invoice_checkouts where stripe_session_id = p_session for update;
  if not found then raise exception 'Unknown checkout session'; end if;
  if c.status = 'paid' then return false; end if;
  select * into inv from public.invoices where id = c.invoice_id for update;
  insert into public.payments (business_id, invoice_id, amount, paid_at, method)
    values (c.business_id, c.invoice_id, p_amount, p_paid_at, case when c.livemode then 'Stripe' else 'Stripe (test mode)' end) returning id into pay;
  paid := inv.amount_paid + p_amount;
  update public.invoices set amount_paid = paid,
    status = case when inv.status = 'void' then 'void' when paid >= inv.total - 0.005 then 'paid' else 'partial' end
    where id = inv.id;
  update public.invoice_checkouts set status = 'paid', payment_id = pay, payment_intent = coalesce(p_payment_intent, payment_intent), paid_at = p_paid_at, updated_at = now() where id = c.id;
  -- Amounts are owner-only, so this goes to the owner's own feed, not the shared managers' feed.
  select employee_id into owner_emp from public.business_members m join public.businesses b on b.id = m.business_id and b.owner_id = m.user_id where m.business_id = c.business_id;
  if owner_emp is not null then
    insert into public.notifications (business_id, employee_id, kind, title, body, link)
    values (c.business_id, owner_emp, 'invoice_paid', inv.number || ' was paid online',
      trim(c.currency) || ' ' || to_char(p_amount, 'FM999G999G990D00')
        || case when inv.status = 'void' then '. This invoice was void, so you may want to refund it in Stripe.'
                when paid > inv.total + 0.005 then '. That is more than the balance, so check it in Stripe.' else '' end,
      '/financials?tab=invoices&invoice=' || inv.id);
  end if;
  return true;
end $$;

-- Explicit access. New Supabase projects no longer expose new tables or functions automatically; older ones do,
-- so take the defaults away first, then grant only what each role needs.
revoke all on public.payment_accounts, public.payment_account_secrets, public.invoice_pay_links, public.invoice_checkouts,
  public.invoice_reminder_settings, public.invoice_emails from public, anon, authenticated;
grant select on public.payment_accounts, public.invoice_pay_links, public.invoice_checkouts,
  public.invoice_reminder_settings, public.invoice_emails to authenticated;   -- rows still limited to the owner by the policies above
grant select, insert, update, delete on public.payment_accounts, public.payment_account_secrets, public.invoice_pay_links,
  public.invoice_checkouts, public.invoice_reminder_settings, public.invoice_emails to service_role;

revoke all on function public.invoice_payable_online(uuid), public.invoice_pay_path(uuid),
  public.record_checkout_payment(text, numeric, text, timestamptz) from public, anon, authenticated;
grant execute on function public.invoice_payable_online(uuid), public.invoice_pay_path(uuid),
  public.record_checkout_payment(text, numeric, text, timestamptz) to service_role;
