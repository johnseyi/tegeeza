-- FIELD-001 G1 to G3 (approved): field operations regardless of account, phone or employer.
--
-- G1. Classification independent of account. `maintenance_personnel.kind` is the RELATIONSHIP
--     (staff = internal, contractor = external); whether the person signs in is simply whether a
--     membership is linked. Internal people without an account (basic phone, no phone, a team
--     contact) and external people with or without an account are all one record type. No new
--     table, no new enum value, no parallel model. Existing rows are unchanged.
--     Validation, assignment eligibility and notification routing now key on the LINKED ACCOUNT,
--     not on the relationship: an account (when present) must be an active technician or building
--     manager membership; people without an account are notified by email only when an email is
--     on record, otherwise nothing is queued (and nothing claims a notification was sent).
-- G2. Optional coordination records by a manager: instructions given, work accepted, progress
--     reported; channel phone / in person / other. Internal events only. They add no state, are
--     never required, and never block progress.
-- G3. On-behalf attribution. A manager recording progress that the assignee reported (start of
--     work, resolution, note) names the assignment and the channel. actor_user_id stays the
--     authenticated manager; the event additionally stores the assignment, the person and a
--     snapshot of their name and relationship, so history stays accurate after later changes.
--
-- Concurrency: every assignee-related record names the assignment it refers to (the assignment
-- row id is its version: reassignment ends that row and creates a new one). The ticket row is
-- locked first, exactly as ticket_assign does, so a concurrent reassignment either completes
-- before (the named assignment is no longer active: TK004) or waits.
--
-- Function signatures change for start/resolve/note: the old signatures are DROPPED (no
-- overload that bypasses validation or makes RPC resolution ambiguous). New parameters are
-- optional with defaults, so existing named-argument callers keep working.
-- Public/internal boundaries, permissions, RLS and occupant tracking are unchanged.

-- ---------------------------------------------------------------------------- G1
alter table public.maintenance_personnel drop constraint personnel_kind_matches_account;
comment on column public.maintenance_personnel.kind is
  'Relationship to the organisation: staff = internal, contractor = external. Independent of whether the person has an account (membership_id).';
comment on column public.maintenance_personnel.membership_id is
  'Linked account, if the person signs in. Optional for internal and external personnel alike.';

create or replace function private.maintenance_personnel_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null and not private.is_org_admin(new.organization_id) then
    return new; -- RLS rejects; do not disclose membership details
  end if;
  if new.membership_id is not null and not exists (
    select 1 from public.organization_memberships m
    where m.id = new.membership_id and m.organization_id = new.organization_id
      and m.status = 'active' and m.role in ('technician', 'building_manager')
  ) then
    raise exception 'a linked account must be an active technician or building manager account' using errcode = 'TK003';
  end if;
  return new;
end;
$$;

