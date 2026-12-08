\set ON_ERROR_STOP 0
grant all on all tables in schema public to authenticated;
grant all on all sequences in schema public to authenticated;
grant select on auth.users to authenticated;
insert into auth.users values ('11111111-1111-1111-1111-111111111111','owner@x.test','{"full_name":"Olive Owner"}');
-- act as owner
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select name from public.create_business('{"name":"Acme","currency":"USD"}'::jsonb);
select id as bid from public.businesses \gset
insert into public.employees (business_id, full_name, email, role) values (:'bid','Eve Employee','eve@x.test','employee') returning id as eid \gset
insert into public.invitations (business_id, employee_id, email, role) values (:'bid', :'eid', 'eve@x.test', 'employee');
insert into public.invoices (business_id, number, issue_date, due_date, total) values (:'bid','INV-1','2026-12-01','2026-12-31',1000);
insert into public.tasks (business_id, title) values (:'bid','Do the thing') returning id as tid \gset
insert into public.task_assignments (business_id, task_id, employee_id) values (:'bid', :'tid', :'eid');
insert into public.tasks (business_id, title) values (:'bid','Secret task');
reset role;
insert into auth.users values ('22222222-2222-2222-2222-222222222222','eve@x.test','{"full_name":"Eve"}');
-- act as employee
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select 'employee sees invoices:' as t, count(*) from public.invoices;
select 'employee sees tasks:' as t, count(*) from public.tasks;
select 'employee sees employees:' as t, count(*) from public.employees;
select 'clock in 1' as t, (public.clock_in(:'bid')).id is not null;
select 'clock in 2 (should fail)' as t, (public.clock_in(:'bid')).id;
select 'start break' as t, (public.start_break(:'bid')).id is not null;
select 'clock out' as t, (public.clock_out(:'bid')).clock_out is not null;
update public.tasks set status='in_progress' where id = :'tid';
select 'task status' as t, status from public.tasks where id = :'tid';
update public.tasks set title='hacked' where id = :'tid';
insert into public.invoices (business_id, number, issue_date, due_date, total) values (:'bid','INV-X','2026-12-01','2026-12-31',1);
select 'employee notifications visible:' as t, count(*) from public.notifications;
-- owner again
reset role; set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select 'owner sees time entries' as t, count(*) from public.time_entries;
select 'owner notifications' as t, count(*) from public.notifications;
update public.time_entries set clock_in = clock_in - interval '1 hour';
update public.time_entries set clock_in = clock_in - interval '1 hour', edit_reason='Forgot to clock in';
select 'audit rows' as t, count(*), max(reason) from public.audit_logs where entity='time_entries';
