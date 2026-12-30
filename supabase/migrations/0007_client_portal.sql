-- Client portal: a business's clients view invoices, answer quotes, share files and message the business.
-- Additive: no existing table, column or policy changes.
--
-- Security model: clients are outside users. They are NOT business members, so every existing policy already
-- denies them everything. They get no direct access to any table, including the new ones. All they can do is call
-- the client_portal_* functions below, each of which checks an active grant (client_portal_users) for the signed-in
-- user and returns only listed columns for that one client.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Who may open the portal for which client. Written only by the functions below.
create table public.client_portal_users (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  email text not null,
  user_id uuid references auth.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited','active','revoked')),
  token_hash text,                    -- sha-256 of the invite token; the token itself is shown once and never stored
  token_expires_at timestamptz,
  invited_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  check (status <> 'active' or user_id is not null)
);
create unique index client_portal_users_email on public.client_portal_users (client_id, lower(email));
create unique index client_portal_users_token on public.client_portal_users (token_hash) where token_hash is not null;
create index on public.client_portal_users (user_id) where status = 'active';

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  number text not null,
  title text not null check (length(title) between 1 and 200),
  issue_date date not null default current_date,
  valid_until date,
  status text not null default 'draft' check (status in ('draft','sent','approved','declined','withdrawn')),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  tax_rate numeric(5,2) not null default 0,
  total numeric(12,2) not null default 0 check (total >= 0),
  notes text,                         -- shown to the client
  revision int not null default 1,    -- goes up whenever the content changes, so nobody approves a version they didn't see
  sent_at timestamptz,
  responded_at timestamptz,
  responded_by_name text,
  responded_by_email text,
  response_note text,
  invoice_id uuid references public.invoices(id) on delete set null,
  source text not null default 'manual' check (source in ('manual','demo')),
  created_at timestamptz not null default now(),
  unique (business_id, number),
  check (valid_until is null or valid_until >= issue_date)
);
create index on public.quotes (business_id, client_id);

create table public.client_files (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  name text not null check (length(name) between 1 and 255),
  storage_path text not null unique,  -- vault bucket: <business_id>/client-files/<client_id>/<file>
  mime_type text,
  size_bytes bigint,
  from_client boolean not null default false,
  uploaded_by text,
  created_at timestamptz not null default now()
);
create index on public.client_files (client_id, created_at desc);

