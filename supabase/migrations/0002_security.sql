-- Row-level security, server-side functions, audit triggers, and storage policies.

-- Enable RLS everywhere ------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','businesses','business_members','role_permissions','invitations','employees','locations','products',
    'revenue_streams','vendors','clients','client_interactions','deals','contacts','projects','invoices','payments',
    'expenses','financial_records','tasks','task_assignments','task_comments','events','shifts','time_entries',
    'break_records','timesheets','timesheet_approvals','goals','milestones','documents','notifications','integrations',
    'integration_tokens','emails','ai_conversations','ai_messages','ai_recommendations','competitors','audit_logs'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- integration_tokens: no policies at all => only the service role (server) can read/write.

-- Profiles -------------------------------------------------------------------
create policy "own profile" on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());

-- Businesses -----------------------------------------------------------------
create policy "members read business" on public.businesses for select using (public.is_member(id));
create policy "owner updates business" on public.businesses for update using (public.is_owner(id)) with check (public.is_owner(id));
create policy "owner deletes business" on public.businesses for delete using (public.is_owner(id));

create policy "read memberships" on public.business_members for select using (user_id = auth.uid() or public.is_manager(business_id));
create policy "owner manages memberships" on public.business_members for all using (public.is_owner(business_id)) with check (public.is_owner(business_id));
create policy "owner manages permissions" on public.role_permissions for all using (public.is_owner(business_id)) with check (public.is_owner(business_id));
create policy "members read permissions" on public.role_permissions for select using (public.is_member(business_id));
create policy "managers manage invitations" on public.invitations for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));

-- Employees: managers see the team; employees see only their own record ---------
create policy "managers read employees" on public.employees for select using (public.is_manager(business_id));
create policy "employee reads self" on public.employees for select using (user_id = auth.uid());
create policy "managers write employees" on public.employees for insert with check (public.is_manager(business_id) and (role <> 'owner' or public.is_owner(business_id)));
create policy "managers update employees" on public.employees for update using (public.is_manager(business_id)) with check (public.is_manager(business_id) and (role <> 'owner' or public.is_owner(business_id)));
create policy "owner deletes employees" on public.employees for delete using (public.is_owner(business_id));

-- Owner-only financial tables --------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['invoices','payments','expenses','financial_records','audit_logs'] loop
    execute format('create policy "owner only" on public.%I for all using (public.is_owner(business_id)) with check (public.is_owner(business_id))', t);
  end loop;
end $$;

-- Business profile: owner writes, managers read ----------------------------------
do $$
declare t text;
begin
  foreach t in array array['locations','products','revenue_streams','vendors','competitors'] loop
    execute format('create policy "managers read" on public.%I for select using (public.is_manager(business_id))', t);
    execute format('create policy "owner writes" on public.%I for all using (public.is_owner(business_id)) with check (public.is_owner(business_id))', t);
  end loop;
end $$;

-- Owner + manager operational tables -------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['clients','client_interactions','deals','contacts','goals','milestones','emails','ai_recommendations'] loop
    execute format('create policy "managers full access" on public.%I for all using (public.is_manager(business_id)) with check (public.is_manager(business_id))', t);
  end loop;
end $$;

-- Projects: managers full; employees read projects they belong to or have tasks in
create policy "managers full access" on public.projects for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "employees read own projects" on public.projects for select using (
  public.is_member(business_id) and (
    public.my_employee_id(business_id) = any(member_ids)
    or exists (select 1 from public.tasks t join public.task_assignments a on a.task_id = t.id
               where t.project_id = projects.id and a.employee_id = public.my_employee_id(projects.business_id))
  )
);

-- Tasks: managers full; employees read + update their assigned tasks (status only, enforced by trigger)
create policy "managers full access" on public.tasks for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "employees read assigned" on public.tasks for select using (
  exists (select 1 from public.task_assignments a where a.task_id = tasks.id and a.employee_id = public.my_employee_id(tasks.business_id))
);
create policy "employees update assigned" on public.tasks for update using (
  exists (select 1 from public.task_assignments a where a.task_id = tasks.id and a.employee_id = public.my_employee_id(tasks.business_id))
);

create or replace function public.guard_employee_task_update() returns trigger language plpgsql as $$
begin
  if public.is_manager(new.business_id) then return new; end if;
  if (new.title, new.description, new.project_id, new.client_id, new.priority, new.due_date, new.start_date,
      new.estimated_hours, new.notes, new.business_id)
     is distinct from
     (old.title, old.description, old.project_id, old.client_id, old.priority, old.due_date, old.start_date,
      old.estimated_hours, old.notes, old.business_id) then
    raise exception 'Employees can only update task progress';
  end if;
  return new;
