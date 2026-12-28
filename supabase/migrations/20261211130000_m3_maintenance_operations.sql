-- M3 maintenance operations (GEN-008): priorities, maintenance personnel and building
-- eligibility, assignments, the approved transition matrix (T2–T6, T11, T12), internal notes vs
-- public updates (with retraction), reporter-contact protection, inbox view, building emergency
-- guidance, and the public tracking projection with published updates. Additive.
--
-- Pattern (DEC-046): every operation is ONE SECURITY DEFINER function in the non-exposed
-- `private` schema (authorisation + from-state checks + row lock + state change + audit events
-- in one transaction), exposed to the Data API through a thin SECURITY INVOKER wrapper in
-- `public`. Callers are always the signed-in user (session-guarded, DEC-038).
-- Error codes: TK001 invalid transition · TK003 personnel not eligible · TK004 stale/concurrent
-- change · TK005 invalid input · 42501 not permitted.

-- ===========================================================================
-- 1. Tickets: priority, lifecycle timestamps, activity, contact protection
-- ===========================================================================
create type public.ticket_priority as enum ('low', 'normal', 'high', 'urgent');
create type public.personnel_kind as enum ('staff', 'contractor');

alter table public.tickets
  add column priority public.ticket_priority not null default 'normal',
  add column acknowledged_at timestamptz,
  add column resolved_at timestamptz,
  add column cancelled_at timestamptz,
  add column last_activity_at timestamptz not null default now(),
  add column has_contact boolean generated always as (reporter_email is not null or reporter_phone is not null) stored;

-- Reporter contact is readable only through private.ticket_reporter_contact (OA/BM).
revoke select on public.tickets from authenticated;
grant select (
  id, organization_id, building_id, space_id, category_id, reference, status, source, description,
  tenant_company_id_at_report, location_token_id, created_at, updated_at, priority, acknowledged_at,
  resolved_at, cancelled_at, last_activity_at, has_contact
) on public.tickets to authenticated;

-- ===========================================================================
-- 2. Maintenance personnel (DEC-009) and building eligibility
-- ===========================================================================
create table public.maintenance_personnel (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  kind public.personnel_kind not null,
  membership_id uuid,            -- staff: linked account; contractor: null (contact record only)
  display_name text not null check (char_length(display_name) between 1 and 120),
  company_name text check (company_name is null or char_length(company_name) between 1 and 120),
  phone text check (phone is null or phone ~ '^\+?[0-9 ()-]{7,20}$'),
  email text check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  constraint personnel_kind_matches_account check ((kind = 'staff') = (membership_id is not null)),
  constraint personnel_membership_same_org
    foreign key (organization_id, membership_id)
    references public.organization_memberships (organization_id, id) on delete restrict
);
create unique index maintenance_personnel_one_per_membership
  on public.maintenance_personnel (organization_id, membership_id) where membership_id is not null;
create trigger maintenance_personnel_set_created_by before insert on public.maintenance_personnel
  for each row execute function private.set_created_by();
create trigger maintenance_personnel_set_updated_at before update on public.maintenance_personnel
  for each row execute function private.set_updated_at();
create trigger maintenance_personnel_immutable before update on public.maintenance_personnel
  for each row execute function private.prevent_column_changes('id', 'organization_id', 'kind', 'membership_id', 'created_at', 'created_by');

-- Staff personnel must be linked to an ACTIVE technician or building-manager membership.
create function private.maintenance_personnel_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and not private.is_org_admin(new.organization_id) then
    return new; -- RLS rejects; do not disclose membership details
  end if;
  if new.kind = 'staff' and not exists (
    select 1 from public.organization_memberships m
    where m.id = new.membership_id and m.organization_id = new.organization_id
      and m.status = 'active' and m.role in ('technician', 'building_manager')
  ) then
    raise exception 'staff personnel need an active technician or building manager account' using errcode = 'TK003';
  end if;
  return new;
end;
$$;
create trigger maintenance_personnel_validate before insert on public.maintenance_personnel
  for each row execute function private.maintenance_personnel_validate();

create table public.personnel_building_scopes (
  organization_id uuid not null,
  personnel_id uuid not null,
  building_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  primary key (personnel_id, building_id),
  constraint scopes_personnel_same_org foreign key (organization_id, personnel_id)
    references public.maintenance_personnel (organization_id, id) on delete cascade,
  constraint scopes_building_same_org foreign key (organization_id, building_id)
    references public.buildings (organization_id, id) on delete cascade
);
create index personnel_building_scopes_building_idx on public.personnel_building_scopes (organization_id, building_id);
create trigger personnel_building_scopes_set_created_by before insert on public.personnel_building_scopes
  for each row execute function private.set_created_by();

