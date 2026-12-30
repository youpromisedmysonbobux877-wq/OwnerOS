-- Access checks for the client portal (migration 0007). Any failed expectation raises and stops the run.
-- Run after supabase_stub.sql + all migrations:  psql -v ON_ERROR_STOP=1 -f supabase/tests/client_portal_rls.sql
-- (the migration grants to service_role, which plain Postgres lacks: `create role service_role nologin bypassrls;` first)

-- Older tables rely on Supabase's default grants. The four new tables must work with only the migration's own grants.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not in ('client_portal_users','quotes','client_files','client_messages') loop
    execute format('grant all on public.%I to authenticated', t);
  end loop;
end $$;
grant select, insert, delete on storage.objects to authenticated;
alter table auth.users add column if not exists email_confirmed_at timestamptz;

create function pg_temp.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;
-- Runs a statement that must be refused with a message (or SQLSTATE text) matching `want`.
create function pg_temp.refused(label text, stmt text, want text) returns void language plpgsql as $$
begin
  begin execute stmt;
  exception when others then
    if sqlerrm !~* want then raise exception 'FAIL %: refused for another reason: %', label, sqlerrm; end if;
    raise notice 'ok  %', label; return;
  end;
  raise exception 'FAIL %: was allowed', label;
end $$;
-- Runs a statement that must touch no rows.
create function pg_temp.no_rows(label text, stmt text) returns void language plpgsql as $$
declare n bigint; begin
  execute stmt; get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL %: touched % rows', label, n; end if;
  raise notice 'ok  %', label;
end $$;

insert into auth.users (id, email, email_confirmed_at) values
  ('11111111-1111-1111-1111-111111111111','owner@x.test', now()),
  ('33333333-3333-3333-3333-333333333333','max@x.test', now()),
  ('22222222-2222-2222-2222-222222222222','eve@x.test', now()),
  ('55555555-5555-5555-5555-555555555555','other@x.test', now()),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','ann@client-a.test', now()),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','bob@client-b.test', now()),
  ('cccccccc-cccc-cccc-cccc-cccccccccccc','cy@client-c.test', now()),
  ('dddddddd-dddd-dddd-dddd-dddddddddddd','fake@client-a.test', null);

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.create_business('{"name":"Acme","currency":"USD"}'::jsonb);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select public.create_business('{"name":"Other Co","currency":"USD"}'::jsonb);
reset role;
select id as bid from public.businesses where name = 'Acme' \gset
select id as bid2 from public.businesses where name = 'Other Co' \gset
insert into public.business_members (business_id, user_id, role) values
  (:'bid','33333333-3333-3333-3333-333333333333','manager'), (:'bid','22222222-2222-2222-2222-222222222222','employee');
insert into public.clients (business_id, name, company, notes) values (:'bid','Ann','Client A','SECRET crm note') returning id as ca \gset
insert into public.clients (business_id, name, company) values (:'bid','Bob','Client B') returning id as cb \gset
insert into public.clients (business_id, name, company) values (:'bid2','Cy','Client C') returning id as cc \gset
insert into public.invoices (business_id, client_id, number, issue_date, due_date, status, total, items, notes) values
  (:'bid',:'ca','A-1','2026-12-01','2026-12-31','sent',100,'[{"description":"Work","quantity":1,"unit_price":100,"product_id":"INTERNAL"}]','SECRET invoice note'),
  (:'bid',:'ca','A-DRAFT','2026-12-01','2026-12-31','draft',999,'[]',null),
  (:'bid',:'ca','A-VOID','2026-12-01','2026-12-31','void',999,'[]',null),
  (:'bid',:'cb','B-1','2026-12-01','2026-12-31','sent',200,'[]',null),
  (:'bid2',:'cc','C-1','2026-12-01','2026-12-31','sent',300,'[]',null),
  -- another business pointing at Client A must not reach Client A's portal
  (:'bid2',:'ca','X-1','2026-12-01','2026-12-31','sent',400,'[]',null);