end $$;
create trigger tasks_employee_guard before update on public.tasks for each row execute function public.guard_employee_task_update();

create policy "managers full access" on public.task_assignments for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "employees read own assignments" on public.task_assignments for select using (employee_id = public.my_employee_id(business_id));

create policy "managers full access" on public.task_comments for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "employees read comments on assigned" on public.task_comments for select using (
  exists (select 1 from public.task_assignments a where a.task_id = task_comments.task_id and a.employee_id = public.my_employee_id(task_comments.business_id))
);
create policy "employees comment on assigned" on public.task_comments for insert with check (
  kind in ('comment','submission') and
  exists (select 1 from public.task_assignments a where a.task_id = task_comments.task_id and a.employee_id = public.my_employee_id(task_comments.business_id))
);

-- Calendar & schedules
create policy "managers full access" on public.events for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "employees read own events" on public.events for select using (public.my_employee_id(business_id) = any(attendee_ids));
create policy "managers full access" on public.shifts for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "employees read own shifts" on public.shifts for select using (employee_id = public.my_employee_id(business_id));

-- Time: reads for self or managers; employee writes only through the functions below
create policy "read own or managed time" on public.time_entries for select using (employee_id = public.my_employee_id(business_id) or public.is_manager(business_id));
create policy "managers edit time" on public.time_entries for update using (public.is_manager(business_id)) with check (public.is_manager(business_id));
create policy "managers delete time" on public.time_entries for delete using (public.is_manager(business_id));
create policy "managers add time" on public.time_entries for insert with check (public.is_manager(business_id));
create policy "read own or managed breaks" on public.break_records for select using (employee_id = public.my_employee_id(business_id) or public.is_manager(business_id));
create policy "managers edit breaks" on public.break_records for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));

-- Timesheets: employees create/submit their own; approvals need manager + permission
create policy "read own or managed timesheets" on public.timesheets for select using (employee_id = public.my_employee_id(business_id) or public.is_manager(business_id));
create policy "employees create own timesheet" on public.timesheets for insert with check (employee_id = public.my_employee_id(business_id) or public.is_manager(business_id));
create policy "update own or managed timesheet" on public.timesheets for update using (employee_id = public.my_employee_id(business_id) or public.is_manager(business_id));

create or replace function public.guard_timesheet_update() returns trigger language plpgsql as $$
begin
  if new.status in ('approved','changes_requested') and new.status is distinct from old.status then
    if not public.has_permission(new.business_id, 'approve_timesheets') then
      raise exception 'You are not allowed to approve timesheets';
    end if;
  end if;
  if not public.is_manager(new.business_id) and old.status = 'approved' then
    raise exception 'Approved timesheets are locked';
  end if;
  return new;
end $$;
create trigger timesheets_guard before update on public.timesheets for each row execute function public.guard_timesheet_update();

create policy "read approvals" on public.timesheet_approvals for select using (
  public.is_manager(business_id) or exists (select 1 from public.timesheets s where s.id = timesheet_id and s.employee_id = public.my_employee_id(s.business_id))
);
create policy "write approvals" on public.timesheet_approvals for insert with check (
  (action in ('approved','changes_requested','reopened') and public.has_permission(business_id, 'approve_timesheets'))
  or (action = 'submitted' and exists (select 1 from public.timesheets s where s.id = timesheet_id and s.employee_id = public.my_employee_id(s.business_id)))
);

-- Documents: role-based access list per document
create policy "read permitted documents" on public.documents for select using (public.is_member(business_id) and public.member_role_of(business_id) = any(access));
create policy "managers write documents" on public.documents for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));

-- Notifications: managers see the shared feed; employees see their own
create policy "read notifications" on public.notifications for select using (
  (employee_id is null and public.is_manager(business_id)) or employee_id = public.my_employee_id(business_id) or user_id = auth.uid()
);
create policy "members create notifications" on public.notifications for insert with check (public.is_member(business_id));
create policy "mark notifications read" on public.notifications for update using (
  (employee_id is null and public.is_manager(business_id)) or employee_id = public.my_employee_id(business_id) or user_id = auth.uid()
);

-- Integrations: owner manages connection records (tokens live in integration_tokens)
create policy "managers read integrations" on public.integrations for select using (public.is_manager(business_id));
create policy "owner manages integrations" on public.integrations for all using (public.is_owner(business_id)) with check (public.is_owner(business_id));