create table public.client_messages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  from_client boolean not null default false,
  author_id uuid references auth.users(id) on delete set null default auth.uid(),
  author_name text not null default '',
  body text not null check (length(btrim(body)) between 1 and 5000),
  read_at timestamptz,                -- when the other side first saw it
  created_at timestamptz not null default now()
);
create index on public.client_messages (client_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Row-level security: policies are for the business side only
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['client_portal_users','quotes','client_files','client_messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

create or replace function public.client_in_business(p_client uuid, p_business uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.clients where id = p_client and business_id = p_business)
$$;

create policy "managers read portal access" on public.client_portal_users for select using (public.is_manager(business_id));

-- Quotes carry prices, so they follow the invoices rule: owner only.
create policy "owner only" on public.quotes for all using (public.is_owner(business_id))
  with check (public.is_owner(business_id) and (client_id is null or public.client_in_business(client_id, business_id)));

create policy "managers read client files" on public.client_files for select using (public.is_manager(business_id));
create policy "managers share client files" on public.client_files for insert with check (
  public.is_manager(business_id) and not from_client and public.client_in_business(client_id, business_id)
  and storage_path like business_id::text || '/client-files/' || client_id::text || '/%'
);
create policy "managers remove client files" on public.client_files for delete using (public.is_manager(business_id));

create policy "managers read client messages" on public.client_messages for select using (public.is_manager(business_id));
create policy "managers write client messages" on public.client_messages for insert with check (
  public.is_manager(business_id) and not from_client and author_id = auth.uid() and read_at is null
  and public.client_in_business(client_id, business_id)
);

-- Only the client can approve or decline. An approved quote is locked; editing any other quote starts a new revision.
create or replace function public.guard_quote() returns trigger language plpgsql as $$
begin
  if current_user in ('postgres','service_role','supabase_admin') then return new; end if;
  if tg_op = 'INSERT' then
    if new.status not in ('draft','sent') then raise exception 'New quotes start as a draft or as sent'; end if;
    new.revision := 1;
    new.sent_at := case when new.status = 'sent' then now() end;
    new.responded_at := null; new.responded_by_name := null; new.responded_by_email := null; new.response_note := null;
    return new;
  end if;
  if new.status in ('approved','declined') and new.status is distinct from old.status then
    raise exception 'Only the client can approve or decline a quote';
  end if;
  if (new.business_id, new.client_id, new.number, new.title, new.issue_date, new.valid_until, new.items, new.tax_rate, new.total, new.notes)
     is distinct from
     (old.business_id, old.client_id, old.number, old.title, old.issue_date, old.valid_until, old.items, old.tax_rate, old.total, old.notes) then
    if old.status = 'approved' then raise exception 'An approved quote can''t be changed'; end if;
    new.revision := old.revision + 1;
  else
    new.revision := old.revision;
  end if;
  if old.status = 'approved' and new.status <> 'approved' then raise exception 'An approved quote can''t be changed'; end if;
  if new.status = 'declined' and new.revision <> old.revision then raise exception 'Send the quote again to change it'; end if;
  new.sent_at := case when new.status = 'sent' and (old.status <> 'sent' or new.revision <> old.revision) then now() else old.sent_at end;
  if new.status in ('approved','declined') then
    new.responded_at := old.responded_at; new.responded_by_name := old.responded_by_name;
    new.responded_by_email := old.responded_by_email; new.response_note := old.response_note;
  else
    new.responded_at := null; new.responded_by_name := null; new.responded_by_email := null; new.response_note := null;
  end if;
  return new;
end $$;
create trigger quotes_guard before insert or update on public.quotes for each row execute function public.guard_quote();

create trigger audit_quotes after update or delete on public.quotes for each row execute function public.write_audit();
create trigger audit_client_portal_users after insert or delete or update of status on public.client_portal_users
  for each row execute function public.write_audit();

-- ---------------------------------------------------------------------------
-- Business side: invite, revoke, mark read
-- ---------------------------------------------------------------------------

-- Owner only: portal access reveals invoices, which managers can't see. Returns the invite token once.
create or replace function public.client_portal_invite(p_client uuid, p_email text) returns text
language plpgsql security definer set search_path = public as $$
declare c public.clients; g public.client_portal_users; tok text; addr text := lower(btrim(coalesce(p_email, '')));
begin
  select * into c from public.clients where id = p_client;
  if not found or not public.is_owner(c.business_id) then raise exception 'Only the owner can invite clients'; end if;
  if addr !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or length(addr) > 254 then raise exception 'Enter a valid email address'; end if;
  select * into g from public.client_portal_users where client_id = c.id and lower(email) = addr for update;
  if found and g.status = 'active' then raise exception 'This person already has portal access'; end if;
  tok := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.client_portal_users (business_id, client_id, email, status, token_hash, token_expires_at, invited_by)
  values (c.business_id, c.id, addr, 'invited', encode(sha256(convert_to(tok, 'UTF8')), 'hex'), now() + interval '14 days', auth.uid())
  on conflict (client_id, lower(email)) do update set
    status = 'invited', user_id = null, accepted_at = null, token_hash = excluded.token_hash,
    token_expires_at = excluded.token_expires_at, invited_by = excluded.invited_by;
  return tok;
end $$;

create or replace function public.client_portal_revoke(p_access uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.client_portal_users set status = 'revoked', token_hash = null, token_expires_at = null
  where id = p_access and public.is_owner(business_id);
  if not found then raise exception 'Only the owner can remove portal access'; end if;
end $$;

create or replace function public.client_messages_mark_read(p_client uuid) returns void
language sql security definer set search_path = public as $$
  update public.client_messages set read_at = now()
  where client_id = p_client and from_client and read_at is null and public.is_manager(business_id)
$$;

-- ---------------------------------------------------------------------------
-- Client side. Every function resolves the caller's own active grant first.
-- ---------------------------------------------------------------------------
create or replace function public.client_portal_grant(p_access uuid) returns public.client_portal_users
language plpgsql stable security definer set search_path = public as $$
declare g public.client_portal_users;
begin
  select * into g from public.client_portal_users where id = p_access and user_id = auth.uid() and status = 'active';
  if not found then raise exception 'You don''t have access to this portal'; end if;
  return g;
end $$;

-- What the invite page shows before sign-in: only someone holding the token can read it.
create or replace function public.client_portal_invite_info(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('business_name', b.name, 'email', g.email)
  from public.client_portal_users g join public.businesses b on b.id = g.business_id
  where g.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and g.status = 'invited' and g.token_expires_at > now()
$$;

-- Accepting needs both the token and a confirmed sign-in with the invited address.
create or replace function public.client_portal_accept(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare g public.client_portal_users; addr text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select * into g from public.client_portal_users
  where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and status = 'invited' and token_expires_at > now() for update;
  if not found then raise exception 'This invitation is no longer valid. Ask for a new one.'; end if;
  select lower(email) into addr from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if addr is distinct from lower(g.email) then raise exception 'This invitation was sent to a different email address'; end if;
  update public.client_portal_users
  set status = 'active', user_id = auth.uid(), accepted_at = now(), last_seen_at = now(), token_hash = null, token_expires_at = null
  where id = g.id;
  insert into public.notifications (business_id, kind, title, link)
  select g.business_id, 'client_portal', coalesce(c.company, c.name) || ' joined the client portal', '/clients?client=' || c.id || '&portal=1'
  from public.clients c where c.id = g.client_id;
  return g.id;
end $$;

-- The portals this person can open (one person can be a client of several businesses).
create or replace function public.client_portal_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id, 'client_id', g.client_id, 'business_id', g.business_id, 'client_name', coalesce(c.company, c.name),
    'business_name', b.name, 'logo_url', b.logo_url, 'currency', b.currency) order by b.name, g.created_at), '[]'::jsonb)
  from public.client_portal_users g
  join public.businesses b on b.id = g.business_id
  join public.clients c on c.id = g.client_id
  where g.user_id = auth.uid() and g.status = 'active'
$$;

-- Line items without internal product ids.
create or replace function public.client_portal_items(p_items jsonb) returns jsonb
language sql immutable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('description', i->'description', 'quantity', i->'quantity', 'unit_price', i->'unit_price') order by n), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) with ordinality as t(i, n)
$$;