create or replace function private.ticket_assign(p_ticket_id uuid, p_personnel_id uuid, p_expected_personnel_id uuid default null)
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
  ) or (v_person.membership_id is not null and not exists (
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
    pg_catalog.jsonb_build_object('personnel_id', v_person.id, 'name', v_person.display_name,
      'relationship', case v_person.kind when 'staff' then 'internal' else 'external' end,
      'has_account', v_person.membership_id is not null));
  if v.status in ('reported', 'acknowledged', 'reopened') then
    if v.acknowledged_at is null then
      update public.tickets set acknowledged_at = pg_catalog.now() where id = v.id;
    end if;
    perform private.change_status(v, 'assigned');
  end if;
end; $$;

-- Notification routing keyed on the linked account (identical to M4 otherwise).
create or replace function private.notify_for_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  t public.tickets;
  v_type text;
  v_managers boolean := false;
  v_assignee boolean := false;
  v_occupant boolean := false;
  r record;
begin
  v_type := case new.event_type
    when 'ticket.reported' then 'report_submitted'
    when 'ticket.assignment_created' then 'assignment_created'
    when 'ticket.public_update_published' then 'public_update'
    when 'ticket.resolved' then 'resolution_recorded'
    when 'ticket.resolution_rejected' then 'resolution_rejected'
    when 'ticket.reopen_requested' then 'reopen_requested'
    when 'ticket.reopened' then 'reopen_approved'
    when 'ticket.reopen_request_declined' then 'reopen_declined'
    when 'ticket.closed' then case when new.data ->> 'closure_type' = 'management_reviewed' then 'management_closure' end
  end;
  if v_type is null then return new; end if;
  select * into t from public.tickets where id = new.ticket_id;

  v_managers := v_type in ('report_submitted', 'resolution_rejected', 'reopen_requested');
  v_assignee := v_type in ('assignment_created', 'resolution_rejected', 'reopen_approved');
  v_occupant := v_type in ('public_update', 'resolution_recorded', 'reopen_approved', 'reopen_declined', 'management_closure');

  if v_managers then
    for r in
      select distinct m.user_id from public.organization_memberships m
      join public.building_assignments ba on ba.membership_id = m.id and ba.organization_id = m.organization_id
      where m.organization_id = t.organization_id and m.status = 'active' and m.role = 'building_manager' and ba.building_id = t.building_id
    loop
      perform private.enqueue_notification(t, new.id, v_type, 'manager', r.user_id);
    end loop;
    if not found then
      for r in select m.user_id from public.organization_memberships m
               where m.organization_id = t.organization_id and m.status = 'active' and m.role = 'org_admin'
      loop
        perform private.enqueue_notification(t, new.id, v_type, 'manager', r.user_id);
      end loop;
    end if;
  end if;

  if v_assignee then
    for r in
      select p.id as personnel_id, p.membership_id, p.email, m.user_id
      from public.ticket_assignments a
      join public.maintenance_personnel p on p.id = a.personnel_id
      left join public.organization_memberships m on m.id = p.membership_id and m.status = 'active'
      where a.ticket_id = t.id and a.ended_at is null and p.is_active
    loop
      if r.user_id is not null then
        -- Signs in: notified at the account's address.
        perform private.enqueue_notification(t, new.id, v_type, 'assignee', r.user_id);
      elsif r.membership_id is null and r.email is not null then
        -- No account (internal or external): notified at the contact email on record
        -- (recipient kind 'contractor' = "personnel contact without an account").
        perform private.enqueue_notification(t, new.id, v_type, 'contractor', null, r.personnel_id);
      end if;
      -- Otherwise (no account and no email): nothing is queued, so nothing claims delivery.
    end loop;
  end if;

  if v_occupant then
    if t.reporter_email is not null then
      perform private.enqueue_notification(t, new.id, v_type, 'reporter');
    end if;
    if t.tenant_company_id_at_report is not null then
      for r in select m.user_id from public.organization_memberships m
               where m.organization_id = t.organization_id and m.status = 'active' and m.role = 'tenant_rep'
                 and m.tenant_company_id = t.tenant_company_id_at_report
      loop
        perform private.enqueue_notification(t, new.id, v_type, 'tenant_rep', r.user_id);
      end loop;
    end if;
  end if;
  return new;
end; $$;

-- ---------------------------------------------------------------------------- G2 / G3 helpers
-- The ACTIVE assignment named by the caller, for a ticket the caller already locked. Raises
-- TK004 if it is no longer the active assignment (concurrent reassignment or cancellation).
create function private.named_active_assignment(p_ticket public.tickets, p_assignment_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_a public.ticket_assignments; v_p public.maintenance_personnel;
begin
  select * into v_a from public.ticket_assignments
    where id = p_assignment_id and ticket_id = p_ticket.id and organization_id = p_ticket.organization_id and ended_at is null;
  if not found then
    raise exception 'assignment changed concurrently' using errcode = 'TK004';
  end if;
  select * into v_p from public.maintenance_personnel where id = v_a.personnel_id and organization_id = p_ticket.organization_id;
  return pg_catalog.jsonb_build_object(
    'assignment_id', v_a.id,
    'personnel_id', v_p.id,
    'name', v_p.display_name,
    'relationship', case v_p.kind when 'staff' then 'internal' else 'external' end,
    'has_account', v_p.membership_id is not null);
end; $$;

-- On-behalf block for a manager recording what the assignee reported. Null when not on behalf.
create function private.on_behalf(p_ticket public.tickets, p_assignment_id uuid, p_channel text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_assignment_id is null then
    if p_channel is not null then
      raise exception 'a channel is only recorded with the assignment it refers to' using errcode = 'TK005';
    end if;
    return null;
  end if;
  if not private.can_manage_ticket(p_ticket.organization_id, p_ticket.building_id) then
    raise exception 'only a manager records on behalf of an assignee' using errcode = '42501';
  end if;
  if private.is_ticket_assignee(p_ticket.id, true) then
    raise exception 'the assignee records their own work directly' using errcode = 'TK005';
  end if;
  if p_channel is null or p_channel not in ('phone', 'in_person', 'other') then
    raise exception 'channel must be phone, in_person or other' using errcode = 'TK005';
  end if;
  return private.named_active_assignment(p_ticket, p_assignment_id) || pg_catalog.jsonb_build_object('channel', p_channel);
end; $$;

-- ---------------------------------------------------------------------------- G2
create function private.ticket_record_coordination(
  p_ticket_id uuid, p_assignment_id uuid, p_kind text, p_channel text, p_note text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v public.tickets := private.lock_ticket_for_manager(p_ticket_id);
  v_note text := nullif(pg_catalog.btrim(coalesce(p_note, '')), '');
  v_who jsonb;
begin
  if p_kind is null or p_kind not in ('instructions_given', 'work_accepted', 'progress_reported') then
    raise exception 'kind must be instructions_given, work_accepted or progress_reported' using errcode = 'TK005';
  end if;
  if p_channel is null or p_channel not in ('phone', 'in_person', 'other') then
    raise exception 'channel must be phone, in_person or other' using errcode = 'TK005';
  end if;
  if v_note is not null and char_length(v_note) > 1000 then
    raise exception 'note too long' using errcode = 'TK005';
  end if;
  if v.status not in ('assigned', 'in_progress') then
    raise exception 'invalid transition' using errcode = 'TK001';
  end if;
  v_who := private.named_active_assignment(v, p_assignment_id);
  return private.write_event(v, 'ticket.coordination_recorded', 'internal',
    pg_catalog.jsonb_build_object('kind', p_kind, 'channel', p_channel, 'assignee', v_who)
      || case when v_note is null then '{}'::jsonb else pg_catalog.jsonb_build_object('note', v_note) end);
end; $$;

-- ---------------------------------------------------------------------------- G3
drop function public.ticket_start_work(uuid);
drop function public.ticket_resolve(uuid, text);
drop function public.ticket_add_note(uuid, text);
drop function private.ticket_start_work(uuid);
drop function private.ticket_resolve(uuid, text);
drop function private.ticket_add_note(uuid, text);

create function private.ticket_start_work(p_ticket_id uuid, p_on_behalf_assignment_id uuid default null, p_channel text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets; v_behalf jsonb;
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not (private.is_ticket_assignee(v.id, true) or private.can_manage_ticket(v.organization_id, v.building_id)) then
    perform private.refuse_actor(v.id);
  end if;
  if v.status not in ('assigned', 'reopened') then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if not exists (select 1 from public.ticket_assignments where ticket_id = v.id and ended_at is null) then
    raise exception 'no active assignment' using errcode = 'TK001';
  end if;
  v_behalf := private.on_behalf(v, p_on_behalf_assignment_id, p_channel);
  perform private.change_status(v, 'in_progress');
  if v_behalf is not null then
    -- The status change is public and carries no names; the source is recorded internally.
    perform private.write_event(v, 'ticket.coordination_recorded', 'internal',
      pg_catalog.jsonb_build_object('kind', 'progress_reported', 'channel', v_behalf ->> 'channel',
        'action', 'work_started', 'assignee', v_behalf - 'channel'));
  end if;
end; $$;

create function private.ticket_resolve(p_ticket_id uuid, p_note text, p_on_behalf_assignment_id uuid default null, p_channel text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets; v_note text := pg_catalog.btrim(p_note); v_behalf jsonb;
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not (private.is_ticket_assignee(v.id, true) or private.can_manage_ticket(v.organization_id, v.building_id)) then
    perform private.refuse_actor(v.id);
  end if;
  if v.status not in ('assigned', 'in_progress') then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v_note is null or char_length(v_note) not between 3 and 2000 then raise exception 'resolution note required' using errcode = 'TK005'; end if;
  v_behalf := private.on_behalf(v, p_on_behalf_assignment_id, p_channel);
  update public.tickets set resolved_at = pg_catalog.now() where id = v.id;
  perform private.write_event(v, 'ticket.resolved', 'internal',
    pg_catalog.jsonb_build_object('note', v_note)
      || case when v_behalf is null then '{}'::jsonb else pg_catalog.jsonb_build_object('on_behalf', v_behalf) end);
  perform private.change_status(v, 'resolved');
end; $$;

create function private.ticket_add_note(p_ticket_id uuid, p_body text, p_on_behalf_assignment_id uuid default null, p_channel text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets; v_body text := pg_catalog.btrim(p_body); v_behalf jsonb;
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found or not (private.is_ticket_assignee(v.id, true) or private.can_manage_ticket(v.organization_id, v.building_id)) then
    perform private.refuse_actor(v.id);
  end if;
  if v_body is null or char_length(v_body) not between 1 and 2000 then raise exception 'note required' using errcode = 'TK005'; end if;
  v_behalf := private.on_behalf(v, p_on_behalf_assignment_id, p_channel);
  perform private.write_event(v, 'ticket.note_added', 'internal',
    pg_catalog.jsonb_build_object('body', v_body)
      || case when v_behalf is null then '{}'::jsonb else pg_catalog.jsonb_build_object('on_behalf', v_behalf) end);
end; $$;

create function public.ticket_start_work(p_ticket_id uuid, p_on_behalf_assignment_id uuid default null, p_channel text default null)
returns void language sql security invoker set search_path = '' as $$
  select private.ticket_start_work(p_ticket_id, p_on_behalf_assignment_id, p_channel); $$;
create function public.ticket_resolve(p_ticket_id uuid, p_note text, p_on_behalf_assignment_id uuid default null, p_channel text default null)
returns void language sql security invoker set search_path = '' as $$
  select private.ticket_resolve(p_ticket_id, p_note, p_on_behalf_assignment_id, p_channel); $$;
create function public.ticket_add_note(p_ticket_id uuid, p_body text, p_on_behalf_assignment_id uuid default null, p_channel text default null)
returns void language sql security invoker set search_path = '' as $$
  select private.ticket_add_note(p_ticket_id, p_body, p_on_behalf_assignment_id, p_channel); $$;
create function public.ticket_record_coordination(
  p_ticket_id uuid, p_assignment_id uuid, p_kind text, p_channel text, p_note text default null)
returns bigint language sql security invoker set search_path = '' as $$
  select private.ticket_record_coordination(p_ticket_id, p_assignment_id, p_kind, p_channel, p_note); $$;

-- Privileges: internal helpers callable by nobody; operations by `authenticated` only.
revoke execute on function private.named_active_assignment(public.tickets, uuid) from public, anon, authenticated;
revoke execute on function private.on_behalf(public.tickets, uuid, text) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'private.ticket_start_work(uuid, uuid, text)', 'private.ticket_resolve(uuid, text, uuid, text)',
    'private.ticket_add_note(uuid, text, uuid, text)', 'private.ticket_record_coordination(uuid, uuid, text, text, text)',
    'public.ticket_start_work(uuid, uuid, text)', 'public.ticket_resolve(uuid, text, uuid, text)',
    'public.ticket_add_note(uuid, text, uuid, text)', 'public.ticket_record_coordination(uuid, uuid, text, text, text)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