-- Owner invites -------------------------------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.refused('manager cannot invite (would reveal invoices)', format('select public.client_portal_invite(%L, %L)', :'ca', 'max@x.test'), 'only the owner');
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.refused('another business cannot invite for this client', format('select public.client_portal_invite(%L, %L)', :'ca', 'other@x.test'), 'only the owner');
select public.client_portal_invite(:'cc', 'cy@client-c.test') as tok_c \gset
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.client_portal_invite(:'ca', 'Ann@Client-A.test') as tok_old \gset
select public.client_portal_invite(:'ca', 'ann@client-a.test') as tok_a \gset
select public.client_portal_invite(:'cb', 'bob@client-b.test') as tok_b \gset
select public.client_portal_invite(:'ca', 'fake@client-a.test') as tok_fake \gset
select pg_temp.expect('inviting twice keeps one row per person', (select count(*) from public.client_portal_users where client_id = :'ca'), 2);
select pg_temp.expect('the token is not stored', (select count(*) from public.client_portal_users where token_hash = :'tok_a'), 0);
select pg_temp.refused('owner cannot write access rows directly', format('insert into public.client_portal_users (business_id, client_id, email) values (%L,%L,%L)', :'bid', :'ca', 'z@z.test'), 'permission denied');
insert into public.quotes (business_id, client_id, number, title, status, total, items) values
  (:'bid',:'ca','Q-1','Website','sent',500,'[{"description":"Site","quantity":1,"unit_price":500}]') returning id as qa \gset
insert into public.quotes (business_id, client_id, number, title, status, total) values (:'bid',:'ca','Q-2','Draft quote','draft',1) returning id as qdraft \gset
insert into public.quotes (business_id, client_id, number, title, status, total, issue_date, valid_until) values (:'bid',:'ca','Q-3','Old quote','sent',1,'2020-01-01','2020-01-31') returning id as qexp \gset
insert into public.quotes (business_id, client_id, number, title, status, total) values (:'bid',:'cb','Q-4','For B','sent',1) returning id as qb \gset
select pg_temp.refused('owner cannot approve for the client', format('update public.quotes set status = %L where id = %L', 'approved', :'qa'), 'only the client');
select pg_temp.refused('owner cannot create an approved quote', format('insert into public.quotes (business_id, client_id, number, title, status) values (%L,%L,%L,%L,%L)', :'bid', :'ca', 'Q-9', 't', 'approved'), 'draft or as sent');
select pg_temp.refused('quotes cannot point at another business''s client', format('insert into public.quotes (business_id, client_id, number, title) values (%L,%L,%L,%L)', :'bid', :'cc', 'Q-8', 't'), 'row-level security');

-- Accepting ------------------------------------------------------------------------------------------------------
reset role; set role anon; set request.jwt.claim.sub = '';
select pg_temp.expect('invite page shows who invited you', (public.client_portal_invite_info(:'tok_a')->>'business_name' = 'Acme')::int, 1);
select pg_temp.expect('a wrong token shows nothing', (public.client_portal_invite_info('nope') is null)::int, 1);
select pg_temp.refused('signed-out visitors cannot call portal functions', 'select public.client_portal_list()', 'permission denied');
select pg_temp.refused('signed-out visitors cannot read quotes', 'select * from public.quotes', 'permission denied');
reset role; set role authenticated;
set request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select pg_temp.refused('a leaked link does not work for someone else', format('select public.client_portal_accept(%L)', :'tok_a'), 'different email');
set request.jwt.claim.sub = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
select pg_temp.refused('an unconfirmed email cannot accept', format('select public.client_portal_accept(%L)', :'tok_fake'), 'different email');
set request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select pg_temp.expect('having the email but no link gives nothing', jsonb_array_length(public.client_portal_list()), 0);
select pg_temp.refused('a replaced link stops working', format('select public.client_portal_accept(%L)', :'tok_old'), 'no longer valid');
select public.client_portal_accept(:'tok_a') as ga \gset
select pg_temp.refused('a link works once', format('select public.client_portal_accept(%L)', :'tok_a'), 'no longer valid');
set request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select public.client_portal_accept(:'tok_b') as gb \gset
set request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
select public.client_portal_accept(:'tok_c') as gc \gset

