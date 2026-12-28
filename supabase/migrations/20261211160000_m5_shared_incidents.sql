-- M5 shared incidents (GEN-010 §9–§13; docs/M5_SHARED_INCIDENTS.md §9). Additive.
-- Manually coordinated incidents grouping tickets of ONE building. Every operation is one
-- private SECURITY DEFINER function (incident row lock, then tickets in id order), exposed via a
-- thin SECURITY INVOKER wrapper; tables have no direct write grants. Codes as DEC-046
-- (TK001 invalid transition, TK003 not eligible, TK005 input, 42501 not permitted).

create type public.incident_status as enum ('open', 'in_progress', 'resolved', 'closed');

create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  title text not null check (char_length(title) between 3 and 120),
  description text check (description is null or char_length(description) <= 2000),
  status public.incident_status not null default 'open',
  owner_personnel_id uuid,
  resolution_note text check (resolution_note is null or char_length(resolution_note) between 3 and 2000),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  closed_at timestamptz,
  unique (organization_id, id),
  constraint incidents_building_same_org foreign key (organization_id, building_id)
    references public.buildings (organization_id, id) on delete restrict,
  constraint incidents_owner_same_org foreign key (organization_id, owner_personnel_id)
    references public.maintenance_personnel (organization_id, id) on delete restrict
);
create index incidents_building_idx on public.incidents (organization_id, building_id, status, updated_at desc);

create table public.incident_tickets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  incident_id uuid not null,
  ticket_id uuid not null,
  linked_at timestamptz not null default now(),
  linked_by uuid,
  unlinked_at timestamptz,
  unlinked_by uuid,
  unlink_reason text check (unlink_reason is null or char_length(unlink_reason) between 3 and 500),
  constraint incident_tickets_incident_same_org foreign key (organization_id, incident_id)
    references public.incidents (organization_id, id) on delete restrict,
  constraint incident_tickets_ticket_same_org foreign key (organization_id, ticket_id)
    references public.tickets (organization_id, id) on delete restrict,
  constraint incident_tickets_unlink_consistent check ((unlinked_at is null) = (unlink_reason is null))
);
-- One ACTIVE incident per ticket (history rows stay).
create unique index incident_tickets_one_active on public.incident_tickets (ticket_id) where unlinked_at is null;
create index incident_tickets_incident_idx on public.incident_tickets (incident_id) where unlinked_at is null;

create table public.incident_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  incident_id uuid not null,
  event_type text not null check (event_type ~ '^incident\.[a-z_]{3,40}$'),
  actor_user_id uuid,
  idempotency_key uuid,
  data jsonb not null default '{}'::jsonb check (pg_catalog.octet_length(data::text) <= 4000),
  created_at timestamptz not null default now(),
  -- Keys are scoped to their incident (a key can't collide with, or reveal, another incident's).
  constraint incident_events_key_per_incident unique (incident_id, idempotency_key),
  constraint incident_events_incident_same_org foreign key (organization_id, incident_id)
    references public.incidents (organization_id, id) on delete restrict
);
create index incident_events_incident_idx on public.incident_events (incident_id, id);
create trigger incident_events_immutable before update or delete on public.incident_events
  for each row execute function private.ticket_events_immutable();

alter table public.incidents enable row level security;
alter table public.incidents force row level security;
alter table public.incident_tickets enable row level security;
alter table public.incident_tickets force row level security;
alter table public.incident_events enable row level security;
alter table public.incident_events force row level security;
revoke all on public.incidents, public.incident_tickets, public.incident_events from anon, authenticated, intake_gateway, notify_gateway;
grant select on public.incidents, public.incident_tickets, public.incident_events to authenticated;
create policy incidents_select on public.incidents for select to authenticated
  using (private.can_access_building(organization_id, building_id));
create policy incident_tickets_select on public.incident_tickets for select to authenticated using (
  exists (select 1 from public.incidents i where i.id = incident_id and i.organization_id = incident_tickets.organization_id
          and private.can_access_building(i.organization_id, i.building_id)));
create policy incident_events_select on public.incident_events for select to authenticated using (
  exists (select 1 from public.incidents i where i.id = incident_id and i.organization_id = incident_events.organization_id
          and private.can_access_building(i.organization_id, i.building_id)));

