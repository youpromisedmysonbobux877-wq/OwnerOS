-- Workflow automations: "when this happens, do that", set up by the owner.
-- Additive: no existing table, column or policy changes. Needs 0001 and 0002; independent of 0003-0008.
--
-- Everything runs inside the database, so an automation fires no matter what made the change (the app, a payment
-- webhook, a sync) and needs no extra keys or background jobs. Actions only create records inside OwnerOS.
-- They never send email and never move money; invoices are always created as drafts.
--
-- The demo workspace mirrors this engine in src/lib/automations.ts. Keep the two in step.

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  enabled boolean not null default false,
  trigger_type text not null check (trigger_type in ('deal_stage','client_status','project_completed','invoice_paid','employee_added')),
  trigger_config jsonb not null default '{}'::jsonb check (jsonb_typeof(trigger_config) = 'object'),
  actions jsonb not null default '[]'::jsonb
    check (case when jsonb_typeof(actions) = 'array' then jsonb_array_length(actions) between 1 and 10 else false end),
  created_at timestamptz not null default now()
);
create index on public.automations (business_id, trigger_type) where enabled;

create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  automation_id uuid not null references public.automations(id) on delete cascade,
  record_id uuid not null,                     -- the deal, client, project, invoice or employee that started it
  record_label text not null default '',
  status text not null check (status in ('done','skipped','failed')),
  results jsonb not null default '[]'::jsonb,  -- [{type, id, label}]
  error text,
  created_at timestamptz not null default now()
);
create index on public.automation_runs (business_id, created_at desc);
-- An automation completes at most once per record, so moving a deal back and forth never duplicates work.
create unique index automation_runs_once on public.automation_runs (automation_id, record_id) where status = 'done';

alter table public.automations enable row level security;
alter table public.automations force row level security;
alter table public.automation_runs enable row level security;
alter table public.automation_runs force row level security;

-- New Supabase projects no longer expose new tables automatically, so access is granted explicitly.
grant select, insert, update, delete on public.automations to authenticated;
grant select on public.automation_runs to authenticated;
grant select, insert, update, delete on public.automations, public.automation_runs to service_role;

-- Only the owner sets automations up, because they can create invoices. Managers may see which ones exist.
create policy "owner manages automations" on public.automations for all using (public.is_owner(business_id)) with check (public.is_owner(business_id));
create policy "managers read automations" on public.automations for select using (public.is_manager(business_id));
-- History can mention invoices, so it is owner-only. No write policy: only the engine below writes it.
create policy "owner reads automation runs" on public.automation_runs for select using (public.is_owner(business_id));

create trigger audit_automations after insert or update or delete on public.automations for each row execute function public.write_audit();

-- ---------------------------------------------------------------------------
-- Engine
-- ---------------------------------------------------------------------------
create or replace function public.automation_fill(p_text text, p_vars jsonb) returns text
language plpgsql immutable set search_path = public as $$
declare k text; v text; out_text text := coalesce(p_text, '');
begin
  for k, v in select key, value from jsonb_each_text(p_vars) loop
    out_text := replace(out_text, '{' || k || '}', coalesce(v, ''));
  end loop;
  return trim(out_text);
end $$;