-- Ann, client of Acme --------------------------------------------------------------------------------------------
set request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select pg_temp.expect('Ann sees one portal', jsonb_array_length(public.client_portal_list()), 1);
-- Every table in the schema, old and new: a client must read zero rows (her own profile aside).
do $$ declare t text; n bigint; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'profiles' loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'FAIL client can read % rows of %', n, t; end if;
  end loop;
  raise notice 'ok  client reads zero rows from every table';
end $$;
select pg_temp.expect('Ann sees only her own profile', (select count(*) from public.profiles), 1);
select public.client_portal_data(:'ga') as da \gset
select pg_temp.expect('Ann sees one invoice (no draft, void, other client or other business)', jsonb_array_length((:'da')::jsonb->'invoices'), 1);
select pg_temp.expect('Ann sees two quotes (no draft)', jsonb_array_length((:'da')::jsonb->'quotes'), 2);
select pg_temp.expect('no notes, product ids or drafts leak', (:'da' ~ 'SECRET|INTERNAL|DRAFT|Draft')::int, 0);
select pg_temp.refused('Ann cannot open Bob''s portal', format('select public.client_portal_data(%L)', :'gb'), 'don''t have access');
select pg_temp.refused('Ann cannot open another business''s portal', format('select public.client_portal_data(%L)', :'gc'), 'don''t have access');
select pg_temp.refused('Ann cannot message as Bob', format('select public.client_portal_send_message(%L, %L)', :'gb', 'hi'), 'don''t have access');
select pg_temp.refused('Ann cannot answer Bob''s quote', format('select public.client_portal_respond_quote(%L,%L,1,true)', :'ga', :'qb'), 'not found');
select pg_temp.refused('Ann cannot answer a draft', format('select public.client_portal_respond_quote(%L,%L,1,true)', :'ga', :'qdraft'), 'not found');
select pg_temp.refused('Ann cannot approve an expired quote', format('select public.client_portal_respond_quote(%L,%L,1,true)', :'ga', :'qexp'), 'expired');
select pg_temp.refused('Ann cannot use the internal helpers', format('select public.client_portal_grant(%L)', :'ga'), 'permission denied');
select pg_temp.refused('Ann cannot invite people', format('select public.client_portal_invite(%L,%L)', :'ca', 'friend@x.test'), 'only the owner');
select pg_temp.no_rows('Ann cannot change a quote directly', 'update public.quotes set total = 0');
select pg_temp.refused('Ann cannot write messages directly', format('insert into public.client_messages (business_id, client_id, body) values (%L,%L,%L)', :'bid', :'ca', 'x'), 'row-level security');
select pg_temp.refused('Ann cannot make herself a member', format('insert into public.business_members (business_id, user_id, role) values (%L, auth.uid(), %L)', :'bid', 'owner'), 'row-level security');

-- Files
select pg_temp.refused('Ann cannot upload to Bob''s folder', format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'vault', :'bid' || '/client-files/' || :'cb' || '/x.pdf'), 'row-level security');
select pg_temp.refused('Ann cannot upload to the vault', format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'vault', :'bid' || '/vault/x.pdf'), 'row-level security');
insert into storage.objects (bucket_id, name) values ('vault', :'bid' || '/client-files/' || :'ca' || '/a.pdf');
select public.client_portal_add_file(:'ga', :'bid' || '/client-files/' || :'ca' || '/a.pdf', 'a.pdf', 'application/pdf', 10);
select pg_temp.refused('Ann cannot register a file that isn''t hers', format('select public.client_portal_add_file(%L,%L,%L,null,1)', :'ga', :'bid' || '/client-files/' || :'cb' || '/b.pdf', 'b'), 'upload the file first');
reset role;
insert into storage.objects (bucket_id, name) values ('vault', :'bid' || '/receipts/r.pdf'), ('vault', :'bid' || '/client-files/' || :'cb' || '/b.pdf'), ('vault', :'bid' || '/client-files/' || :'ca' || '/unlisted.pdf');
insert into public.client_files (business_id, client_id, name, storage_path) values (:'bid', :'cb', 'b.pdf', :'bid' || '/client-files/' || :'cb' || '/b.pdf');
set role authenticated;
select pg_temp.expect('Ann can open only her listed file', (select count(*) from storage.objects), 1);

