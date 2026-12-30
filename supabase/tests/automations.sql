-- Automation engine checks (migration 0009). Any failed expectation raises and stops the run.
-- Run after supabase_stub.sql + migrations:  psql -v ON_ERROR_STOP=1 -f supabase/tests/automations.sql
-- The automation tables rely on the migration's own grants, so they are left out here.
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename not like 'automation%' loop
    execute format('grant all on public.%I to authenticated', t);
  end loop;
end $$;
grant all on all sequences in schema public to authenticated;
grant select on auth.users to authenticated;

create function pg_temp.expect(label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then raise exception 'FAIL %: got %, want %', label, got, want; end if;
  raise notice 'ok  %', label;
end $$;

insert into auth.users values
  ('11111111-1111-1111-1111-111111111111','owner@x.test','{}'),
  ('33333333-3333-3333-3333-333333333333','max@x.test','{}'),
  ('55555555-5555-5555-5555-555555555555','other@x.test','{}');
set role authenticated;
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select public.create_business('{"name":"Other Co"}'::jsonb);
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select public.create_business('{"name":"Acme"}'::jsonb);
reset role;
select id as bid from public.businesses where name = 'Acme' \gset
select id as bid2 from public.businesses where name = 'Other Co' \gset
insert into public.business_members (business_id, user_id, role) values (:'bid','33333333-3333-3333-3333-333333333333','manager');
insert into public.clients (business_id, name, company) values (:'bid2','Zed','Zed Secret Ltd') returning id as foreign_client \gset
insert into public.employees (business_id, full_name) values (:'bid2','Outsider') returning id as outsider \gset

-- Owner sets things up
set role authenticated;
insert into public.employees (business_id, full_name) values (:'bid','Eve') returning id as eve \gset
insert into public.clients (business_id, name, company) values (:'bid','Ann','Bloom') returning id as bloom \gset
insert into public.invoices (business_id, number, issue_date, due_date, total) values (:'bid','INV-1041','2026-12-01','2026-12-31',10);
insert into public.automations (business_id, name, enabled, trigger_type, trigger_config, actions) values
 (:'bid','Won deal',true,'deal_stage','{"stage":"Active Client"}', jsonb_build_array(
   '{"type":"create_project","name":"{deal} for {client}","due_days":30}'::jsonb,
   jsonb_build_object('type','create_tasks','tasks', jsonb_build_array(
     jsonb_build_object('title','Kick off {project}','due_days',2,'priority','high','assignee_id',:'eve'),
     jsonb_build_object('title','No date','assignee_id',:'outsider'))),
   '{"type":"create_invoice","percent":50,"due_days":14}'::jsonb,
   '{"type":"update_client","status":"active"}'::jsonb)) returning id as won \gset
insert into public.automations (business_id, name, enabled, trigger_type, trigger_config, actions) values
 (:'bid','Active client',true,'client_status','{"status":"active"}','[{"type":"notify","message":"{client} is active"}]'),
 (:'bid','Off',false,'deal_stage','{"stage":"Active Client"}','[{"type":"notify","message":"never"}]'),
 (:'bid','Paid',true,'invoice_paid','{}','[{"type":"create_tasks","tasks":[{"title":"Thank {client} for {invoice}"}]}]'),
 (:'bid','Broken',true,'project_completed','{}','[{"type":"create_tasks","tasks":[{"title":"Half done"}]},{"type":"update_client","status":"nonsense"}]'),
 (:'bid','Hire',true,'employee_added','{}','[{"type":"create_tasks","tasks":[{"title":"Set up {employee}"}]}]');

-- A manager wins the deal: the owner's automation still drafts the invoice the manager can't see.
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
insert into public.deals (business_id, client_id, title, value) values (:'bid', :'bloom', 'Storefront', 24000) returning id as deal \gset
select pg_temp.expect('nothing before the stage is reached', (select count(*) from public.projects), 0::bigint);
update public.deals set stage = 'Active Client' where id = :'deal';
select pg_temp.expect('project named from the template', (select name || due_date - start_date from public.projects), 'Storefront for Bloom30');
select pg_temp.expect('manager cannot see invoices', (select count(*) from public.invoices), 0::bigint);
select pg_temp.expect('manager cannot see run history', (select count(*) from public.automation_runs), 0::bigint);
select pg_temp.expect('manager can see automations', (select count(*) from public.automations), 6::bigint);
update public.automations set enabled = false;
do $$ begin
  insert into public.automations (business_id, name, trigger_type, actions) select id, 'x', 'invoice_paid', '[{"type":"notify","message":"x"}]' from public.businesses;
  raise exception 'FAIL manager created an automation';
exception when insufficient_privilege then raise notice 'ok  manager cannot create automations'; end $$;
do $$ begin
  perform public.run_automation(gen_random_uuid(), gen_random_uuid());
  raise exception 'FAIL engine callable from the browser';
exception when insufficient_privilege then raise notice 'ok  engine is not callable from the browser'; end $$;

set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('manager could not switch automations off', (select count(*) from public.automations where enabled), 5::bigint);
select pg_temp.expect('draft deposit invoice', (select status || ' ' || number || ' ' || total || ' ' || (due_date - issue_date) || ' ' || (items->0->>'description') from public.invoices where total > 10), 'draft INV-1042 12000.00 14 Storefront (50%)');
select pg_temp.expect('invoice linked to the new project', (select count(*) from public.invoices i join public.projects p on p.id = i.project_id and p.client_id = i.client_id), 1::bigint);
select pg_temp.expect('task assigned, dated and prioritised', (select t.title || '/' || t.priority || '/' || t.status || '/' || (t.due_date - current_date) from public.tasks t join public.task_assignments a on a.task_id = t.id and a.employee_id = :'eve'), 'Kick off Storefront for Bloom/high/assigned/2');
select pg_temp.expect('employee of another business is never assigned', (select status || coalesce(due_date::text, '-') from public.tasks where title = 'No date'), 'not_started-');
select pg_temp.expect('client updated', (select status from public.clients where id = :'bloom'), 'active');
select pg_temp.expect('automations do not start each other', (select count(*) from public.notifications where title = 'Bloom is active'), 0::bigint);
select pg_temp.expect('disabled automation stays quiet', (select count(*) from public.notifications where title = 'never'), 0::bigint);
select body from public.notifications where kind = 'automation';

-- Once per record
update public.deals set stage = 'Negotiation' where id = :'deal';
update public.deals set stage = 'Active Client' where id = :'deal';
select pg_temp.expect('no duplicates when the deal moves back and forth', (select count(*) from public.projects), 1::bigint);

-- Added straight into the stage; no value and no client, so the invoice and client steps are skipped
insert into public.deals (business_id, title, stage) values (:'bid', 'Quick win', 'Active Client');
select pg_temp.expect('new deal in the stage counts', (select count(*) from public.projects where name = 'Quick win for the client'), 1::bigint);
select pg_temp.expect('no $0 invoice', (select count(*) from public.invoices), 2::bigint);

-- Bulk import is ignored
insert into public.clients (business_id, name, status) values (:'bid','A','active'), (:'bid','B','active');
select pg_temp.expect('imports do not start automations', (select count(*) from public.automation_runs r join public.automations a on a.id = r.automation_id where a.name = 'Active client'), 0::bigint);
insert into public.clients (business_id, name, status) values (:'bid','Solo','active');
select pg_temp.expect('one new client does', (select count(*) from public.notifications where title = 'Solo is active'), 1::bigint);

-- Paid invoice, new hire
update public.invoices set status = 'paid', amount_paid = total where number = 'INV-1042';
select pg_temp.expect('paid invoice', (select count(*) from public.tasks where title = 'Thank Bloom for INV-1042' and project_id is not null), 1::bigint);
insert into public.employees (business_id, full_name) values (:'bid','Nia');
select pg_temp.expect('new hire', (select count(*) from public.tasks where title = 'Set up Nia'), 1::bigint);

-- A failing automation rolls back its own work, keeps the user's change, and can be retried
update public.projects set status = 'completed' where name = 'Storefront for Bloom';
select pg_temp.expect('user change kept', (select status from public.projects where name = 'Storefront for Bloom'), 'completed');
select pg_temp.expect('partial work rolled back', (select count(*) from public.tasks where title = 'Half done'), 0::bigint);
select id as failed from public.automation_runs where status = 'failed' \gset
update public.automations set actions = '[{"type":"create_tasks","tasks":[{"title":"Half done"}]}]' where name = 'Broken';
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
do $$ begin
  perform public.retry_automation_run(id) from public.automation_runs;
end $$;
select pg_temp.expect('other business sees no automations or runs', (select count(*) from public.automations) + (select count(*) from public.automation_runs), 0::bigint);
\set ON_ERROR_STOP 0
select public.retry_automation_run(:'failed') as "expect an error above";
\set ON_ERROR_STOP 1
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.expect('run not retried by an outsider', (select count(*) from public.automation_runs where id = :'failed'), 1::bigint);
select public.retry_automation_run(:'failed');
select pg_temp.expect('retry works', (select count(*) from public.tasks where title = 'Half done'), 1::bigint);

-- A deal pointing at another business's client must not reveal or change that client
insert into public.deals (business_id, client_id, title, stage) values (:'bid', :'foreign_client', 'Sneaky', 'Active Client');
select pg_temp.expect('foreign client name not revealed', (select count(*) from public.projects where name = 'Sneaky for the client' and client_id is null), 1::bigint);
reset role;
select pg_temp.expect('foreign client untouched', (select status from public.clients where id = :'foreign_client'), 'lead');
select pg_temp.expect('nothing written to the other business', (select count(*) from public.projects where business_id = :'bid2'), 0::bigint);

-- Service role (e.g. a payment webhook) also starts automations
update public.invoices set status = 'paid' where number = 'INV-1041';
select pg_temp.expect('background changes count too', (select count(*) from public.tasks where title = 'Thank the client for INV-1041'), 1::bigint);
select pg_temp.expect('server role can use both tables', (select bool_and(has_table_privilege('service_role', t, 'select, insert, update, delete')) from unnest(array['public.automations','public.automation_runs']) t), true);
select pg_temp.expect('browser role cannot write run history', has_table_privilege('authenticated', 'public.automation_runs', 'insert'), false);
select 'AUTOMATIONS_OK';