-- ===========================================================================
-- 3. Assignments (history preserved; at most one active per ticket)
-- ===========================================================================
create table public.ticket_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  ticket_id uuid not null,
  personnel_id uuid not null,
  assigned_at timestamptz not null default now(),
  assigned_by uuid not null,
  ended_at timestamptz,
  ended_by uuid,
  end_reason text check (end_reason is null or end_reason in ('reassigned', 'cancelled')),
  constraint assignments_ticket_same_org foreign key (organization_id, ticket_id)
    references public.tickets (organization_id, id) on delete restrict,
  constraint assignments_personnel_same_org foreign key (organization_id, personnel_id)
    references public.maintenance_personnel (organization_id, id) on delete restrict,
  constraint assignments_end_consistent check ((ended_at is null) = (end_reason is null))
);
create unique index ticket_assignments_one_active on public.ticket_assignments (ticket_id) where ended_at is null;
create index ticket_assignments_personnel_idx on public.ticket_assignments (organization_id, personnel_id, ended_at);

-- ===========================================================================
-- 4. Building emergency guidance (public, attributable)
-- ===========================================================================
alter table public.buildings
  add column emergency_message text check (emergency_message is null or char_length(emergency_message) between 1 and 500),
  add column emergency_phone text check (emergency_phone is null or emergency_phone ~ '^\+?[0-9 ()-]{7,20}$'),
  add column emergency_updated_at timestamptz,
  add column emergency_updated_by uuid references auth.users (id) on delete set null;

-- ===========================================================================
-- 5. Authorisation helpers
-- ===========================================================================
-- Personnel record of the signed-in user in an organisation (staff with an active membership).
create function private.my_personnel_id(p_organization_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.maintenance_personnel p
  join public.organization_memberships m on m.id = p.membership_id and m.organization_id = p.organization_id
  where p.organization_id = p_organization_id and m.user_id = (select auth.uid()) and m.status = 'active'
  limit 1;
$$;

-- True when the signed-in user is (or was) the assignee of the ticket.
create function private.is_ticket_assignee(p_ticket_id uuid, p_active_only boolean default false)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.ticket_assignments a
    join public.maintenance_personnel p on p.id = a.personnel_id and p.organization_id = a.organization_id
    join public.organization_memberships m on m.id = p.membership_id and m.organization_id = p.organization_id
    where a.ticket_id = p_ticket_id
      and m.user_id = (select auth.uid()) and m.status = 'active'
      and (not p_active_only or (a.ended_at is null and p.is_active))
  );
$$;

-- Tickets the signed-in user is or was assigned to (set-returning so RLS evaluates it once per
-- query as a hashed subplan, not once per row; definer avoids tickets <-> assignments recursion).
create function private.my_assigned_ticket_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.ticket_id
  from public.ticket_assignments a
  join public.maintenance_personnel p on p.id = a.personnel_id and p.organization_id = a.organization_id
  join public.organization_memberships m on m.id = p.membership_id and m.organization_id = p.organization_id
  where m.user_id = (select auth.uid()) and m.status = 'active';
$$;

-- Deactivating a person who still holds an active assignment is refused: reassign first, so
-- work is never silently orphaned (DEC-048).
create function private.maintenance_personnel_guard_deactivation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_active and not new.is_active and exists (
    select 1 from public.ticket_assignments a where a.personnel_id = old.id and a.ended_at is null
  ) then
    raise exception 'reassign active work before deactivating' using errcode = 'TK006';
  end if;
  return new;
end;
$$;
create trigger maintenance_personnel_guard_deactivation before update of is_active on public.maintenance_personnel
  for each row execute function private.maintenance_personnel_guard_deactivation();

create function private.can_manage_ticket(p_organization_id uuid, p_building_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.can_access_building(p_organization_id, p_building_id);
$$;

-- ===========================================================================
-- 6. RLS for new tables and technician visibility
-- ===========================================================================
alter table public.maintenance_personnel enable row level security;
alter table public.maintenance_personnel force row level security;
alter table public.personnel_building_scopes enable row level security;
alter table public.personnel_building_scopes force row level security;
alter table public.ticket_assignments enable row level security;
alter table public.ticket_assignments force row level security;

revoke all on public.maintenance_personnel, public.personnel_building_scopes, public.ticket_assignments
  from anon, authenticated, intake_gateway;

grant select on public.maintenance_personnel to authenticated;
grant insert (organization_id, kind, membership_id, display_name, company_name, phone, email) on public.maintenance_personnel to authenticated;
grant update (display_name, company_name, phone, email, is_active) on public.maintenance_personnel to authenticated;
create policy personnel_select on public.maintenance_personnel for select to authenticated using (
  (select private.is_org_member(organization_id, array['org_admin', 'building_manager']::public.membership_role[]))
  or id = (select private.my_personnel_id(organization_id))
);
create policy personnel_insert_admins on public.maintenance_personnel for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));
create policy personnel_update_admins on public.maintenance_personnel for update to authenticated
  using ((select private.is_org_admin(organization_id))) with check ((select private.is_org_admin(organization_id)));