-- AI conversations are private to the user who started them
create policy "own conversations" on public.ai_conversations for all using (user_id = auth.uid() and public.is_manager(business_id)) with check (user_id = auth.uid() and public.is_manager(business_id));
create policy "own messages" on public.ai_messages for all using (
  exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = auth.uid())
) with check (
  exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.user_id = auth.uid())
);

-- ---------------------------------------------------------------------------
-- Server-side functions
-- ---------------------------------------------------------------------------

-- Signup: create profile, and accept any pending invitation for this email.
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare inv record;
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''), coalesce(new.email, ''))
  on conflict (id) do nothing;
  for inv in select * from public.invitations where lower(email) = lower(new.email) and accepted_at is null loop
    insert into public.business_members (business_id, user_id, role, employee_id)
    values (inv.business_id, new.id, inv.role, inv.employee_id)
    on conflict (business_id, user_id) do nothing;
    update public.employees set user_id = new.id where id = inv.employee_id;
    update public.invitations set accepted_at = now() where id = inv.id;
  end loop;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Create a business and make the caller its owner (with an employee record).
create or replace function public.create_business(p_business jsonb) returns public.businesses
language plpgsql security definer set search_path = public as $$
declare b public.businesses; emp_id uuid; uname text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into public.businesses (owner_id, name, logo_url, industry, website, description, location, employee_count, size,
                                 revenue_model, currency, goals_summary, settings)
  values (auth.uid(), p_business->>'name', p_business->>'logo_url', p_business->>'industry', p_business->>'website',
          p_business->>'description', p_business->>'location', nullif(p_business->>'employee_count','')::int,
          p_business->>'size', p_business->>'revenue_model', coalesce(p_business->>'currency','USD'),
          p_business->>'goals_summary', coalesce(p_business->'settings','{}'::jsonb))
  returning * into b;
  select coalesce(nullif(full_name,''), email) into uname from public.profiles where id = auth.uid();
  insert into public.employees (business_id, user_id, full_name, email, role, title, status, start_date)
  values (b.id, auth.uid(), coalesce(uname, 'Owner'), (select email from auth.users where id = auth.uid()), 'owner', 'Owner', 'active', current_date)
  returning id into emp_id;
  insert into public.business_members (business_id, user_id, role, employee_id) values (b.id, auth.uid(), 'owner', emp_id);
  insert into public.role_permissions (business_id, role, permission, allowed) values (b.id, 'manager', 'approve_timesheets', true);
  return b;
end $$;

-- Time clock. Timestamps come from the database clock (now()), never the browser.
create or replace function public.clock_in(p_business_id uuid) returns public.time_entries
language plpgsql security definer set search_path = public as $$
declare emp uuid; e public.time_entries; nm text;
begin
  emp := public.my_employee_id(p_business_id);
  if emp is null then raise exception 'No employee record for this account'; end if;
  if exists (select 1 from public.time_entries where employee_id = emp and clock_out is null) then
    raise exception 'You are already clocked in. Clock out before starting a new session.';
  end if;
  insert into public.time_entries (business_id, employee_id, clock_in) values (p_business_id, emp, now()) returning * into e;
  select full_name into nm from public.employees where id = emp;
  insert into public.notifications (business_id, kind, title, link) values (p_business_id, 'clock_in', nm || ' clocked in', '/pulse');
  return e;
end $$;

create or replace function public.clock_out(p_business_id uuid) returns public.time_entries
language plpgsql security definer set search_path = public as $$
declare emp uuid; e public.time_entries; nm text;
begin
  emp := public.my_employee_id(p_business_id);
  select * into e from public.time_entries where employee_id = emp and clock_out is null for update;
  if not found then raise exception 'You are not clocked in.'; end if;
  update public.break_records set end_at = now() where time_entry_id = e.id and end_at is null;
  update public.time_entries set clock_out = now() where id = e.id returning * into e;
  select full_name into nm from public.employees where id = emp;
  insert into public.notifications (business_id, kind, title, link) values (p_business_id, 'clock_out', nm || ' clocked out', '/pulse');
  return e;
end $$;

create or replace function public.start_break(p_business_id uuid) returns public.time_entries
language plpgsql security definer set search_path = public as $$
declare emp uuid; e public.time_entries;
begin
  emp := public.my_employee_id(p_business_id);
  select * into e from public.time_entries where employee_id = emp and clock_out is null;
  if not found then raise exception 'You are not clocked in.'; end if;
  if exists (select 1 from public.break_records where time_entry_id = e.id and end_at is null) then raise exception 'A break is already in progress.'; end if;
  insert into public.break_records (business_id, time_entry_id, employee_id, start_at) values (p_business_id, e.id, emp, now());
  return e;