-- ---------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------
create function private.lock_incident_for_manager(p_incident_id uuid)
returns public.incidents language plpgsql security definer set search_path = '' as $$
declare v public.incidents;
begin
  select * into v from public.incidents where id = p_incident_id for update;
  if not found or not private.can_access_building(v.organization_id, v.building_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return v;
end; $$;

create function private.incident_event(p_incident public.incidents, p_type text, p_data jsonb default '{}', p_key uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  insert into public.incident_events (organization_id, incident_id, event_type, actor_user_id, data, idempotency_key)
  values (p_incident.organization_id, p_incident.id, p_type, (select auth.uid()), p_data, p_key)
  returning id into v_id;
  update public.incidents set updated_at = pg_catalog.now() where id = p_incident.id;
  return v_id;
end; $$;

-- Link one ticket (caller holds the incident lock). Eligibility is re-checked under the ticket lock.
create function private.incident_attach(p_incident public.incidents, p_ticket_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tickets;
begin
  select * into t from public.tickets where id = p_ticket_id for update;
  if not found or t.organization_id <> p_incident.organization_id or t.building_id <> p_incident.building_id then
    raise exception 'ticket not eligible for this incident' using errcode = 'TK003';
  end if;
  if t.status in ('closed', 'cancelled') then
    raise exception 'closed or cancelled tickets cannot be linked' using errcode = 'TK003';
  end if;
  if exists (select 1 from public.incident_tickets l where l.ticket_id = t.id and l.unlinked_at is null) then
    raise exception 'ticket already belongs to an incident' using errcode = 'TK003';
  end if;
  insert into public.incident_tickets (organization_id, incident_id, ticket_id, linked_by)
  values (t.organization_id, p_incident.id, t.id, (select auth.uid()));
  perform private.incident_event(p_incident, 'incident.ticket_linked', pg_catalog.jsonb_build_object('ticket_id', t.id, 'reference', t.reference));
  perform private.append_event(t, 'ticket.incident_linked', 'internal', 'staff', (select auth.uid()),
    pg_catalog.jsonb_build_object('incident_id', p_incident.id));
end; $$;

-- ---------------------------------------------------------------------------
-- Operations
-- ---------------------------------------------------------------------------
create function private.incident_create(p_building_id uuid, p_title text, p_description text, p_ticket_ids uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_b public.buildings; v public.incidents; v_id uuid; v_title text := pg_catalog.btrim(p_title); v_t uuid;
begin
  select * into v_b from public.buildings where id = p_building_id;
  if not found or not private.can_access_building(v_b.organization_id, v_b.id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v_title is null or char_length(v_title) not between 3 and 120 then raise exception 'title required' using errcode = 'TK005'; end if;
  if p_ticket_ids is null or cardinality(p_ticket_ids) = 0 or cardinality(p_ticket_ids) > 100 then
    raise exception 'select 1 to 100 tickets' using errcode = 'TK005';
  end if;
  insert into public.incidents (organization_id, building_id, title, description, created_by)
  values (v_b.organization_id, v_b.id, v_title, nullif(pg_catalog.btrim(p_description), ''), (select auth.uid()))
  returning * into v;
  perform private.incident_event(v, 'incident.created', pg_catalog.jsonb_build_object('title', v_title));
  for v_t in select distinct u from unnest(p_ticket_ids) u order by 1 loop
    perform private.incident_attach(v, v_t);
  end loop;
  return v.id;
end; $$;

create function private.incident_link(p_incident_id uuid, p_ticket_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.incidents := private.lock_incident_for_manager(p_incident_id);
begin
  if v.status = 'closed' then raise exception 'incident is closed' using errcode = 'TK001'; end if;
  perform private.incident_attach(v, p_ticket_id);
end; $$;

create function private.incident_unlink(p_incident_id uuid, p_ticket_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.incidents := private.lock_incident_for_manager(p_incident_id); t public.tickets; v_reason text := pg_catalog.btrim(p_reason); v_link uuid;
begin
  if v_reason is null or char_length(v_reason) not between 3 and 500 then raise exception 'reason required' using errcode = 'TK005'; end if;
  select * into t from public.tickets where id = p_ticket_id for update;
  update public.incident_tickets set unlinked_at = pg_catalog.now(), unlinked_by = (select auth.uid()), unlink_reason = v_reason
   where incident_id = v.id and ticket_id = p_ticket_id and unlinked_at is null
   returning id into v_link;
  if v_link is null then raise exception 'ticket is not linked to this incident' using errcode = 'TK001'; end if;
  perform private.incident_event(v, 'incident.ticket_unlinked', pg_catalog.jsonb_build_object('ticket_id', t.id, 'reference', t.reference, 'reason', v_reason));
  perform private.append_event(t, 'ticket.incident_unlinked', 'internal', 'staff', (select auth.uid()),
    pg_catalog.jsonb_build_object('incident_id', v.id, 'reason', v_reason));
end; $$;

create function private.incident_set_owner(p_incident_id uuid, p_personnel_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.incidents := private.lock_incident_for_manager(p_incident_id); p public.maintenance_personnel;
begin
  if v.status = 'closed' then raise exception 'incident is closed' using errcode = 'TK001'; end if;
  if p_personnel_id is not null then
    select * into p from public.maintenance_personnel where id = p_personnel_id and organization_id = v.organization_id;
    if not found or not p.is_active or not exists (
      select 1 from public.personnel_building_scopes sc where sc.personnel_id = p.id and sc.building_id = v.building_id) then
      raise exception 'personnel not eligible for this building' using errcode = 'TK003';
    end if;
  end if;
  update public.incidents set owner_personnel_id = p_personnel_id where id = v.id;
  perform private.incident_event(v, 'incident.owner_set', pg_catalog.jsonb_build_object('personnel_id', p_personnel_id, 'name', p.display_name));
end; $$;

-- start (open → in_progress), reassess (resolved → in_progress, reason), close (resolved → closed when
-- every active linked ticket is closed or cancelled).
create function private.incident_transition(p_incident_id uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.incidents := private.lock_incident_for_manager(p_incident_id); v_reason text := nullif(pg_catalog.btrim(p_reason), '');
begin
  if p_action = 'start' and v.status = 'open' then
    update public.incidents set status = 'in_progress' where id = v.id;
    perform private.incident_event(v, 'incident.started');
  elsif p_action = 'reassess' and v.status = 'resolved' then
    if v_reason is null or char_length(v_reason) not between 3 and 1000 then raise exception 'reason required' using errcode = 'TK005'; end if;
    update public.incidents set status = 'in_progress', resolved_at = null where id = v.id;
    perform private.incident_event(v, 'incident.reassessed', pg_catalog.jsonb_build_object('reason', v_reason));
  elsif p_action = 'close' and v.status = 'resolved' then
    -- Lock the linked tickets (id order, after the incident: the same order as every other
    -- incident operation) so a concurrent reopen can't slip in between the check and the close.
    perform 1 from public.tickets t
     where t.id in (select l.ticket_id from public.incident_tickets l where l.incident_id = v.id and l.unlinked_at is null)
     order by t.id for update;
    if exists (select 1 from public.incident_tickets l join public.tickets t on t.id = l.ticket_id
               where l.incident_id = v.id and l.unlinked_at is null and t.status not in ('closed', 'cancelled')) then
      raise exception 'linked reports are still open' using errcode = 'TK001';
    end if;
    update public.incidents set status = 'closed', closed_at = pg_catalog.now() where id = v.id;
    perform private.incident_event(v, 'incident.closed');
  else
    raise exception 'invalid transition' using errcode = 'TK001';
  end if;
end; $$;

create function private.incident_add_note(p_incident_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.incidents := private.lock_incident_for_manager(p_incident_id); v_body text := pg_catalog.btrim(p_body);
begin
  if v_body is null or char_length(v_body) not between 1 and 2000 then raise exception 'note required' using errcode = 'TK005'; end if;
  perform private.incident_event(v, 'incident.note_added', pg_catalog.jsonb_build_object('body', v_body));
end; $$;

-- Publish one occupant-facing update to every active linked ticket that is not closed/cancelled.
-- Idempotent on p_key: repeating the request returns the original count and writes nothing.
create function private.incident_publish_update(p_incident_id uuid, p_body text, p_key uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v public.incidents := private.lock_incident_for_manager(p_incident_id);
  v_body text := pg_catalog.btrim(p_body);
  v_event bigint; v_count integer := 0; t public.tickets; r record;
begin
  if p_key is null then raise exception 'idempotency key required' using errcode = 'TK005'; end if;
  select (e.data ->> 'recipients')::int into v_count from public.incident_events e
   where e.idempotency_key = p_key and e.incident_id = v.id;
  if found then return v_count; end if;
  if v.status = 'closed' then raise exception 'incident is closed' using errcode = 'TK001'; end if;
  if v_body is null or char_length(v_body) not between 3 and 1000 then raise exception 'update text required' using errcode = 'TK005'; end if;
  v_count := 0;
  for r in select l.ticket_id from public.incident_tickets l where l.incident_id = v.id and l.unlinked_at is null order by l.ticket_id loop
    select * into t from public.tickets where id = r.ticket_id for update;
    if t.status in ('closed', 'cancelled') then continue; end if;
    -- A separate public update in each ticket's own history (fires its own notification).
    perform private.append_event(t, 'ticket.public_update_published', 'public', 'staff', (select auth.uid()),
      pg_catalog.jsonb_build_object('body', v_body, 'incident_id', v.id));
    v_count := v_count + 1;
  end loop;
  v_event := private.incident_event(v, 'incident.update_published',
    pg_catalog.jsonb_build_object('body', v_body, 'recipients', v_count), p_key);
  return v_count;
end; $$;

-- What an incident resolution would do to each active linked ticket (read-only).
create function private.incident_resolution_preview(p_incident_id uuid)
returns table (ticket_id uuid, reference text, status text, eligible boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
declare v public.incidents;
begin
  select * into v from public.incidents where id = p_incident_id;
  if not found or not private.can_access_building(v.organization_id, v.building_id) then return; end if;
  return query
    select t.id, t.reference, t.status::text, t.status in ('assigned', 'in_progress'),
      case when t.status in ('assigned', 'in_progress') then null
           when t.status in ('reported', 'acknowledged', 'reopened') then 'not being worked on (assign or start work first)'
           when t.status = 'resolved' then 'already resolved'
           else 'closed or cancelled' end
    from public.incident_tickets l join public.tickets t on t.id = l.ticket_id
    where l.incident_id = v.id and l.unlinked_at is null
    order by t.reference;
end; $$;

-- Resolve the incident and EXPLICITLY the selected tickets. Each ticket is re-checked under its
-- own lock; ineligible or changed ones are skipped and reported. Nothing is closed.
create function private.incident_resolve(p_incident_id uuid, p_note text, p_ticket_ids uuid[])
returns table (ticket_id uuid, reference text, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  v public.incidents := private.lock_incident_for_manager(p_incident_id);
  v_note text := pg_catalog.btrim(p_note); t public.tickets; v_tid uuid;
  v_results jsonb := '[]'::jsonb;
begin
  if v.status not in ('open', 'in_progress') then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v_note is null or char_length(v_note) not between 3 and 2000 then raise exception 'resolution note required' using errcode = 'TK005'; end if;
  update public.incidents set status = 'resolved', resolved_at = pg_catalog.now(), resolution_note = v_note where id = v.id;
  for v_tid in select distinct u from unnest(coalesce(p_ticket_ids, '{}'::uuid[])) u order by 1 loop
    -- Check the link BEFORE reading or locking the ticket: an id from another organisation or
    -- building must not be locked, and its reference must never be returned or written to this
    -- incident's audit record (security review, GEN-011 §2).
    if not exists (select 1 from public.incident_tickets l where l.incident_id = v.id and l.ticket_id = v_tid and l.unlinked_at is null) then
      ticket_id := v_tid; outcome := 'skipped: not linked to this incident';
      select x.reference into reference from public.tickets x
       where x.id = v_tid and x.organization_id = v.organization_id and x.building_id = v.building_id;
      v_results := v_results || pg_catalog.jsonb_build_object('reference', reference, 'outcome', outcome); return next; continue;
    end if;
    select * into t from public.tickets where id = v_tid for update;
    if t.status not in ('assigned', 'in_progress') then
      ticket_id := t.id; reference := t.reference; outcome := 'skipped: status is ' || t.status::text;
      v_results := v_results || pg_catalog.jsonb_build_object('reference', reference, 'outcome', outcome); return next; continue;
    end if;
    update public.tickets set resolved_at = pg_catalog.now() where id = t.id;
    perform private.append_event(t, 'ticket.resolved', 'internal', 'staff', (select auth.uid()),
      pg_catalog.jsonb_build_object('note', v_note, 'incident_id', v.id));
    update public.tickets set status = 'resolved' where id = t.id;
    perform private.append_event(t, 'ticket.status_changed', 'public', 'staff', (select auth.uid()),
      pg_catalog.jsonb_build_object('from', t.status, 'to', 'resolved'));
    perform private.incident_event(v, 'incident.ticket_resolved', pg_catalog.jsonb_build_object('ticket_id', t.id, 'reference', t.reference));
    ticket_id := t.id; reference := t.reference; outcome := 'resolved';
    v_results := v_results || pg_catalog.jsonb_build_object('reference', reference, 'outcome', outcome); return next;
  end loop;
  -- The outcome for every selected report is part of the durable audit record (and is what the
  -- page shows afterwards, since the resolve form disappears once the incident is resolved).
  perform private.incident_event(v, 'incident.resolved', pg_catalog.jsonb_build_object('note', v_note, 'results', v_results));
end; $$;

-- Public wrappers
create function public.incident_create(p_building_id uuid, p_title text, p_description text, p_ticket_ids uuid[]) returns uuid language sql security invoker set search_path = '' as $$ select private.incident_create(p_building_id, p_title, p_description, p_ticket_ids); $$;
create function public.incident_link(p_incident_id uuid, p_ticket_id uuid) returns void language sql security invoker set search_path = '' as $$ select private.incident_link(p_incident_id, p_ticket_id); $$;
create function public.incident_unlink(p_incident_id uuid, p_ticket_id uuid, p_reason text) returns void language sql security invoker set search_path = '' as $$ select private.incident_unlink(p_incident_id, p_ticket_id, p_reason); $$;
create function public.incident_set_owner(p_incident_id uuid, p_personnel_id uuid) returns void language sql security invoker set search_path = '' as $$ select private.incident_set_owner(p_incident_id, p_personnel_id); $$;
create function public.incident_transition(p_incident_id uuid, p_action text, p_reason text default null) returns void language sql security invoker set search_path = '' as $$ select private.incident_transition(p_incident_id, p_action, p_reason); $$;
create function public.incident_add_note(p_incident_id uuid, p_body text) returns void language sql security invoker set search_path = '' as $$ select private.incident_add_note(p_incident_id, p_body); $$;
create function public.incident_publish_update(p_incident_id uuid, p_body text, p_key uuid) returns integer language sql security invoker set search_path = '' as $$ select private.incident_publish_update(p_incident_id, p_body, p_key); $$;
create function public.incident_resolution_preview(p_incident_id uuid) returns table (ticket_id uuid, reference text, status text, eligible boolean, reason text) language sql stable security invoker set search_path = '' as $$ select * from private.incident_resolution_preview(p_incident_id); $$;
create function public.incident_resolve(p_incident_id uuid, p_note text, p_ticket_ids uuid[]) returns table (ticket_id uuid, reference text, outcome text) language sql security invoker set search_path = '' as $$ select * from private.incident_resolve(p_incident_id, p_note, p_ticket_ids); $$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.lock_incident_for_manager(uuid)',
    'private.incident_event(public.incidents, text, jsonb, uuid)',
    'private.incident_attach(public.incidents, uuid)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array[
    'private.incident_create(uuid, text, text, uuid[])', 'private.incident_link(uuid, uuid)',
    'private.incident_unlink(uuid, uuid, text)', 'private.incident_set_owner(uuid, uuid)',
    'private.incident_transition(uuid, text, text)', 'private.incident_add_note(uuid, text)',
    'private.incident_publish_update(uuid, text, uuid)', 'private.incident_resolution_preview(uuid)',
    'private.incident_resolve(uuid, text, uuid[])',
    'public.incident_create(uuid, text, text, uuid[])', 'public.incident_link(uuid, uuid)',
    'public.incident_unlink(uuid, uuid, text)', 'public.incident_set_owner(uuid, uuid)',
    'public.incident_transition(uuid, text, text)', 'public.incident_add_note(uuid, text)',
    'public.incident_publish_update(uuid, text, uuid)', 'public.incident_resolution_preview(uuid)',
    'public.incident_resolve(uuid, text, uuid[])'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