grant select, insert, delete on public.personnel_building_scopes to authenticated;
create policy scopes_select on public.personnel_building_scopes for select to authenticated using (
  (select private.is_org_admin(organization_id))
  or private.can_access_building(organization_id, building_id)
  or personnel_id = (select private.my_personnel_id(organization_id))
);
create policy scopes_insert_admins on public.personnel_building_scopes for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));
create policy scopes_delete_admins on public.personnel_building_scopes for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

grant select on public.ticket_assignments to authenticated;
create policy assignments_select on public.ticket_assignments for select to authenticated using (
  exists (select 1 from public.tickets t where t.id = ticket_id and t.organization_id = ticket_assignments.organization_id
          and private.can_access_building(t.organization_id, t.building_id))
  or personnel_id = (select private.my_personnel_id(organization_id))
);

-- Technicians may read tickets they are or were assigned to (never contact columns).
create policy tickets_select_assignee on public.tickets for select to authenticated
  using (id in (select private.my_assigned_ticket_ids()));

-- Building emergency columns: readable as part of buildings (staff); written via function only.
grant select (emergency_message, emergency_phone, emergency_updated_at, emergency_updated_by) on public.buildings to authenticated;

-- ===========================================================================
-- 7. Inbox view (security invoker → caller's RLS applies; no contact columns)
-- ===========================================================================
create view public.ticket_inbox with (security_invoker = true) as
select
  t.id, t.organization_id, t.building_id, b.name as building_name, f.label as floor_label,
  s.name as space_name, c.key as category_key, c.label as category_label,
  t.reference, t.status, t.priority, t.description, t.created_at, t.last_activity_at, t.has_contact,
  a.personnel_id as assignee_personnel_id, p.display_name as assignee_name,
  pg_catalog.lower(t.reference || ' ' || t.description || ' ' || b.name || ' ' || f.label || ' ' || s.name) as search_text
from public.tickets t
join public.buildings b on b.id = t.building_id
join public.spaces s on s.id = t.space_id
join public.floors f on f.id = s.floor_id
join public.issue_categories c on c.id = t.category_id
left join public.ticket_assignments a on a.ticket_id = t.id and a.ended_at is null
left join public.maintenance_personnel p on p.id = a.personnel_id;
revoke all on public.ticket_inbox from anon, authenticated, intake_gateway;
grant select on public.ticket_inbox to authenticated;
create index tickets_inbox_idx on public.tickets (organization_id, last_activity_at desc);

-- ===========================================================================
-- 8. Operations (private definer + public invoker wrapper)
-- ===========================================================================
-- Common: lock the ticket and check the caller may manage its building.
create function private.lock_ticket_for_manager(p_ticket_id uuid)
returns public.tickets
language plpgsql
security definer
set search_path = ''
as $$
declare v public.tickets;
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not private.can_manage_ticket(v.organization_id, v.building_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return v;
end;
$$;

create function private.write_event(p_ticket public.tickets, p_type text, p_visibility public.ticket_event_visibility, p_data jsonb default '{}')
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_id bigint;
begin
  insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_user_id, actor_kind, data)
  values (p_ticket.organization_id, p_ticket.id, p_type, p_visibility, (select auth.uid()), 'staff', p_data)
  returning id into v_id;
  update public.tickets set last_activity_at = pg_catalog.now() where id = p_ticket.id;
  return v_id;
end;
$$;

create function private.change_status(p_ticket public.tickets, p_to public.ticket_status)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.tickets set status = p_to where id = p_ticket.id;
  perform private.write_event(p_ticket, 'ticket.status_changed', 'public',
    pg_catalog.jsonb_build_object('from', p_ticket.status, 'to', p_to));
end;
$$;

-- Refusal for assignee actions. Someone who WAS assigned (reassigned or cancelled meanwhile)
-- gets "the request changed" (TK001) so a race reads as stale, not as a permission problem.
-- Anyone who never had access gets the plain refusal, so ticket existence never leaks.
create function private.refuse_actor(p_ticket_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_ticket_id is not null and private.is_ticket_assignee(p_ticket_id, false) then
    raise exception 'no longer assigned' using errcode = 'TK001';
  end if;
  raise exception 'not permitted' using errcode = '42501';
end;
$$;

-- T2 acknowledge
create function private.ticket_acknowledge(p_ticket_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id);
begin
  if v.status <> 'reported' then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  update public.tickets set acknowledged_at = pg_catalog.now() where id = v.id;
  perform private.change_status(v, 'acknowledged');
end; $$;

-- T3 assign / T4 reassign. p_expected_personnel_id = the assignee the caller saw (null = none);
-- a mismatch means someone changed the assignment concurrently → TK004, nothing written.
create function private.ticket_assign(p_ticket_id uuid, p_personnel_id uuid, p_expected_personnel_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v public.tickets := private.lock_ticket_for_manager(p_ticket_id);
  v_current public.ticket_assignments;
  v_person public.maintenance_personnel;
begin
  if v.status not in ('reported', 'acknowledged', 'reopened', 'assigned', 'in_progress') then
    raise exception 'invalid transition' using errcode = 'TK001';
  end if;
  select * into v_current from public.ticket_assignments where ticket_id = v.id and ended_at is null;
  if v_current.personnel_id is distinct from p_expected_personnel_id then
    raise exception 'assignment changed concurrently' using errcode = 'TK004';
  end if;
  if v_current.personnel_id = p_personnel_id then
    raise exception 'already assigned to this person' using errcode = 'TK001';
  end if;
  -- Write (not just lock) the personnel row so a concurrent deactivation conflicts.
  update public.maintenance_personnel set updated_at = pg_catalog.now()
    where id = p_personnel_id and organization_id = v.organization_id
    returning * into v_person;
  if not found or not v_person.is_active or not exists (
    select 1 from public.personnel_building_scopes sc where sc.personnel_id = v_person.id and sc.building_id = v.building_id
  ) or (v_person.kind = 'staff' and not exists (
    select 1 from public.organization_memberships m where m.id = v_person.membership_id and m.status = 'active'
  )) then
    raise exception 'personnel not eligible for this building' using errcode = 'TK003';
  end if;
  if v_current.id is not null then
    update public.ticket_assignments set ended_at = pg_catalog.now(), ended_by = (select auth.uid()), end_reason = 'reassigned'
      where id = v_current.id;
    perform private.write_event(v, 'ticket.assignment_ended', 'internal',
      pg_catalog.jsonb_build_object('personnel_id', v_current.personnel_id, 'reason', 'reassigned'));
  end if;
  insert into public.ticket_assignments (organization_id, ticket_id, personnel_id, assigned_by)
  values (v.organization_id, v.id, v_person.id, (select auth.uid()));
  perform private.write_event(v, 'ticket.assignment_created', 'internal',
    pg_catalog.jsonb_build_object('personnel_id', v_person.id, 'name', v_person.display_name));
  if v.status in ('reported', 'acknowledged', 'reopened') then
    if v.acknowledged_at is null then
      update public.tickets set acknowledged_at = pg_catalog.now() where id = v.id;
    end if;
    perform private.change_status(v, 'assigned');
  end if;
  -- T4 keeps the current status (assigned / in_progress) as approved; see DEC-047.
end; $$;

-- T5 start work: active assignee (technician) or manager of the building.
create function private.ticket_start_work(p_ticket_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets;
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not (private.is_ticket_assignee(v.id, true) or private.can_manage_ticket(v.organization_id, v.building_id)) then
    perform private.refuse_actor(v.id);
  end if;
  if v.status not in ('assigned', 'reopened') then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if not exists (select 1 from public.ticket_assignments where ticket_id = v.id and ended_at is null) then
    raise exception 'no active assignment' using errcode = 'TK001';
  end if;
  perform private.change_status(v, 'in_progress');
end; $$;

-- T6 resolve (note required; stored internally, status change is public).
create function private.ticket_resolve(p_ticket_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets; v_note text := pg_catalog.btrim(p_note);
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not (private.is_ticket_assignee(v.id, true) or private.can_manage_ticket(v.organization_id, v.building_id)) then
    perform private.refuse_actor(v.id);
  end if;
  if v.status not in ('assigned', 'in_progress') then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v_note is null or char_length(v_note) not between 3 and 2000 then raise exception 'resolution note required' using errcode = 'TK005'; end if;
  update public.tickets set resolved_at = pg_catalog.now() where id = v.id;
  perform private.write_event(v, 'ticket.resolved', 'internal', pg_catalog.jsonb_build_object('note', v_note));
  perform private.change_status(v, 'resolved');
end; $$;

-- T11a/T11b cancel (managers; reason required; active assignment explicitly ended).
create function private.ticket_cancel(p_ticket_id uuid, p_reason text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_assignment public.ticket_assignments;
begin
  if v.status not in ('reported', 'acknowledged', 'assigned', 'in_progress', 'reopened') then
    raise exception 'invalid transition' using errcode = 'TK001';
  end if;
  if p_reason is null or p_reason not in ('duplicate', 'invalid', 'spam', 'withdrawn', 'other')
     or (p_reason = 'other' and char_length(coalesce(pg_catalog.btrim(p_note), '')) < 3)
     or char_length(coalesce(p_note, '')) > 1000 then
    raise exception 'cancellation reason required' using errcode = 'TK005';
  end if;
  update public.ticket_assignments set ended_at = pg_catalog.now(), ended_by = (select auth.uid()), end_reason = 'cancelled'
    where ticket_id = v.id and ended_at is null returning * into v_assignment;
  if v_assignment.id is not null then
    perform private.write_event(v, 'ticket.assignment_ended', 'internal',
      pg_catalog.jsonb_build_object('personnel_id', v_assignment.personnel_id, 'reason', 'cancelled'));
  end if;
  update public.tickets set cancelled_at = pg_catalog.now() where id = v.id;
  perform private.write_event(v, 'ticket.cancelled', 'internal',
    pg_catalog.jsonb_build_object('reason', p_reason, 'note', nullif(pg_catalog.btrim(p_note), '')));
  perform private.change_status(v, 'cancelled');
end; $$;

-- Priority (managers only; internal, attributed; guests never set it).
create function private.ticket_set_priority(p_ticket_id uuid, p_priority public.ticket_priority)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id);
begin
  if v.status in ('resolved', 'closed', 'cancelled') then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v.priority = p_priority then return; end if;
  update public.tickets set priority = p_priority where id = v.id;
  perform private.write_event(v, 'ticket.priority_changed', 'internal',
    pg_catalog.jsonb_build_object('from', v.priority, 'to', p_priority));
end; $$;

-- T12a internal note: managers, or the ACTIVE assignee.
create function private.ticket_add_note(p_ticket_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets; v_body text := pg_catalog.btrim(p_body);
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not (private.is_ticket_assignee(v.id, true) or private.can_manage_ticket(v.organization_id, v.building_id)) then
    perform private.refuse_actor(v.id);
  end if;
  if v_body is null or char_length(v_body) not between 1 and 2000 then raise exception 'note required' using errcode = 'TK005'; end if;
  perform private.write_event(v, 'ticket.note_added', 'internal', pg_catalog.jsonb_build_object('body', v_body));
end; $$;

-- T12b propose public update: the ACTIVE assignee (stored internally until published).
create function private.ticket_propose_update(p_ticket_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets; v_body text := pg_catalog.btrim(p_body);
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not private.is_ticket_assignee(v.id, true) then
    perform private.refuse_actor(v.id);
  end if;
  if v_body is null or char_length(v_body) not between 3 and 1000 then raise exception 'update text required' using errcode = 'TK005'; end if;
  perform private.write_event(v, 'ticket.public_update_proposed', 'internal', pg_catalog.jsonb_build_object('body', v_body));
end; $$;

-- T12b publish public update: managers only (optionally from a proposal; both records kept).
create function private.ticket_publish_update(p_ticket_id uuid, p_body text, p_proposal_event_id bigint default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_body text := pg_catalog.btrim(p_body);
begin
  if v_body is null or char_length(v_body) not between 3 and 1000 then raise exception 'update text required' using errcode = 'TK005'; end if;
  if p_proposal_event_id is not null and not exists (
    select 1 from public.ticket_events e where e.id = p_proposal_event_id and e.ticket_id = v.id
      and e.event_type = 'ticket.public_update_proposed'
  ) then
    raise exception 'unknown proposal' using errcode = 'TK005';
  end if;
  perform private.write_event(v, 'ticket.public_update_published', 'public',
    pg_catalog.jsonb_build_object('body', v_body, 'proposal_event_id', p_proposal_event_id));
end; $$;

-- Correction: events are never edited; a manager appends a retraction (reason required).
-- A retracted public update disappears from tracking; the audit trail keeps both records.
create function private.ticket_retract_event(p_ticket_id uuid, p_event_id bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_event public.ticket_events;
begin
  select * into v_event from public.ticket_events where id = p_event_id and ticket_id = v.id;
  if not found or v_event.event_type not in ('ticket.note_added', 'ticket.public_update_published', 'ticket.public_update_proposed') then
    raise exception 'event cannot be retracted' using errcode = 'TK005';
  end if;
  if char_length(coalesce(pg_catalog.btrim(p_reason), '')) not between 3 and 500 then
    raise exception 'reason required' using errcode = 'TK005';
  end if;
  if exists (select 1 from public.ticket_events r where r.ticket_id = v.id and r.event_type = 'ticket.event_retracted'
             and (r.data ->> 'event_id')::bigint = p_event_id) then
    raise exception 'already retracted' using errcode = 'TK001';
  end if;
  perform private.write_event(v, 'ticket.event_retracted',
    case when v_event.visibility = 'public' then 'public'::public.ticket_event_visibility else 'internal' end,
    pg_catalog.jsonb_build_object('event_id', p_event_id, 'reason', pg_catalog.btrim(p_reason)));
end; $$;

-- Reporter contact (managers of the building only; technicians never).
create function private.ticket_reporter_contact(p_ticket_id uuid)
returns table (reporter_name text, reporter_email text, reporter_phone text)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select t.reporter_name, t.reporter_email, t.reporter_phone from public.tickets t
    where t.id = p_ticket_id and private.can_manage_ticket(t.organization_id, t.building_id);
end; $$;

-- Building emergency guidance: organisation admins and the building's assigned managers.
create function private.building_set_emergency(p_building_id uuid, p_message text, p_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.buildings; v_message text := nullif(pg_catalog.btrim(p_message), ''); v_phone text := nullif(pg_catalog.btrim(p_phone), '');
begin
  select * into v from public.buildings where id = p_building_id for update;
  if not found or not private.can_access_building(v.organization_id, v.id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  update public.buildings
    set emergency_message = v_message, emergency_phone = v_phone,
        emergency_updated_at = pg_catalog.now(), emergency_updated_by = (select auth.uid())
    where id = v.id;
end; $$;

-- Location and assignee labels for one ticket: building managers/admins, or the (current or
-- former) assignee. Technicians cannot read buildings/floors/spaces directly (DEC-048).
create function private.ticket_header(p_ticket_id uuid)
returns table (
  building_name text, building_timezone text, floor_label text, space_name text,
  category_label text, assignee_personnel_id uuid, assignee_name text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  return query
    select b.name, b.timezone, f.label, s.name, c.label, a.personnel_id, p.display_name
    from public.tickets t
    join public.buildings b on b.id = t.building_id
    join public.spaces s on s.id = t.space_id
    join public.floors f on f.id = s.floor_id
    join public.issue_categories c on c.id = t.category_id
    left join public.ticket_assignments a on a.ticket_id = t.id and a.ended_at is null
    left join public.maintenance_personnel p on p.id = a.personnel_id
    where t.id = p_ticket_id
      and (private.can_manage_ticket(t.organization_id, t.building_id)
           or t.id in (select private.my_assigned_ticket_ids()));
end; $$;

-- The signed-in user's own assignments in one organisation (active first), bounded.
create function private.my_assignments(p_organization_id uuid, p_include_ended boolean default false)
returns table (
  ticket_id uuid, reference text, status public.ticket_status, priority public.ticket_priority,
  category_label text, building_name text, building_timezone text, floor_label text, space_name text,
  assigned_at timestamptz, ended_at timestamptz, last_activity_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare v_personnel uuid := private.my_personnel_id(p_organization_id);
begin
  if v_personnel is null then return; end if;
  return query
    select t.id, t.reference, t.status, t.priority, c.label, b.name, b.timezone, f.label, s.name,
           a.assigned_at, a.ended_at, t.last_activity_at
    from public.ticket_assignments a
    join public.tickets t on t.id = a.ticket_id
    join public.buildings b on b.id = t.building_id
    join public.spaces s on s.id = t.space_id
    join public.floors f on f.id = s.floor_id
    join public.issue_categories c on c.id = t.category_id
    where a.organization_id = p_organization_id and a.personnel_id = v_personnel
      and (p_include_ended or a.ended_at is null)
    order by (a.ended_at is null) desc,
             case t.priority when 'urgent' then 0 when 'high' then 1 when 'normal' then 2 else 3 end,
             a.assigned_at desc
    limit 200;
end; $$;

-- Public wrappers (SECURITY INVOKER; the private functions decide).
create function public.ticket_header(p_ticket_id uuid) returns table (building_name text, building_timezone text, floor_label text, space_name text, category_label text, assignee_personnel_id uuid, assignee_name text) language sql stable security invoker set search_path = '' as $$ select * from private.ticket_header(p_ticket_id); $$;
create function public.my_assignments(p_organization_id uuid, p_include_ended boolean default false) returns table (ticket_id uuid, reference text, status public.ticket_status, priority public.ticket_priority, category_label text, building_name text, building_timezone text, floor_label text, space_name text, assigned_at timestamptz, ended_at timestamptz, last_activity_at timestamptz) language sql stable security invoker set search_path = '' as $$ select * from private.my_assignments(p_organization_id, p_include_ended); $$;
create function public.ticket_acknowledge(p_ticket_id uuid) returns void language sql security invoker set search_path = '' as $$ select private.ticket_acknowledge(p_ticket_id); $$;
create function public.ticket_assign(p_ticket_id uuid, p_personnel_id uuid, p_expected_personnel_id uuid default null) returns void language sql security invoker set search_path = '' as $$ select private.ticket_assign(p_ticket_id, p_personnel_id, p_expected_personnel_id); $$;
create function public.ticket_start_work(p_ticket_id uuid) returns void language sql security invoker set search_path = '' as $$ select private.ticket_start_work(p_ticket_id); $$;
create function public.ticket_resolve(p_ticket_id uuid, p_note text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_resolve(p_ticket_id, p_note); $$;
create function public.ticket_cancel(p_ticket_id uuid, p_reason text, p_note text default null) returns void language sql security invoker set search_path = '' as $$ select private.ticket_cancel(p_ticket_id, p_reason, p_note); $$;
create function public.ticket_set_priority(p_ticket_id uuid, p_priority public.ticket_priority) returns void language sql security invoker set search_path = '' as $$ select private.ticket_set_priority(p_ticket_id, p_priority); $$;
create function public.ticket_add_note(p_ticket_id uuid, p_body text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_add_note(p_ticket_id, p_body); $$;
create function public.ticket_propose_update(p_ticket_id uuid, p_body text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_propose_update(p_ticket_id, p_body); $$;
create function public.ticket_publish_update(p_ticket_id uuid, p_body text, p_proposal_event_id bigint default null) returns void language sql security invoker set search_path = '' as $$ select private.ticket_publish_update(p_ticket_id, p_body, p_proposal_event_id); $$;
create function public.ticket_retract_event(p_ticket_id uuid, p_event_id bigint, p_reason text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_retract_event(p_ticket_id, p_event_id, p_reason); $$;
create function public.ticket_reporter_contact(p_ticket_id uuid) returns table (reporter_name text, reporter_email text, reporter_phone text) language sql stable security invoker set search_path = '' as $$ select * from private.ticket_reporter_contact(p_ticket_id); $$;
create function public.building_set_emergency(p_building_id uuid, p_message text, p_phone text) returns void language sql security invoker set search_path = '' as $$ select private.building_set_emergency(p_building_id, p_message, p_phone); $$;

-- Privileges: internal helpers are not callable by anyone; operations by `authenticated` only.
revoke execute on function private.maintenance_personnel_validate() from public, anon, authenticated;
revoke execute on function private.maintenance_personnel_guard_deactivation() from public, anon, authenticated;
revoke execute on function private.lock_ticket_for_manager(uuid) from public, anon, authenticated;
revoke execute on function private.write_event(public.tickets, text, public.ticket_event_visibility, jsonb) from public, anon, authenticated;
revoke execute on function private.change_status(public.tickets, public.ticket_status) from public, anon, authenticated;
revoke execute on function private.refuse_actor(uuid) from public, anon, authenticated;
revoke execute on all functions in schema public from public, anon;
do $$
declare f text;
begin
  foreach f in array array[
    'private.my_personnel_id(uuid)', 'private.is_ticket_assignee(uuid, boolean)', 'private.can_manage_ticket(uuid, uuid)',
    'private.my_assigned_ticket_ids()', 'private.ticket_header(uuid)', 'private.my_assignments(uuid, boolean)',
    'public.ticket_header(uuid)', 'public.my_assignments(uuid, boolean)',
    'private.ticket_acknowledge(uuid)', 'private.ticket_assign(uuid, uuid, uuid)', 'private.ticket_start_work(uuid)',
    'private.ticket_resolve(uuid, text)', 'private.ticket_cancel(uuid, text, text)',
    'private.ticket_set_priority(uuid, public.ticket_priority)', 'private.ticket_add_note(uuid, text)',
    'private.ticket_propose_update(uuid, text)', 'private.ticket_publish_update(uuid, text, bigint)',
    'private.ticket_retract_event(uuid, bigint, text)', 'private.ticket_reporter_contact(uuid)',
    'private.building_set_emergency(uuid, text, text)',
    'public.ticket_acknowledge(uuid)', 'public.ticket_assign(uuid, uuid, uuid)', 'public.ticket_start_work(uuid)',
    'public.ticket_resolve(uuid, text)', 'public.ticket_cancel(uuid, text, text)',
    'public.ticket_set_priority(uuid, public.ticket_priority)', 'public.ticket_add_note(uuid, text)',
    'public.ticket_propose_update(uuid, text)', 'public.ticket_publish_update(uuid, text, bigint)',
    'public.ticket_retract_event(uuid, bigint, text)', 'public.ticket_reporter_contact(uuid)',
    'public.building_set_emergency(uuid, text, text)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

-- ===========================================================================
-- 9. Public projections for guests: emergency guidance and published updates
-- ===========================================================================
drop function intake.resolve_location(bytea);
create function intake.resolve_location(p_location_token_hash bytea)
returns table (
  availability text,
  building_name text,
  location_label text,
  categories jsonb,
  emergency_message text,
  emergency_phone text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_token public.location_tokens;
  v_space public.spaces;
begin
  if p_location_token_hash is null or octet_length(p_location_token_hash) <> 32 then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb, null::text, null::text;
    return;
  end if;
  select * into v_token from public.location_tokens t where t.token_hash = p_location_token_hash and t.status = 'active';
  if not found then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb, null::text, null::text;
    return;
  end if;
  select * into v_space from public.spaces s where s.id = v_token.space_id;
  if not v_space.is_reportable then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb, null::text, null::text;
    return;
  end if;
  return query
    select 'available'::text, b.name, coalesce(v_token.public_label, f.label || ' · ' || v_space.name),
      coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label) order by c.sort_order, c.label)
                from public.issue_categories c where c.organization_id = v_token.organization_id and c.is_active), '[]'::jsonb),
      b.emergency_message, b.emergency_phone
    from public.buildings b join public.floors f on f.id = v_space.floor_id
    where b.id = v_token.building_id;
end;
$$;

drop function intake.track(bytea);
create function intake.track(p_tracking_token_hash bytea)
returns table (
  reference text,
  location_label text,
  category_label text,
  status text,
  reported_at timestamptz,
  events jsonb  -- [{type, at, to?, body?}] public only; retracted updates removed; no actors or notes
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_ticket_id uuid;
begin
  if p_tracking_token_hash is null or octet_length(p_tracking_token_hash) <> 32 then return; end if;
  select t.ticket_id into v_ticket_id from public.tracking_tokens t
    where t.token_hash = p_tracking_token_hash and t.revoked_at is null and (t.expires_at is null or t.expires_at > pg_catalog.now());
  if not found then return; end if;
  return query
    select k.reference, coalesce(lt.public_label, f.label || ' · ' || s.name), c.label, k.status::text, k.created_at,
      coalesce((
        select pg_catalog.jsonb_agg(
                 pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
                   'type', e.event_type, 'at', e.created_at,
                   'to', case when e.event_type = 'ticket.status_changed' then e.data ->> 'to' end,
                   'body', case when e.event_type = 'ticket.public_update_published' then e.data ->> 'body' end))
                 order by e.id)
        from public.ticket_events e
        where e.ticket_id = k.id and e.organization_id = k.organization_id and e.visibility = 'public'
          and e.event_type in ('ticket.reported', 'ticket.status_changed', 'ticket.public_update_published')
          and not exists (select 1 from public.ticket_events r where r.ticket_id = k.id and r.event_type = 'ticket.event_retracted'
                          and (r.data ->> 'event_id')::bigint = e.id)
      ), '[]'::jsonb)
    from public.tickets k
    join public.spaces s on s.id = k.space_id
    join public.floors f on f.id = s.floor_id
    join public.issue_categories c on c.id = k.category_id
    left join public.location_tokens lt on lt.id = k.location_token_id
    where k.id = v_ticket_id;
end;
$$;

revoke execute on all functions in schema intake from public, anon, authenticated, intake_gateway;
grant execute on function intake.resolve_location(bytea) to intake_gateway;
grant execute on function intake.submit_report(bytea, bytea, uuid, bytea, text, text, text, text, text, bytea[], text[], integer[], integer[]) to intake_gateway;
grant execute on function intake.track(bytea) to intake_gateway;