-- A quote stays valid until its last day has ended in every time zone.
create or replace function public.quote_expired(p_valid_until date) returns boolean
language sql stable set search_path = public as $$
  select p_valid_until is not null and (now() at time zone 'Etc/GMT+12')::date > p_valid_until
$$;

-- Everything one client may see. Draft and void invoices, draft and withdrawn quotes, invoice notes and all CRM fields
-- (notes, tags, health, deals) are deliberately left out.
-- VOLATILE because invoice_pay_path (migration 0004) creates the payment link on first use.
create or replace function public.client_portal_data(p_access uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare g public.client_portal_users := public.client_portal_grant(p_access);
begin
  return jsonb_build_object(
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'number', i.number, 'issue_date', i.issue_date, 'due_date', i.due_date, 'status', i.status,
        'items', public.client_portal_items(i.items), 'tax_rate', i.tax_rate, 'total', i.total, 'amount_paid', i.amount_paid,
        'pay_path', public.invoice_pay_path(i.id),
        'payments', coalesce((select jsonb_agg(jsonb_build_object('amount', p.amount, 'paid_at', p.paid_at, 'method', p.method) order by p.paid_at desc)
                              from public.payments p where p.invoice_id = i.id and p.business_id = g.business_id), '[]'::jsonb)
      ) order by i.issue_date desc, i.number desc)
      from public.invoices i
      where i.business_id = g.business_id and i.client_id = g.client_id and i.status in ('sent','partial','paid')), '[]'::jsonb),
    'quotes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'number', q.number, 'title', q.title, 'issue_date', q.issue_date, 'valid_until', q.valid_until, 'status', q.status,
        'items', public.client_portal_items(q.items), 'tax_rate', q.tax_rate, 'total', q.total, 'notes', q.notes, 'revision', q.revision,
        'expired', q.status = 'sent' and public.quote_expired(q.valid_until),
        'responded_at', q.responded_at, 'responded_by_name', q.responded_by_name, 'response_note', q.response_note
      ) order by q.issue_date desc, q.number desc)
      from public.quotes q
      where q.business_id = g.business_id and q.client_id = g.client_id and q.status in ('sent','approved','declined')), '[]'::jsonb),
    'files', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', f.id, 'name', f.name, 'storage_path', f.storage_path, 'mime_type', f.mime_type, 'size_bytes', f.size_bytes,
        'from_client', f.from_client, 'uploaded_by', f.uploaded_by, 'created_at', f.created_at) order by f.created_at desc)
      from public.client_files f where f.business_id = g.business_id and f.client_id = g.client_id), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'from_client', m.from_client, 'author_name', m.author_name, 'body', m.body, 'read_at', m.read_at, 'created_at', m.created_at)
        order by m.created_at)
      from (select * from public.client_messages x where x.business_id = g.business_id and x.client_id = g.client_id
            order by x.created_at desc limit 500) m), '[]'::jsonb)
  );
