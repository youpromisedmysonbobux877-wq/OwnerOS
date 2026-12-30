-- Checks for bank and accounting sync (migration 0005). Any failed expectation raises and stops the run.
-- Run on a fresh database after supabase_stub.sql + all migrations.
create function pg_temp.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;
grant select, insert, update, delete on public.invoices, public.expenses, public.payments, public.financial_records, public.audit_logs to authenticated, service_role;
grant select on public.integrations, public.business_members, public.employees, public.role_permissions, public.profiles to authenticated;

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
set request.jwt.claim.sub = '';
select id as bid from public.businesses where name = 'Acme' \gset
insert into public.business_members (business_id, user_id, role) values (:'bid','33333333-3333-3333-3333-333333333333','manager');
-- Shared with managers on purpose: bank data must stay owner-only even then.
insert into public.integrations (business_id, provider, status, account_key, connected_by, share_with_managers)
  values (:'bid','plaid','connected','item-1','11111111-1111-1111-1111-111111111111', true) returning id as i1 \gset

set role service_role;
insert into public.bank_accounts (business_id, integration_id, external_id, name) values (:'bid', :'i1', 'a1', 'Checking') returning id as a1 \gset
insert into public.bank_transactions (business_id, integration_id, account_id, external_id, date, name, amount) values (:'bid', :'i1', :'a1', 't1', current_date, 'Coffee', 4.5);
insert into public.accounting_contacts (business_id, integration_id, external_id, name) values (:'bid', :'i1', 'c1', 'Customer');
insert into public.expenses (business_id, integration_id, external_id, date, amount, source) values (:'bid', :'i1', 'txn:t1', current_date, 4.5, 'connected');
insert into public.expenses (business_id, date, amount) values (:'bid', current_date, 10), (:'bid', current_date, 11);
do $$ begin
  insert into public.expenses (business_id, integration_id, external_id, date, amount) select business_id, integration_id, external_id, date, amount from public.expenses where external_id = 'txn:t1';
  raise exception 'FAIL same transaction stored twice';
exception when unique_violation then raise notice 'ok  a synced row cannot be stored twice'; end $$;
update public.expenses set amount = 5 where external_id = 'txn:t1';
reset role;
select pg_temp.expect('server sync writes skip the audit log', (select count(*) from public.audit_logs where entity = 'expenses'), 0);

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('owner sees bank accounts', (select count(*) from public.bank_accounts), 1);
select pg_temp.expect('owner sees bank transactions', (select count(*) from public.bank_transactions), 1);
select pg_temp.expect('owner sees accounting contacts', (select count(*) from public.accounting_contacts), 1);
update public.expenses set amount = 6;
select pg_temp.expect('a person''s edits are audited, synced rows included', (select count(*) from public.audit_logs where entity = 'expenses'), 3);
do $$ begin
  update public.bank_transactions set amount = 0;
  raise exception 'FAIL browser changed a bank transaction';
exception when insufficient_privilege then raise notice 'ok  bank data cannot be edited from the browser'; end $$;

set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect('manager sees no bank accounts, even if shared', (select count(*) from public.bank_accounts), 0);
select pg_temp.expect('manager sees no bank transactions', (select count(*) from public.bank_transactions), 0);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.expect('another business sees no bank data', (select count(*) from public.bank_transactions), 0);
reset role;

set role anon;
do $$ begin
  perform 1 from public.bank_accounts;
  raise exception 'FAIL anonymous read allowed';
exception when insufficient_privilege then raise notice 'ok  anonymous visitors cannot read bank data'; end $$;
reset role;
select 'BANK_ACCOUNTING_RLS_OK';
