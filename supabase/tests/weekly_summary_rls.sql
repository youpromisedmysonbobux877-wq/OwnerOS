-- RLS checks for the weekly summary (migration 0006). Any failed expectation raises and stops the run.
-- Run on a fresh database after supabase_stub.sql + all migrations. Uses the migration's own grants for its tables.
grant select on public.business_members, public.businesses to authenticated;

create function pg_temp.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;

insert into auth.users values
  ('11111111-1111-1111-1111-111111111111','owner@x.test','{}'), ('33333333-3333-3333-3333-333333333333','max@x.test','{}'), ('55555555-5555-5555-5555-555555555555','other@x.test','{}');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.create_business('{"name":"Acme","currency":"USD"}'::jsonb);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select public.create_business('{"name":"Other Co","currency":"USD"}'::jsonb);
reset role;
select id as bid from public.businesses where name = 'Acme' \gset
insert into public.business_members (business_id, user_id, role) values (:'bid','33333333-3333-3333-3333-333333333333','manager');

insert into public.weekly_summary_settings (business_id, user_id, enabled) values (:'bid','11111111-1111-1111-1111-111111111111', true);
insert into public.weekly_summaries (business_id, user_id, kind, period_start, period_end) values
  (:'bid','11111111-1111-1111-1111-111111111111','scheduled','2026-12-21','2026-12-27'),
  (:'bid','11111111-1111-1111-1111-111111111111','manual','2026-12-21','2026-12-27'),
  (:'bid','11111111-1111-1111-1111-111111111111','manual','2026-12-21','2026-12-27');
do $$ begin
  insert into public.weekly_summaries (business_id, user_id, kind, period_start, period_end) select business_id, user_id, 'scheduled', period_start, period_end from public.weekly_summaries where kind = 'scheduled';
  raise exception 'FAIL second scheduled summary accepted';
exception when unique_violation then raise notice 'ok  one scheduled summary per week'; end $$;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('owner reads own setting', (select count(*) from public.weekly_summary_settings), 1);
select pg_temp.expect('owner reads own history', (select count(*) from public.weekly_summaries), 3);
do $$ begin
  update public.weekly_summary_settings set enabled = false;
  raise exception 'FAIL browser write allowed';
exception when insufficient_privilege then raise notice 'ok  settings are written by the server only'; end $$;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect('manager sees nothing', (select count(*) from public.weekly_summary_settings) + (select count(*) from public.weekly_summaries), 0);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.expect('another business sees nothing', (select count(*) from public.weekly_summary_settings) + (select count(*) from public.weekly_summaries), 0);
reset role;
select 'WEEKLY_SUMMARY_RLS_OK';