-- Runs one automation for one record. All of its actions succeed together or none are kept.
create or replace function public.run_automation(p_automation uuid, p_record uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  a public.automations;
  act jsonb; item jsonb;
  vars jsonb;
  results jsonb := '[]'::jsonb;
  label text; body text; v_name text;
  v_client uuid; v_project uuid; v_value numeric := 0; v_assignee uuid;
  v_title text; v_id uuid; v_num numeric; v_total numeric; v_pct numeric; v_due date;
  made int := 0; notified boolean := false;
  link text;
begin
  select * into a from public.automations where id = p_automation;
  if not found then return; end if;
  -- Two quick changes to the same record wait for each other here, then the second sees the first one's run.
  perform pg_advisory_xact_lock(hashtextextended(p_automation::text || p_record::text, 0));
  if exists (select 1 from public.automation_runs r where r.automation_id = a.id and r.record_id = p_record and r.status = 'done') then return; end if;

  vars := '{"client":"the client","deal":"the deal","project":"the project","invoice":"the invoice","employee":"the new hire"}'::jsonb;
  if a.trigger_type = 'deal_stage' then
    select d.title, d.client_id, d.value into label, v_client, v_value from public.deals d where d.id = p_record and d.business_id = a.business_id;
    vars := vars || jsonb_build_object('deal', label);
  elsif a.trigger_type = 'client_status' then
    select coalesce(c.company, c.name), c.id into label, v_client from public.clients c where c.id = p_record and c.business_id = a.business_id;
  elsif a.trigger_type = 'project_completed' then
    select p.name, p.client_id, p.id into label, v_client, v_project from public.projects p where p.id = p_record and p.business_id = a.business_id;
  elsif a.trigger_type = 'invoice_paid' then
    select i.number, i.client_id, i.project_id into label, v_client, v_project from public.invoices i where i.id = p_record and i.business_id = a.business_id;
    vars := vars || jsonb_build_object('invoice', label);
  else
    select e.full_name into label from public.employees e where e.id = p_record and e.business_id = a.business_id;
    vars := vars || jsonb_build_object('employee', label);
  end if;
  if label is null then return; end if; -- the record is gone
  -- This function bypasses row-level security, so linked records are only used if they belong to the same business.
  select c.id, coalesce(c.company, c.name) into v_client, v_name from public.clients c where c.id = v_client and c.business_id = a.business_id;
  if v_client is not null then vars := vars || jsonb_build_object('client', v_name); end if;
  select p.id, p.name into v_project, v_name from public.projects p where p.id = v_project and p.business_id = a.business_id;
  if v_project is not null then vars := vars || jsonb_build_object('project', v_name); end if;

  begin
    -- Changes made by an automation do not start other automations, so they can never loop.
    perform set_config('owneros.automation_running', 'on', true);

    for act in select value from jsonb_array_elements(a.actions) loop
      case act->>'type'
      when 'create_project' then
        v_title := left(public.automation_fill(act->>'name', vars), 300);
        if v_title = '' then raise exception 'The project needs a name'; end if;
        insert into public.projects (business_id, client_id, name, status, start_date, due_date)
        values (a.business_id, v_client, v_title, 'active', current_date, current_date + (act->>'due_days')::int)
        returning id into v_project;
        vars := vars || jsonb_build_object('project', v_title);
        results := results || jsonb_build_object('type', 'project', 'id', v_project, 'label', v_title);
        made := made + 1;

      when 'create_tasks' then
        for item in select value from jsonb_array_elements(act->'tasks') limit 20 loop
          v_title := left(public.automation_fill(item->>'title', vars), 300);
          continue when v_title = '';
          v_due := current_date + (item->>'due_days')::int;
          select e.id into v_assignee from public.employees e
            where e.id = nullif(item->>'assignee_id', '')::uuid and e.business_id = a.business_id and e.status <> 'inactive';
          insert into public.tasks (business_id, project_id, client_id, title, priority, status, start_date, due_date, created_by)
          values (a.business_id, v_project, v_client, v_title, coalesce(item->>'priority', 'medium'),
                  case when v_assignee is null then 'not_started' else 'assigned' end, current_date, v_due, 'Automation')
          returning id into v_id;
          if v_assignee is not null then
            insert into public.task_assignments (business_id, task_id, employee_id) values (a.business_id, v_id, v_assignee);
            insert into public.notifications (business_id, employee_id, kind, title, body, link)
            values (a.business_id, v_assignee, 'task_assigned', 'New task: ' || v_title,
                    'Assigned automatically' || coalesce(' · due ' || v_due::text, ''), '/portal/tasks');
          end if;
          results := results || jsonb_build_object('type', 'task', 'id', v_id, 'label', v_title);
          made := made + 1;
        end loop;

      when 'create_invoice' then
        v_pct := least(100, greatest(1, coalesce((act->>'percent')::numeric, 100)));
        v_total := round(coalesce(v_value, 0) * v_pct / 100, 2);
        if a.trigger_type <> 'deal_stage' or v_total <= 0 then
          results := results || jsonb_build_object('type', 'skipped', 'label', 'No invoice: the deal has no value');
        else
          perform pg_advisory_xact_lock(hashtextextended('invoice-number' || a.business_id::text, 0));
          select coalesce(max(left(regexp_replace(i.number, '\D', '', 'g'), 15)::numeric), 1000) + 1 into v_num
            from public.invoices i where i.business_id = a.business_id and i.number ~ '\d';
          while exists (select 1 from public.invoices i where i.business_id = a.business_id and i.number = 'INV-' || v_num) loop v_num := v_num + 1; end loop;
          v_title := (vars->>'deal') || case when v_pct < 100 then ' (' || trim_scale(v_pct) || '%)' else '' end;
          insert into public.invoices (business_id, client_id, project_id, number, issue_date, due_date, status, items, total)
          values (a.business_id, v_client, v_project, 'INV-' || v_num, current_date,
                  current_date + greatest(0, coalesce((act->>'due_days')::int, 30)), 'draft',
                  jsonb_build_array(jsonb_build_object('description', v_title, 'quantity', 1, 'unit_price', v_total, 'product_id', null)), v_total)
          returning id into v_id;
          vars := vars || jsonb_build_object('invoice', 'INV-' || v_num);
          results := results || jsonb_build_object('type', 'invoice', 'id', v_id, 'label', 'INV-' || v_num);
          made := made + 1;
        end if;

      when 'update_client' then
        if v_client is null then
          results := results || jsonb_build_object('type', 'skipped', 'label', 'Client not updated: none is linked');
        else
          update public.clients set status = act->>'status' where id = v_client and business_id = a.business_id;
          results := results || jsonb_build_object('type', 'client', 'id', v_client, 'label', (vars->>'client') || ' set to ' || (act->>'status'));
          made := made + 1;
        end if;

      when 'notify' then
        v_title := left(public.automation_fill(act->>'message', vars), 300);
        if v_title = '' then raise exception 'The notification needs a message'; end if;
        insert into public.notifications (business_id, kind, title, body, link)
        values (a.business_id, 'automation', v_title, 'From your automation "' || a.name || '"', '/dashboard')
        returning id into v_id;
        results := results || jsonb_build_object('type', 'notification', 'id', v_id, 'label', v_title);
        made := made + 1;
        notified := true;

      else raise exception 'Unknown action: %', coalesce(act->>'type', 'none');
      end case;
    end loop;

    if made > 0 and not notified then
      link := case when results @> '[{"type":"project"}]' or results @> '[{"type":"task"}]' then '/tasks'
                   when results @> '[{"type":"client"}]' then '/clients' else '/financials?tab=invoices' end;
      select string_agg(case t when 'project' then 'a project' when 'invoice' then 'a draft invoice' when 'client' then 'a client update'
                               else n || case when n = 1 then ' task' else ' tasks' end end, ', ' order by o)
        into body
        from (select r->>'type' t, count(*) n, min(i) o from jsonb_array_elements(results) with ordinality x(r, i) where r->>'type' <> 'skipped' group by 1) s;
      insert into public.notifications (business_id, kind, title, body, link)
      values (a.business_id, 'automation', a.name || ': ' || label, 'Automatically added ' || body, link);
    end if;

    insert into public.automation_runs (business_id, automation_id, record_id, record_label, status, results)
    values (a.business_id, a.id, p_record, label, case when made > 0 then 'done' else 'skipped' end, results);
    perform set_config('owneros.automation_running', '', true);
  exception when others then
    -- Everything in this block was rolled back. Record why, and never block the change that started it.
    insert into public.automation_runs (business_id, automation_id, record_id, record_label, status, error)
    values (a.business_id, a.id, p_record, label, 'failed', left(sqlerrm, 500));
    insert into public.notifications (business_id, kind, title, body, link)
    values (a.business_id, 'automation', 'Automation didn''t finish: ' || a.name, 'Nothing was created for ' || label || '. The owner can try again from Automations.', '/automations');
  end;
end $$;

-- One statement-level trigger per watched table. Adding several rows in one go is an import, not an event, so it is ignored.
create or replace function public.automation_on_insert() returns trigger
language plpgsql security definer set search_path = public as $$
declare r jsonb; a record; kind text := tg_argv[0]; field text := tg_argv[1]; cfg text := tg_argv[2];
begin
  if coalesce(current_setting('owneros.automation_running', true), '') = 'on' then return null; end if;
  if (select count(*) from new_rows) <> 1 then return null; end if;
  select to_jsonb(n) into r from new_rows n;
  for a in select id from public.automations
           where business_id = (r->>'business_id')::uuid and enabled and trigger_type = kind
             and (field = '' or trigger_config->>cfg = r->>field)
           order by created_at loop
    perform public.run_automation(a.id, (r->>'id')::uuid);
  end loop;
  return null;
exception when others then
  raise warning 'automations skipped: %', sqlerrm;
  return null;
end $$;

create or replace function public.automation_on_update() returns trigger
language plpgsql security definer set search_path = public as $$
declare hit record; kind text := tg_argv[0]; field text := tg_argv[1]; cfg text := tg_argv[2]; fixed text := tg_argv[3];
begin
  if coalesce(current_setting('owneros.automation_running', true), '') = 'on' then return null; end if;
  for hit in
    select a.id as automation_id, (n.j->>'id')::uuid as record_id
    from (select to_jsonb(x) j from new_rows x) n
    join (select to_jsonb(x) j from old_rows x) o on o.j->>'id' = n.j->>'id'
    join public.automations a on a.business_id = (n.j->>'business_id')::uuid and a.enabled and a.trigger_type = kind
    where n.j->>field is distinct from o.j->>field
      and n.j->>field = case when fixed <> '' then fixed else a.trigger_config->>cfg end
    order by a.created_at
  loop
    perform public.run_automation(hit.automation_id, hit.record_id);
  end loop;
  return null;
exception when others then
  raise warning 'automations skipped: %', sqlerrm;
  return null;
end $$;

create trigger automations_deal_added after insert on public.deals referencing new table as new_rows
  for each statement execute function public.automation_on_insert('deal_stage', 'stage', 'stage');
create trigger automations_deal_moved after update on public.deals referencing old table as old_rows new table as new_rows
  for each statement execute function public.automation_on_update('deal_stage', 'stage', 'stage', '');
create trigger automations_client_added after insert on public.clients referencing new table as new_rows
  for each statement execute function public.automation_on_insert('client_status', 'status', 'status');
create trigger automations_client_changed after update on public.clients referencing old table as old_rows new table as new_rows
  for each statement execute function public.automation_on_update('client_status', 'status', 'status', '');
create trigger automations_project_changed after update on public.projects referencing old table as old_rows new table as new_rows
  for each statement execute function public.automation_on_update('project_completed', 'status', '', 'completed');
create trigger automations_invoice_changed after update on public.invoices referencing old table as old_rows new table as new_rows
  for each statement execute function public.automation_on_update('invoice_paid', 'status', '', 'paid');
create trigger automations_employee_added after insert on public.employees referencing new table as new_rows
  for each statement execute function public.automation_on_insert('employee_added', '', '');

-- The owner can try a failed or skipped run again after fixing the cause.
create or replace function public.retry_automation_run(p_run uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.automation_runs;
begin
  select * into r from public.automation_runs where id = p_run and status <> 'done' for update;
  if not found or not public.is_owner(r.business_id) then raise exception 'That run can''t be retried'; end if;
  delete from public.automation_runs where id = r.id;
  perform public.run_automation(r.automation_id, r.record_id);
end $$;

-- The engine is internal: it must not be callable from the browser.
revoke execute on function public.run_automation(uuid, uuid), public.automation_fill(text, jsonb) from public, anon, authenticated;
revoke execute on function public.retry_automation_run(uuid) from public, anon;
grant execute on function public.retry_automation_run(uuid) to authenticated;
