-- Table access for the tables created in 0001 and 0003.
-- Since 30 October 2026, Supabase no longer gives new public tables to its API roles automatically, so without this every
-- signed-in read fails with "permission denied for table". https://supabase.com/changelog/45329
-- Additive and safe to repeat. On projects that still had the old defaults it changes nothing for signed-in users.
--
-- A grant only opens the door to a table; the row-level security policies in 0002 and 0003 still decide which rows.
-- Later migrations grant access to their own tables.

do $$
declare
  t text;
  -- Read and written by people in the app.
  editable text[] := array[
    'employees','locations','products','revenue_streams','vendors','clients','client_interactions','deals','contacts','projects',
    'invoices','payments','expenses','financial_records','tasks','task_assignments','task_comments','events','shifts','time_entries',
    'break_records','timesheets','goals','milestones','documents','integrations','emails','ai_conversations','ai_messages',
    'ai_recommendations','competitors','role_permissions'];
  -- Changed but never deleted from the app.
  no_delete text[] := array['profiles','invitations','notifications','ai_preferences'];
  -- Updated in place; created by a server function or the sync job.
  update_only text[] := array['businesses','integration_items'];
  -- History that people add to and never change.
  append_only text[] := array['timesheet_approvals'];
  -- Written only by the server or by database triggers.
  read_only text[] := array['business_members','audit_logs','integration_sync_runs','ai_provider_connections','ai_usage'];
  -- Encrypted credentials. Never reachable from a browser.
  secret text[] := array['integration_tokens','ai_provider_secrets'];
begin
  -- Never open a table that isn't protected by row-level security.
  foreach t in array editable || no_delete || update_only || append_only || read_only || secret loop
    if not (select relrowsecurity and relforcerowsecurity from pg_class where oid = ('public.' || quote_ident(t))::regclass) then
      raise exception 'Row-level security is off on %, so access was not granted', t;
    end if;
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;

  foreach t in array editable loop execute format('grant select, insert, update, delete on public.%I to authenticated', t); end loop;
  foreach t in array no_delete loop execute format('grant select, insert, update on public.%I to authenticated', t); end loop;
  foreach t in array update_only loop execute format('grant select, update on public.%I to authenticated', t); end loop;
  foreach t in array append_only loop execute format('grant select, insert on public.%I to authenticated', t); end loop;
  foreach t in array read_only loop execute format('grant select on public.%I to authenticated', t); end loop;
  foreach t in array secret loop execute format('revoke all on public.%I from anon, authenticated', t); end loop;
end $$;

-- Functions the policies call, and the ones the app calls. Each checks who is asking.
grant execute on function
  public.member_role_of(uuid), public.is_member(uuid), public.is_owner(uuid), public.is_manager(uuid), public.my_employee_id(uuid),
  public.has_permission(uuid, text), public.can_read_integration(uuid),
  public.create_business(jsonb), public.clock_in(uuid), public.clock_out(uuid), public.start_break(uuid), public.end_break(uuid),
  public.flag_time_entry(uuid, text)
to authenticated, service_role;
