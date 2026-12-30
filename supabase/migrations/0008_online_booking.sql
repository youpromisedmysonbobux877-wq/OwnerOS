-- Online client booking: a public page where clients pick a time.
-- Additive: no existing table, column or policy changes. (0004-0007 belong to other features; this file needs only 0001-0003.)
-- The public never reads these tables. Visitors go through OwnerOS server routes, which use the service role
-- and return only the page's own details and free times.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.booking_pages (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null unique references public.businesses(id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{1,58})[a-z0-9]$' and slug not in ('manage', 'demo')),
  enabled boolean not null default false,
  title text not null default '' check (length(title) <= 120),
  intro text check (length(intro) <= 1000),
  timezone text not null default 'UTC',
  -- { "1": [{ "start": "09:00", "end": "17:00" }], ... }  0 = Sunday. Local times in `timezone`.
  hours jsonb not null default '{}'::jsonb check (jsonb_typeof(hours) = 'object'),
  blocked_dates date[] not null default '{}',
  slot_step_minutes int not null default 30 check (slot_step_minutes between 5 and 240),
  buffer_minutes int not null default 0 check (buffer_minutes between 0 and 240),
  min_notice_minutes int not null default 240 check (min_notice_minutes between 0 and 43200),
  max_days_ahead int not null default 60 check (max_days_ahead between 1 and 365),
  calendar_integration_id uuid references public.integrations(id) on delete set null, -- where bookings land; null = OwnerOS calendar only
  send_invites boolean not null default true, -- email the client a confirmation: a calendar invitation, or an email if there is none
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.booking_services (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  description text check (length(description) <= 500),
  duration_minutes int not null default 30 check (duration_minutes between 5 and 480),
  price_label text check (length(price_label) <= 60),   -- shown to clients as written, e.g. "Free" or "$150"
  location text check (length(location) <= 300),        -- phone, address or meeting link
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index on public.booking_services (business_id, position);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  service_id uuid references public.booking_services(id) on delete set null,
  service_name text not null,
  client_id uuid references public.clients(id) on delete set null,
  event_id uuid references public.events(id) on delete set null,
  name text not null, email text not null, phone text, notes text,
  start_at timestamptz not null, end_at timestamptz not null,
  location text,
  timezone text not null default 'UTC',                 -- the visitor's time zone
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  cancelled_at timestamptz,
  cancelled_by text check (cancelled_by in ('client', 'business')),
  manage_token uuid not null unique default gen_random_uuid(), -- the client's private link
  calendar_integration_id uuid references public.integrations(id) on delete set null,
  external_event_id text,
  calendar_status text not null default 'none' check (calendar_status in ('none', 'pending', 'synced', 'removed', 'error')),
  calendar_error text,
  invited boolean not null default false,               -- the client was put on the calendar event as a guest
  emailed boolean not null default false,               -- OwnerOS sent the confirmation email itself
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index on public.bookings (business_id, start_at);
create index on public.bookings (business_id, lower(email)) where status = 'confirmed';

-- A page can only point at a calendar of its own business.
create or replace function public.guard_booking_page() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.calendar_integration_id is not null and not exists (
    select 1 from public.integrations i where i.id = new.calendar_integration_id and i.business_id = new.business_id
      and i.provider in ('google_calendar', 'microsoft_calendar')
  ) then raise exception 'Choose a calendar connected to this business'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then raise exception 'Unknown time zone'; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger booking_pages_guard before insert or update on public.booking_pages for each row execute function public.guard_booking_page();

-- ---------------------------------------------------------------------------
-- Row-level security. Owner sets up the page; managers run services and see bookings; employees see nothing here.
-- Bookings are written only by the server, so the calendar, client and event records always change together.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['booking_pages', 'booking_services', 'bookings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated, service_role', t);
    execute format('create policy "managers read" on public.%I for select using (public.is_manager(business_id))', t);
  end loop;
end $$;
create policy "owner writes" on public.booking_pages for all using (public.is_owner(business_id)) with check (public.is_owner(business_id));
create policy "managers write" on public.booking_services for all using (public.is_manager(business_id)) with check (public.is_manager(business_id));

-- ---------------------------------------------------------------------------
-- Booking and cancelling, each as one transaction. Service role only.
-- ---------------------------------------------------------------------------

-- Reserves a time: re-checks for clashes under a per-business lock, so two people can never get the same slot, then
-- records the booking, the calendar event, the client and a notification. Working hours are checked by the caller.
create or replace function public.create_booking(
  p_page uuid, p_service uuid, p_start timestamptz, p_name text, p_email text, p_phone text, p_notes text, p_timezone text
) returns public.bookings language plpgsql set search_path = public as $$
declare
  pg public.booking_pages; sv public.booking_services; bk public.bookings;
  v_end timestamptz; v_buffer interval; v_owner_emp uuid; v_client uuid; v_event uuid; v_calendar uuid;
begin
  select * into pg from public.booking_pages where id = p_page and enabled;
  if not found then raise exception 'page_closed'; end if;
  perform pg_advisory_xact_lock(hashtextextended('booking:' || pg.business_id::text, 0));

  select * into sv from public.booking_services where id = p_service and business_id = pg.business_id and active;
  if not found then raise exception 'service_unavailable'; end if;
  v_end := p_start + make_interval(mins => sv.duration_minutes);
  v_buffer := make_interval(mins => pg.buffer_minutes);
  if p_start < now() then raise exception 'slot_taken'; end if;

  -- Limits that blunt someone filling up the calendar.
  if (select count(*) from public.bookings where business_id = pg.business_id and lower(email) = lower(p_email) and status = 'confirmed' and start_at > now()) >= 5 then
    raise exception 'too_many_bookings';
  end if;
  if (select count(*) from public.bookings where business_id = pg.business_id and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'too_many_bookings';
  end if;

  select e.id into v_owner_emp from public.employees e join public.businesses b on b.id = e.business_id
    where b.id = pg.business_id and e.user_id = b.owner_id;

  if exists (select 1 from public.bookings where business_id = pg.business_id and status = 'confirmed'
             and p_start < end_at + v_buffer and v_end + v_buffer > start_at)
  or exists (select 1 from public.events where business_id = pg.business_id
             and (cardinality(attendee_ids) = 0 or v_owner_emp = any(attendee_ids))
             and p_start < end_at + v_buffer and v_end + v_buffer > start_at) then
    raise exception 'slot_taken';
  end if;

  -- Existing client by exact email, otherwise a new lead. Details of an existing client are never overwritten.
  select id into v_client from public.clients where business_id = pg.business_id and lower(email) = lower(p_email) order by created_at limit 1;
  if v_client is null then
    insert into public.clients (business_id, name, email, phone, status, tags, last_interaction_at)
    values (pg.business_id, p_name, lower(p_email), p_phone, 'lead', array['Booked online'], now()) returning id into v_client;
  else
    update public.clients set last_interaction_at = now() where id = v_client;
  end if;
  insert into public.client_interactions (business_id, client_id, kind, summary)
  values (pg.business_id, v_client, 'note', left('Booked online: ' || sv.name || coalesce('. Note: ' || p_notes, ''), 1000));

  insert into public.events (business_id, title, start_at, end_at, client_id, location, notes, attendee_ids)
  values (pg.business_id, sv.name || ' with ' || p_name, p_start, v_end, v_client, sv.location, p_notes,
          case when v_owner_emp is null then '{}'::uuid[] else array[v_owner_emp] end) returning id into v_event;

  select id into v_calendar from public.integrations where id = pg.calendar_integration_id and business_id = pg.business_id;
  insert into public.bookings (business_id, service_id, service_name, client_id, event_id, name, email, phone, notes, start_at, end_at,
                               location, timezone, calendar_integration_id, calendar_status, invited)
  values (pg.business_id, sv.id, sv.name, v_client, v_event, p_name, lower(p_email), p_phone, p_notes, p_start, v_end,
          sv.location, p_timezone, v_calendar, case when v_calendar is null then 'none' else 'pending' end, false)
  returning * into bk;

  insert into public.notifications (business_id, kind, title, body, link)
  values (pg.business_id, 'booking', 'New booking: ' || p_name,
          sv.name || ', ' || to_char(p_start at time zone pg.timezone, 'Dy Mon FMDD, FMHH12:MI AM'), '/booking');
  return bk;
end $$;

-- Cancels once; a second call returns the booking unchanged. The event leaves the OwnerOS calendar in the same step.
create or replace function public.cancel_booking(p_booking uuid, p_by text) returns public.bookings
language plpgsql set search_path = public as $$
declare bk public.bookings; tz text;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if not found then raise exception 'not_found'; end if;
  if bk.status = 'cancelled' then return bk; end if;
  if bk.start_at <= now() then raise exception 'already_started'; end if;
  delete from public.events where id = bk.event_id;
  update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = p_by where id = p_booking returning * into bk;
  if bk.client_id is not null then
    insert into public.client_interactions (business_id, client_id, kind, summary)
    values (bk.business_id, bk.client_id, 'note', 'Booking cancelled by ' || case p_by when 'client' then 'the client' else 'your team' end || ': ' || bk.service_name);
  end if;
  if p_by = 'client' then
    select timezone into tz from public.booking_pages where business_id = bk.business_id;
    insert into public.notifications (business_id, kind, title, body, link)
    values (bk.business_id, 'booking', bk.name || ' cancelled',
            bk.service_name || ', ' || to_char(bk.start_at at time zone coalesce(tz, 'UTC'), 'Dy Mon FMDD, FMHH12:MI AM'), '/booking');
  end if;
  return bk;
end $$;

revoke all on function public.create_booking(uuid, uuid, timestamptz, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.cancel_booking(uuid, text) from public, anon, authenticated;
grant execute on function public.create_booking(uuid, uuid, timestamptz, text, text, text, text, text) to service_role;
grant execute on function public.cancel_booking(uuid, text) to service_role;