-- Messages and the owner's edit racing the client's approval
select public.client_portal_send_message(:'ga', 'Hello');
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
update public.quotes set total = 900 where id = :'qa';
set request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select pg_temp.refused('Ann cannot approve a version she has not seen', format('select public.client_portal_respond_quote(%L,%L,1,true)', :'ga', :'qa'), 'just updated');
select public.client_portal_respond_quote(:'ga', :'qa', 2, true, 'Go ahead');
select pg_temp.refused('a quote is answered once', format('select public.client_portal_respond_quote(%L,%L,2,false)', :'ga', :'qa'), 'already been answered');

-- Bob and Cy see their own only
set request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
select pg_temp.expect('Bob sees none of Ann''s messages', jsonb_array_length(public.client_portal_data(:'gb')->'messages'), 0);
select pg_temp.expect('Bob can open only his file', (select count(*) from storage.objects), 1);
set request.jwt.claim.sub = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
select pg_temp.expect('Cy sees only the other business''s invoice', (select count(*) from jsonb_array_elements(public.client_portal_data(:'gc')->'invoices')), 1);

-- Business side ---------------------------------------------------------------------------------------------------
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('owner sees the approval', (select count(*) from public.quotes where id = :'qa' and status = 'approved' and responded_by_email = 'ann@client-a.test'), 1);
select pg_temp.refused('approved quotes are locked', format('update public.quotes set total = 1 where id = %L', :'qa'), 'can''t be changed');
select pg_temp.refused('approval cannot be undone by the owner', format('update public.quotes set status = %L where id = %L', 'sent', :'qa'), 'can''t be changed');
update public.quotes set invoice_id = (select id from public.invoices where number = 'A-1') where id = :'qa';
select pg_temp.expect('an approved quote can link to its invoice', (select count(*) from public.quotes where id = :'qa' and invoice_id is not null and responded_by_name is not null), 1);
select pg_temp.refused('owner cannot forge a client message', format('insert into public.client_messages (business_id, client_id, from_client, body) values (%L,%L,true,%L)', :'bid', :'ca', 'x'), 'row-level security');
select pg_temp.expect('owner is notified (3 activities + 2 joins)', (select count(*) from public.notifications where kind = 'client_portal'), 5);
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect('manager cannot see quotes', (select count(*) from public.quotes), 0);
select pg_temp.expect('manager reads client messages', (select count(*) from public.client_messages), 1);
insert into public.client_messages (business_id, client_id, body, author_name) values (:'bid', :'ca', 'Hi Ann', 'Max');
select pg_temp.refused('manager cannot share a receipt through client files', format('insert into public.client_files (business_id, client_id, name, storage_path) values (%L,%L,%L,%L)', :'bid', :'ca', 'r', :'bid' || '/receipts/r.pdf'), 'row-level security');
select public.client_messages_mark_read(:'ca');
select pg_temp.expect('manager marks messages read', (select count(*) from public.client_messages where from_client and read_at is not null), 1);
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.expect('employee sees nothing', (select (select count(*) from public.quotes) + (select count(*) from public.client_messages) + (select count(*) from public.client_files) + (select count(*) from public.client_portal_users)), 0);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.expect('other business sees none of it', (select (select count(*) from public.quotes) + (select count(*) from public.client_messages) + (select count(*) from public.client_files where business_id = :'bid') + (select count(*) from public.client_portal_users where business_id = :'bid')), 0);
select pg_temp.refused('other business cannot revoke', format('select public.client_portal_revoke(%L)', :'ga'), 'only the owner');

-- Revoking cuts access at once
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.client_portal_revoke(:'ga');
set request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
select pg_temp.expect('revoked: no portals', jsonb_array_length(public.client_portal_list()), 0);
select pg_temp.refused('revoked: no data', format('select public.client_portal_data(%L)', :'ga'), 'don''t have access');
select pg_temp.expect('revoked: no files', (select count(*) from storage.objects), 0);
reset role;
select 'CLIENT_PORTAL_RLS_OK';
