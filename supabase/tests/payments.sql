-- Checks for online payments (migration 0004). Any failed expectation raises and stops the run.
-- Run on a fresh database after supabase_stub.sql + all migrations:  psql -v ON_ERROR_STOP=1 -f supabase/tests/payments.sql
-- Older tables get blanket access here; the tables from 0004 must work with only the grants the migration gives them.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not in
    ('payment_accounts','payment_account_secrets','invoice_pay_links','invoice_checkouts','invoice_reminder_settings','invoice_emails')
  loop execute format('grant all on public.%I to authenticated, service_role', t); end loop;
end $$;
grant usage on schema public to service_role;

create function pg_temp.expect(label text, got text, want text) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;

insert into auth.users values
  ('11111111-1111-1111-1111-111111111111','owner@x.test','{}'),
  ('33333333-3333-3333-3333-333333333333','max@x.test','{}'),
  ('55555555-5555-5555-5555-555555555555','other@x.test','{}');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.create_business('{"name":"Acme","currency":"USD"}'::jsonb);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select public.create_business('{"name":"Other Co","currency":"USD"}'::jsonb);
reset role;
select id as bid from public.businesses where name = 'Acme' \gset
insert into public.business_members (business_id, user_id, role) values (:'bid','33333333-3333-3333-3333-333333333333','manager');
insert into public.invoices (business_id, number, issue_date, due_date, status, total) values (:'bid','INV-1','2026-01-01','2026-01-31','sent',100) returning id as inv \gset
insert into public.invoices (business_id, number, issue_date, due_date, status, total) values (:'bid','INV-2','2026-01-01','2026-01-31','draft',100) returning id as draft \gset
insert into public.invoices (business_id, number, issue_date, due_date, status, total, source) values (:'bid','INV-3','2026-01-01','2026-01-31','sent',100,'connected') returning id as synced \gset
insert into public.invoices (business_id, number, issue_date, due_date, status, total) values (:'bid','INV-4','2026-01-01','2026-01-31','void',50) returning id as voided \gset

select pg_temp.expect('no pay link until Stripe is connected', public.invoice_pay_path(:'inv'), null);
insert into public.payment_accounts (business_id, livemode) values (:'bid', true) returning id as acct \gset
insert into public.payment_account_secrets (account_id, business_id, api_key_encrypted) values (:'acct', :'bid', 'v1.x');
select public.invoice_pay_path(:'inv') as path \gset
select pg_temp.expect('pay link has an unguessable token', (:'path' ~ '^/pay/[0-9a-f]{64}$')::text, 'true');
select pg_temp.expect('pay link is stable', public.invoice_pay_path(:'inv'), :'path');
select pg_temp.expect('no pay link for drafts', public.invoice_pay_path(:'draft'), null);
select pg_temp.expect('no pay link for synced invoices', public.invoice_pay_path(:'synced'), null);
select pg_temp.expect('no pay link for void invoices', public.invoice_pay_path(:'voided'), null);

insert into public.invoice_checkouts (business_id, invoice_id, stripe_session_id, amount, currency, livemode, expires_at) values
  (:'bid', :'inv', 'cs_1', 40, 'USD', true, now()), (:'bid', :'inv', 'cs_2', 60, 'USD', true, now()), (:'bid', :'voided', 'cs_3', 50, 'USD', true, now());
select pg_temp.expect('payment recorded', public.record_checkout_payment('cs_1', 40, 'pi_1')::text, 'true');
select pg_temp.expect('repeat report ignored', public.record_checkout_payment('cs_1', 40, 'pi_1')::text, 'false');
select pg_temp.expect('partial', (select status || ' ' || amount_paid from public.invoices where id = :'inv'), 'partial 40.00');
select public.record_checkout_payment('cs_2', 60, 'pi_2');
select pg_temp.expect('paid', (select status || ' ' || amount_paid from public.invoices where id = :'inv'), 'paid 100.00');
select pg_temp.expect('one payment row each', (select count(*)::text from public.payments where invoice_id = :'inv'), '2');
select pg_temp.expect('no pay link once paid', public.invoice_pay_path(:'inv'), null);
select public.record_checkout_payment('cs_3', 50, 'pi_3');
select pg_temp.expect('void stays void but the money is recorded', (select status || ' ' || amount_paid from public.invoices where id = :'voided'), 'void 50.00');

insert into public.invoice_emails (business_id, invoice_id, kind, step, to_email) values (:'bid', :'inv', 'reminder', 7, 'c@x.test');
do $$ begin
  insert into public.invoice_emails (business_id, invoice_id, kind, step, to_email) select business_id, invoice_id, kind, step, to_email from public.invoice_emails;
  raise exception 'FAIL duplicate reminder accepted';
exception when unique_violation then raise notice 'ok  the same reminder cannot be claimed twice'; end $$;
insert into public.invoice_reminder_settings (business_id) values (:'bid');

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('owner sees checkouts', (select count(*)::text from public.invoice_checkouts), '3');
select pg_temp.expect('owner is notified', (select count(*)::text from public.notifications where kind = 'invoice_paid'), '3');
do $$ begin
  perform 1 from public.payment_account_secrets;
  raise exception 'FAIL browser could read the key table';
exception when insufficient_privilege then raise notice 'ok  owner never sees the key'; end $$;
do $$ begin
  perform public.record_checkout_payment('cs_1', 1, null);
  raise exception 'FAIL browser could record a payment';
exception when insufficient_privilege then raise notice 'ok  browser cannot record payments'; end $$;
do $$ begin
  insert into public.payment_accounts (business_id) select id from public.businesses;
  raise exception 'FAIL browser could write a payment account';
exception when insufficient_privilege then raise notice 'ok  browser cannot write payment accounts'; end $$;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect('manager sees no checkouts', (select count(*)::text from public.invoice_checkouts), '0');
select pg_temp.expect('manager sees no amounts in notifications', (select count(*)::text from public.notifications where kind = 'invoice_paid'), '0');
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.expect('other business sees nothing', (select (select count(*) from public.payment_accounts) + (select count(*) from public.invoice_pay_links) + (select count(*) from public.invoice_emails) || ''), '0');
reset role;

set role service_role;
select pg_temp.expect('server can read keys', (select count(*)::text from public.payment_account_secrets), '1');
select pg_temp.expect('server can get a pay path', public.invoice_pay_path(:'draft'), null);
reset role;
