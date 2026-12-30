-- RLS checks for AI providers and connectors (migration 0003). Any failed expectation raises and stops the run.
-- Run after supabase_stub.sql + all migrations:  psql -v ON_ERROR_STOP=1 -f supabase/tests/integrations_rls.sql
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
grant select on auth.users to authenticated;

create function pg_temp.expect(label text, got bigint, want bigint) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;

insert into auth.users values
  ('11111111-1111-1111-1111-111111111111','owner@x.test','{}'),
  ('22222222-2222-2222-2222-222222222222','eve@x.test','{}'),
  ('33333333-3333-3333-3333-333333333333','max@x.test','{}'),
  ('44444444-4444-4444-4444-444444444444','mia@x.test','{}'),
  ('55555555-5555-5555-5555-555555555555','other@x.test','{}');

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.create_business('{"name":"Acme","currency":"USD"}'::jsonb);
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select public.create_business('{"name":"Other Co","currency":"USD"}'::jsonb);
reset role;

select id as bid from public.businesses where name = 'Acme' \gset
select id as bid2 from public.businesses where name = 'Other Co' \gset
insert into public.business_members (business_id, user_id, role) values
  (:'bid','22222222-2222-2222-2222-222222222222','employee'),
  (:'bid','33333333-3333-3333-3333-333333333333','manager'),
  (:'bid','44444444-4444-4444-4444-444444444444','manager');

-- Server-side writes (service role): owner's shared Drive, Max's private Gmail, the other business's Gmail.
insert into public.integrations (business_id, provider, status, account_key, connected_by, share_with_managers)
  values (:'bid','google_drive','connected','owner@x.test','11111111-1111-1111-1111-111111111111', true) returning id as i_owner \gset
insert into public.integrations (business_id, provider, status, account_key, connected_by, share_with_managers)
  values (:'bid','gmail','connected','max@x.test','33333333-3333-3333-3333-333333333333', false) returning id as i_max \gset
insert into public.integrations (business_id, provider, status, account_key, connected_by)
  values (:'bid2','gmail','connected','other@x.test','55555555-5555-5555-5555-555555555555') returning id as i_other \gset
-- A second account of the same service is allowed; the same account twice is not.
insert into public.integrations (business_id, provider, status, account_key, connected_by)
  values (:'bid','gmail','connected','owner@x.test','11111111-1111-1111-1111-111111111111');
do $$ begin
  insert into public.integrations (business_id, provider, account_key) select business_id, provider, account_key from public.integrations where account_key = 'max@x.test';
  raise exception 'FAIL duplicate account accepted';
exception when unique_violation then raise notice 'ok  same account cannot be connected twice'; end $$;

insert into public.integration_items (business_id, integration_id, provider, kind, external_id, title) values
  (:'bid', :'i_owner', 'google_drive', 'file', 'f1', 'Budget'),
  (:'bid', :'i_max', 'gmail', 'message', 'x1', 'Max private'),
  (:'bid2', :'i_other', 'gmail', 'message', 'o1', 'Other business');
insert into public.emails (business_id, integration_id, provider, external_id, from_name, from_email, subject, received_at) values
  (:'bid', :'i_max', 'gmail', 'm1', 'A', 'a@b.com', 'Max mailbox', now()),
  (:'bid', null, 'gmail', 'm0', 'A', 'a@b.com', 'Legacy business inbox', now());
insert into public.integration_sync_runs (business_id, integration_id, trigger, status) values (:'bid', :'i_max', 'manual', 'success');
insert into public.ai_provider_connections (business_id, user_id, provider, key_hint) values
  (:'bid','11111111-1111-1111-1111-111111111111','anthropic','abcd') returning id as c_owner \gset
insert into public.ai_provider_secrets (connection_id, business_id, api_key_encrypted) values (:'c_owner', :'bid', 'v1.iv.tag.data');
insert into public.ai_usage (business_id, user_id, provider, model, input_tokens, output_tokens) values
  (:'bid','33333333-3333-3333-3333-333333333333','openai','gpt-6.2-sol',10,10);