end $$;

create or replace function public.end_break(p_business_id uuid) returns public.time_entries
language plpgsql security definer set search_path = public as $$
declare emp uuid; e public.time_entries;
begin
  emp := public.my_employee_id(p_business_id);
  select * into e from public.time_entries where employee_id = emp and clock_out is null;
  if not found then raise exception 'You are not clocked in.'; end if;
  update public.break_records set end_at = now() where time_entry_id = e.id and end_at is null;
  if not found then raise exception 'No break in progress.'; end if;
  return e;
end $$;

-- Employees flag their own entries for correction (they cannot edit them).
create or replace function public.flag_time_entry(p_entry uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare e public.time_entries;
begin
  select * into e from public.time_entries where id = p_entry;
  if not found or e.employee_id is distinct from public.my_employee_id(e.business_id) then raise exception 'Not your time entry'; end if;
  update public.time_entries set flagged = true, flag_reason = left(p_reason, 1000) where id = p_entry;
  insert into public.notifications (business_id, kind, title, body, link)
  values (e.business_id, 'time_flag', 'Time entry flagged for correction', left(p_reason, 200), '/team?tab=timesheets');
end $$;

grant execute on function public.create_business(jsonb), public.clock_in(uuid), public.clock_out(uuid),
  public.start_break(uuid), public.end_break(uuid), public.flag_time_entry(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Audit trail for sensitive changes
-- ---------------------------------------------------------------------------
create or replace function public.write_audit() returns trigger language plpgsql security definer set search_path = public as $$
declare actor text; reason text;
begin
  select coalesce(nullif(full_name,''), email) into actor from public.profiles where id = auth.uid();
  if tg_table_name = 'time_entries' and tg_op = 'UPDATE' then
    reason := new.edit_reason;
    if (old.clock_in, old.clock_out) is not distinct from (new.clock_in, new.clock_out) then return new; end if;
    -- a normal clock-out (closing an open session) is not an edit
    if old.clock_out is null and new.clock_out is not null and old.clock_in = new.clock_in and coalesce(new.edit_reason,'') = '' then return new; end if;
    if coalesce(new.edit_reason, '') = '' and old.clock_out is not null then
      raise exception 'A reason is required when editing a recorded time entry';
    end if;
  end if;
  insert into public.audit_logs (business_id, actor_id, actor_name, action, entity, entity_id, reason, before, after)
  values (coalesce(new.business_id, old.business_id), auth.uid(), coalesce(actor, 'system'),
          tg_table_name || '.' || lower(tg_op), tg_table_name, coalesce(new.id, old.id), reason,
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create trigger audit_invoices after update or delete on public.invoices for each row execute function public.write_audit();
create trigger audit_expenses after update or delete on public.expenses for each row execute function public.write_audit();
create trigger audit_members after insert or update or delete on public.business_members for each row execute function public.write_audit();
create trigger audit_timesheets after update on public.timesheets for each row execute function public.write_audit();
create trigger audit_integrations after insert or update or delete on public.integrations for each row execute function public.write_audit();

-- time_entries edit audit runs BEFORE update so a missing reason blocks the change
create trigger audit_time_entries before update or delete on public.time_entries for each row execute function public.write_audit();

-- ---------------------------------------------------------------------------
-- Storage: private "vault" bucket, path = <business_id>/<folder>/<file>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('vault', 'vault', false, 26214400)
on conflict (id) do nothing;

create policy "vault read" on storage.objects for select using (
  bucket_id = 'vault' and (
    (public.is_owner(((storage.foldername(name))[1])::uuid))
    or (public.is_manager(((storage.foldername(name))[1])::uuid) and (storage.foldername(name))[2] <> 'receipts')
    or exists (select 1 from public.documents d where d.storage_path = name and public.member_role_of(d.business_id) = any(d.access))
    or exists (select 1 from public.tasks t join public.task_assignments a on a.task_id = t.id
               where name = any(t.attachments) and a.employee_id = public.my_employee_id(t.business_id))
  )
);
create policy "vault write" on storage.objects for insert with check (
  bucket_id = 'vault' and public.is_member(((storage.foldername(name))[1])::uuid)
  and ((storage.foldername(name))[2] <> 'receipts' or public.is_owner(((storage.foldername(name))[1])::uuid))
);
create policy "vault delete" on storage.objects for delete using (
  bucket_id = 'vault' and public.is_manager(((storage.foldername(name))[1])::uuid)
);
