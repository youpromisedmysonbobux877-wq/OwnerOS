-- Checks for online booking (0008) and table access under Supabase's current defaults (0010).
-- Run on a database where nothing is granted automatically: supabase_stub.sql + every migration, then
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/booking_and_grants.sql
-- Unlike integrations_rls.sql, this file grants nothing itself.
create function pg_temp.expect(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;
create function pg_temp.fails(label text, stmt text, pattern text) returns void language plpgsql as $$
begin
  execute stmt;
  raise exception 'FAIL %: it was allowed', label;
exception when others then
  if sqlerrm like 'FAIL%' or sqlerrm !~ pattern then raise exception 'FAIL %: %', label, sqlerrm; end if;
  raise notice 'ok  %', label;
end $$;
do $$ begin execute format('grant usage on schema %I to authenticated, anon, service_role', (select nspname from pg_namespace where oid = pg_my_temp_schema())); end $$;

-- ---- Access -----------------------------------------------------------------
select pg_temp.expect('row-level security is on for every public table', count(*), 0::bigint) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not (relrowsecurity and relforcerowsecurity);
select pg_temp.expect('the server can use every table', count(*), 0::bigint) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
  and not (has_table_privilege('service_role', oid, 'select') and has_table_privilege('service_role', oid, 'insert') and has_table_privilege('service_role', oid, 'update') and has_table_privilege('service_role', oid, 'delete'));
select pg_temp.expect('visitors can use no table', count(*), 0::bigint) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and has_table_privilege('anon', oid, 'select, insert, update, delete');
select pg_temp.expect('stored credentials are closed to signed-in people', count(*), 0::bigint) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname ~ '(secret|token)' and has_table_privilege('authenticated', oid, 'select, insert, update, delete');
select pg_temp.expect('signed-in people can reach every other table', string_agg(relname::text, ','), null) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and relname !~ '(secret|token)' and not has_table_privilege('authenticated', oid, 'select');

insert into auth.users values
  ('11111111-1111-1111-1111-111111111111','owner@x.test','{}'), ('22222222-2222-2222-2222-222222222222','eve@x.test','{}'),
  ('33333333-3333-3333-3333-333333333333','max@x.test','{}'), ('55555555-5555-5555-5555-555555555555','other@x.test','{}');
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select id as bid from public.create_business('{"name":"Acme","currency":"USD"}'::jsonb) \gset
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select id as bid2 from public.create_business('{"name":"Other Co","currency":"USD"}'::jsonb) \gset
reset role;
insert into public.business_members (business_id, user_id, role) values
  (:'bid','22222222-2222-2222-2222-222222222222','employee'), (:'bid','33333333-3333-3333-3333-333333333333','manager');
insert into public.integrations (business_id, provider, status, account_key) values (:'bid','google_calendar','connected','a') returning id as cal \gset
insert into public.integrations (business_id, provider, status, account_key) values (:'bid2','google_calendar','connected','b') returning id as cal2 \gset

-- ---- Everyday work as a signed-in owner, with no blanket grants ----------------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('owner reads own business', count(*), 1::bigint) from public.businesses;
insert into public.clients (business_id, name, email) values (:'bid', 'Old Client', 'Client@X.test') returning id as client \gset
insert into public.invoices (business_id, client_id, number, issue_date, due_date) values (:'bid', :'client', 'INV-1', current_date, current_date);
update public.invoices set notes = 'x' where number = 'INV-1';
delete from public.invoices where number = 'INV-1';
select public.clock_in(:'bid') is not null as clocked \gset
select pg_temp.expect('owner reads the audit log', count(*) > 0, true) from public.audit_logs;
select pg_temp.fails('people cannot write the audit log', format('insert into public.audit_logs (business_id, action, entity) values (%L, ''x'', ''x'')', :'bid'), 'permission denied');
select pg_temp.fails('people cannot read stored tokens', 'select * from public.integration_tokens', 'permission denied');

-- ---- Booking page setup -------------------------------------------------------
insert into public.booking_pages (business_id, slug, enabled, timezone, buffer_minutes, calendar_integration_id) values (:'bid', 'acme', true, 'America/New_York', 15, :'cal') returning id as page \gset
insert into public.booking_services (business_id, name, duration_minutes, location) values (:'bid', 'Intro', 30, 'Phone') returning id as svc \gset
select pg_temp.fails('another business''s calendar is refused', format('update public.booking_pages set calendar_integration_id = %L', :'cal2'), 'Choose a calendar');
select pg_temp.fails('unknown time zone is refused', 'update public.booking_pages set timezone = ''Mars/Base''', 'Unknown time zone');
select pg_temp.fails('reserved address is refused', 'update public.booking_pages set slug = ''manage''', 'check constraint');
select pg_temp.fails('people cannot call the booking function', format('select public.create_booking(%L, %L, now() + interval ''1 day'', ''a'', ''a@a.co'', null, null, ''UTC'')', :'page', :'svc'), 'permission denied');
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.fails('an address is used once', format('insert into public.booking_pages (business_id, slug) values (%L, ''acme'')', :'bid2'), 'duplicate key');
select pg_temp.expect('other businesses see no page', count(*), 0::bigint) from public.booking_pages;

-- ---- Booking, as the server --------------------------------------------------
reset role; set role service_role;
select date_trunc('hour', now()) + interval '2 days' as t \gset
select id as bk, client_id as bk_client, event_id as ev, calendar_status as cs from public.create_booking(:'page', :'svc', :'t', 'Cleo', 'client@x.test', null, 'Hi', 'Europe/Paris') \gset
select pg_temp.expect('existing client is matched', :'bk_client'::uuid, :'client'::uuid);
select pg_temp.expect('booking waits for the connected calendar', :'cs'::text, 'pending');
select pg_temp.expect('client keeps their name', name, 'Old Client') from public.clients where id = :'client';
select pg_temp.expect('event is on the owner''s calendar', cardinality(attendee_ids), 1) from public.events where id = :'ev';
select pg_temp.expect('owner is notified', count(*), 1::bigint) from public.notifications where kind = 'booking';
select pg_temp.fails('same time is refused', format('select public.create_booking(%L, %L, %L, ''B'', ''b@x.test'', null, null, ''UTC'')', :'page', :'svc', :'t'), 'slot_taken');
select pg_temp.fails('time inside the gap is refused', format('select public.create_booking(%L, %L, %L::timestamptz + interval ''40 minutes'', ''B'', ''b@x.test'', null, null, ''UTC'')', :'page', :'svc', :'t'), 'slot_taken');
select client_id as lead from public.create_booking(:'page', :'svc', :'t'::timestamptz + interval '45 minutes', 'Bo', 'B@x.test', null, null, 'UTC') \gset
select pg_temp.expect('new visitor becomes a lead', status || ' ' || email, 'lead b@x.test') from public.clients where id = :'lead';
select pg_temp.fails('past time is refused', format('select public.create_booking(%L, %L, now() - interval ''1 hour'', ''B'', ''b@x.test'', null, null, ''UTC'')', :'page', :'svc'), 'slot_taken');
do $$ declare p uuid; s uuid; begin
  select id into p from public.booking_pages where slug = 'acme'; select id into s from public.booking_services limit 1;
  for i in 1..5 loop perform public.create_booking(p, s, now() + make_interval(days => 5 + i), 'Spam', 'spam@x.test', null, null, 'UTC'); end loop;
  begin perform public.create_booking(p, s, now() + interval '20 days', 'Spam', 'SPAM@x.test', null, null, 'UTC'); raise exception 'FAIL no limit per person';
  exception when others then if sqlerrm not like '%too_many%' then raise; end if; raise notice 'ok  one person can hold five upcoming bookings'; end;
end $$;

select pg_temp.expect('cancel works', status || ' ' || cancelled_by, 'cancelled client') from public.cancel_booking(:'bk', 'client');
select pg_temp.expect('cancelling twice changes nothing', cancelled_by, 'client') from public.cancel_booking(:'bk', 'business');
select pg_temp.expect('event is removed', count(*), 0::bigint) from public.events where id = :'ev';
update public.booking_pages set enabled = false;
select pg_temp.fails('a page that is off takes nothing', format('select public.create_booking(%L, %L, %L, ''B'', ''c@x.test'', null, null, ''UTC'')', :'page', :'svc', :'t'), 'page_closed');

-- ---- Who sees bookings --------------------------------------------------------
reset role; set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect('managers see bookings', count(*), 7::bigint) from public.bookings;
update public.booking_pages set enabled = true;
select pg_temp.expect('managers cannot change the page', enabled, false) from public.booking_pages;
update public.bookings set status = 'cancelled';
select pg_temp.expect('nobody edits bookings directly', count(*), 6::bigint) from public.bookings where status = 'confirmed';
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.expect('employees see no bookings', count(*), 0::bigint) from public.bookings;
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.expect('other businesses see no bookings', count(*), 0::bigint) from public.bookings;
reset role; set role anon;
select pg_temp.fails('visitors cannot read bookings', 'select * from public.bookings', 'permission denied');
reset role;
\echo ALL PASSED