end $$;

create or replace function public.client_portal_person(g public.client_portal_users) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(btrim(full_name), '') from public.profiles where id = g.user_id), g.email)
$$;

create or replace function public.client_portal_notify(g public.client_portal_users, p_what text, p_body text) returns void
language sql security definer set search_path = public as $$
  insert into public.notifications (business_id, kind, title, body, link)
  select g.business_id, 'client_portal', coalesce(c.company, c.name) || ' ' || p_what, left(p_body, 200), '/clients?client=' || c.id || '&portal=1'
  from public.clients c where c.id = g.client_id
$$;

create or replace function public.client_portal_respond_quote(p_access uuid, p_quote uuid, p_revision int, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare g public.client_portal_users := public.client_portal_grant(p_access); q public.quotes;
begin
  if p_approve is null then raise exception 'Choose approve or decline'; end if;
  select * into q from public.quotes
  where id = p_quote and business_id = g.business_id and client_id = g.client_id and status in ('sent','approved','declined') for update;
  if not found then raise exception 'Quote not found'; end if;
  if q.status <> 'sent' then raise exception 'This quote has already been answered'; end if;
  if q.revision is distinct from p_revision then raise exception 'This quote was just updated. Review the new version first.'; end if;
  if public.quote_expired(q.valid_until) then raise exception 'This quote has expired. Ask for a new one.'; end if;
  update public.quotes set status = case when p_approve then 'approved' else 'declined' end, responded_at = now(),
    responded_by_name = public.client_portal_person(g), responded_by_email = g.email, response_note = nullif(left(btrim(coalesce(p_note, '')), 2000), '')
  where id = q.id;
  perform public.client_portal_notify(g, case when p_approve then 'approved' else 'declined' end || ' quote ' || q.number, q.title);
end $$;

create or replace function public.client_portal_send_message(p_access uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare g public.client_portal_users := public.client_portal_grant(p_access);
begin
  if length(btrim(coalesce(p_body, ''))) not between 1 and 5000 then raise exception 'Write a message of up to 5,000 characters'; end if;
  if (select count(*) from public.client_messages where client_id = g.client_id and from_client and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'That''s a lot of messages at once. Try again in a few minutes.';
  end if;
  insert into public.client_messages (business_id, client_id, from_client, author_id, author_name, body)
  values (g.business_id, g.client_id, true, auth.uid(), public.client_portal_person(g), btrim(p_body));
  perform public.client_portal_notify(g, 'sent you a message', btrim(p_body));
end $$;

create or replace function public.client_portal_mark_read(p_access uuid) returns void
language plpgsql security definer set search_path = public as $$
declare g public.client_portal_users := public.client_portal_grant(p_access);
begin
  update public.client_messages set read_at = now()
  where business_id = g.business_id and client_id = g.client_id and not from_client and read_at is null;
  update public.client_portal_users set last_seen_at = now() where id = g.id;
end $$;

-- Records a file the client has just uploaded to their own folder.
create or replace function public.client_portal_add_file(p_access uuid, p_path text, p_name text, p_mime text, p_size bigint) returns void
language plpgsql security definer set search_path = public as $$
declare g public.client_portal_users := public.client_portal_grant(p_access);
begin
  if p_path is null or not starts_with(p_path, g.business_id::text || '/client-files/' || g.client_id::text || '/')
     or not exists (select 1 from storage.objects where bucket_id = 'vault' and name = p_path) then
    raise exception 'Upload the file first';
  end if;
  insert into public.client_files (business_id, client_id, name, storage_path, mime_type, size_bytes, from_client, uploaded_by)
  values (g.business_id, g.client_id, left(btrim(p_name), 255), p_path, left(p_mime, 200), p_size, true, public.client_portal_person(g));
  perform public.client_portal_notify(g, 'shared a file', left(btrim(p_name), 255));
end $$;

-- ---------------------------------------------------------------------------
-- Storage: clients may read files listed for them and add files to their own folder. Nothing else in the vault.
-- ---------------------------------------------------------------------------
create or replace function public.client_portal_can_read_file(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_files f
    join public.client_portal_users g on g.client_id = f.client_id and g.business_id = f.business_id
    where f.storage_path = p_path and g.user_id = auth.uid() and g.status = 'active'
      and starts_with(p_path, f.business_id::text || '/client-files/' || f.client_id::text || '/')
  )
$$;

create or replace function public.client_portal_can_upload(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.client_portal_users g
    where g.user_id = auth.uid() and g.status = 'active'
      and starts_with(p_path, g.business_id::text || '/client-files/' || g.client_id::text || '/')
      and (select count(*) from public.client_files f where f.client_id = g.client_id and f.from_client and f.created_at > now() - interval '1 day') < 100
  )
$$;

create policy "client portal read" on storage.objects for select to authenticated using (bucket_id = 'vault' and public.client_portal_can_read_file(name));
create policy "client portal upload" on storage.objects for insert to authenticated with check (bucket_id = 'vault' and public.client_portal_can_upload(name));

-- ---------------------------------------------------------------------------
-- Table access. Supabase no longer grants this automatically for new tables. Rows are still limited by the policies
-- above; portal clients are "authenticated" too, and no policy matches them. Nothing is granted to anon.
-- ---------------------------------------------------------------------------
revoke all on public.client_portal_users, public.quotes, public.client_files, public.client_messages from anon, authenticated;
grant select on public.client_portal_users to authenticated;
grant select, insert, update, delete on public.quotes to authenticated;
grant select, insert, delete on public.client_files to authenticated;
grant select, insert on public.client_messages to authenticated;
grant select, insert, update, delete on public.client_portal_users, public.quotes, public.client_files, public.client_messages to service_role;

-- ---------------------------------------------------------------------------
-- Who may call what. Postgres lets everyone call new functions by default, so close that first.
-- ---------------------------------------------------------------------------
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'client\_portal\_%' or p.proname in ('client_messages_mark_read')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

grant execute on function
  public.client_portal_invite(uuid, text), public.client_portal_revoke(uuid), public.client_messages_mark_read(uuid),
  public.client_portal_accept(text), public.client_portal_list(), public.client_portal_data(uuid),
  public.client_portal_respond_quote(uuid, uuid, int, boolean, text), public.client_portal_send_message(uuid, text),
  public.client_portal_mark_read(uuid), public.client_portal_add_file(uuid, text, text, text, bigint),
  public.client_portal_can_read_file(text), public.client_portal_can_upload(text)
  to authenticated;
grant execute on function public.client_portal_invite_info(text) to anon, authenticated;