set role authenticated;

-- Owner
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('owner sees own business items only', (select count(*) from public.integration_items), 2);
select pg_temp.expect('owner sees mailbox + legacy mail', (select count(*) from public.emails), 2);
select pg_temp.expect('owner sees team AI usage', (select count(*) from public.ai_usage), 1);
select pg_temp.expect('owner sees own AI connection', (select count(*) from public.ai_provider_connections), 1);
select pg_temp.expect('owner cannot read encrypted keys', (select count(*) from public.ai_provider_secrets), 0);
select pg_temp.expect('owner cannot read OAuth tokens', (select count(*) from public.integration_tokens), 0);
do $$ begin
  update public.integration_items set title = 'changed' where external_id = 'f1';
  raise exception 'FAIL content edit allowed';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok  synced content cannot be edited from the browser';
end $$;
update public.integration_items set client_id = null where external_id = 'f1';
select pg_temp.expect('linking to a client is allowed', (select count(*) from public.integration_items where external_id = 'f1'), 1);

-- Max (manager who connected his own Gmail, not shared)
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select pg_temp.expect('Max sees shared Drive + his Gmail', (select count(*) from public.integration_items), 2);
select pg_temp.expect('Max sees his mailbox + legacy mail', (select count(*) from public.emails), 2);
select pg_temp.expect('Max sees his sync history', (select count(*) from public.integration_sync_runs), 1);
select pg_temp.expect('Max sees his own AI usage', (select count(*) from public.ai_usage), 1);
select pg_temp.expect('Max does not see the owner''s AI connection', (select count(*) from public.ai_provider_connections), 0);

-- Mia (another manager)
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select pg_temp.expect('Mia sees only the shared Drive', (select count(*) from public.integration_items), 1);
select pg_temp.expect('Mia does not see Max''s mailbox', (select count(*) from public.emails where integration_id is not null), 0);
select pg_temp.expect('Mia still sees the legacy business inbox', (select count(*) from public.emails where integration_id is null), 1);
select pg_temp.expect('Mia does not see Max''s sync history', (select count(*) from public.integration_sync_runs), 0);
select pg_temp.expect('Mia does not see Max''s AI usage', (select count(*) from public.ai_usage), 0);
insert into public.ai_preferences (business_id, default_provider) values (:'bid', 'anthropic');
select pg_temp.expect('Mia can save her own AI preferences', (select count(*) from public.ai_preferences), 1);

-- Eve (employee)
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select pg_temp.expect('employee sees no synced items', (select count(*) from public.integration_items), 0);
select pg_temp.expect('employee sees no mail', (select count(*) from public.emails), 0);
select pg_temp.expect('employee sees no AI connections', (select count(*) from public.ai_provider_connections), 0);
select pg_temp.expect('employee sees no AI usage', (select count(*) from public.ai_usage), 0);
select pg_temp.expect('employee sees no AI preferences', (select count(*) from public.ai_preferences), 0);
do $$ begin
  insert into public.ai_preferences (business_id, default_provider) select id, 'openai' from public.businesses limit 1;
  raise exception 'FAIL employee saved AI preferences';
exception when insufficient_privilege then raise notice 'ok  employee cannot save AI preferences'; end $$;
select pg_temp.expect('employee cannot connect an AI provider', (select count(*) from public.ai_provider_connections), 0);
do $$ begin
  insert into public.ai_provider_connections (business_id, provider) select id, 'openai' from public.businesses limit 1;
  raise exception 'FAIL employee created an AI connection';
exception when insufficient_privilege then raise notice 'ok  employee cannot create an AI connection'; end $$;

-- Other business owner
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select pg_temp.expect('other business sees only its own items', (select count(*) from public.integration_items), 1);
select pg_temp.expect('other business sees none of Acme''s mail', (select count(*) from public.emails), 0);
select pg_temp.expect('other business sees none of Acme''s integrations', (select count(*) from public.integrations where business_id = :'bid'), 0);

reset role;
select 'INTEGRATIONS_RLS_OK';
