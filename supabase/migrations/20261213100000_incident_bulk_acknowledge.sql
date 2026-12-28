-- GEN-013C (1): explicit, manager-controlled bulk acknowledgment of linked reports on a shared
-- incident. Additive. Linking itself still changes nothing.
--
-- * Preview (read-only): each ACTIVE linked report, eligible (status 'reported') or skipped with a
--   reason code.
-- * Execute: the selected ids, an idempotency key. Locks the incident (authorisation exactly as
--   every incident operation: private.lock_incident_for_manager → can_access_building), then each
--   selected ticket in id order (the same lock order as every other incident operation, so no
--   deadlocks). Each ticket is re-checked UNDER ITS LOCK; anything that changed meanwhile is
--   skipped with a reason, never failed or forced. Eligible tickets go through the EXISTING T2
--   transition, private.ticket_acknowledge, so the rules, ticket_events and (via the existing
--   ticket_events trigger) notification outbox rows are exactly those of a single acknowledgment.
--   Nothing else changes: no assignment, no resolution, no closure, no status beyond
--   'acknowledged'; closed and cancelled reports are never touched.
-- * One incident_events row ('incident.reports_acknowledged') summarises the outcome with ticket
--   ids and reason codes only (no descriptions, reporters, tenants or contact data). It carries the
--   idempotency key (unique per incident): repeating the request returns the stored result and
--   writes nothing. Concurrent repeats serialise on the incident row lock.
--
-- Reason codes: not_linked (same building, not actively linked: never linked, or unlinked),
-- other_building (any id outside this incident's organisation and building, including unknown
-- ids; reported without reference or id so nothing about it is revealed or recorded), closed,
-- cancelled, already_acknowledged (acknowledged or any later state, including reopened).
-- Errors as DEC-046: 42501 not permitted, TK001 invalid (closed incident), TK005 input.

create function private.incident_acknowledgment_preview(p_incident_id uuid)
returns table (ticket_id uuid, reference text, status text, eligible boolean, reason text)
language plpgsql stable security definer set search_path = '' as $$
declare v public.incidents;
begin
  select * into v from public.incidents where id = p_incident_id;
  if not found or not private.can_access_building(v.organization_id, v.building_id) then return; end if;
  return query
    select t.id, t.reference, t.status::text, t.status = 'reported',
      case when t.status = 'reported' then null
           when t.status = 'closed' then 'closed'
           when t.status = 'cancelled' then 'cancelled'
           else 'already_acknowledged' end
    from public.incident_tickets l join public.tickets t on t.id = l.ticket_id
    where l.incident_id = v.id and l.unlinked_at is null
      and t.organization_id = v.organization_id and t.building_id = v.building_id
    order by t.reference;
end; $$;

create function private.incident_acknowledge(p_incident_id uuid, p_ticket_ids uuid[], p_key uuid)
returns table (ticket_id uuid, reference text, outcome text, reason text)
language plpgsql security definer set search_path = '' as $$
declare
  v public.incidents := private.lock_incident_for_manager(p_incident_id);
  t public.tickets;
  v_tid uuid;
  v_data jsonb;
  v_reason text;
  v_acknowledged jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_other integer := 0;
  v_type text;
  r record;
begin
  if p_key is null then raise exception 'idempotency key required' using errcode = 'TK005'; end if;

  -- Idempotent retry: same key on this incident → the original result, nothing written.
  select e.event_type, e.data into v_type, v_data from public.incident_events e
   where e.incident_id = v.id and e.idempotency_key = p_key;
  if found then
    -- A key already used by another incident action is an input error, never a silent no-op.
    if v_type <> 'incident.reports_acknowledged' then
      raise exception 'this request key was already used for another action' using errcode = 'TK005';
    end if;
    for r in
      select (a #>> '{}')::uuid as tid, 'acknowledged'::text as o, null::text as why from pg_catalog.jsonb_array_elements(v_data -> 'acknowledged') a
      union all
      select (s ->> 0)::uuid, 'skipped', s ->> 1 from pg_catalog.jsonb_array_elements(v_data -> 'skipped') s
    loop
      ticket_id := r.tid; outcome := r.o; reason := r.why;
      select x.reference into reference from public.tickets x
       where x.id = r.tid and x.organization_id = v.organization_id and x.building_id = v.building_id;
      return next;
    end loop;
    for i in 1 .. coalesce((v_data ->> 'other_building')::integer, 0) loop
      ticket_id := null; reference := null; outcome := 'skipped'; reason := 'other_building'; return next;
    end loop;
    return;
  end if;

  if v.status = 'closed' then raise exception 'incident is closed' using errcode = 'TK001'; end if;
  if p_ticket_ids is null or cardinality(p_ticket_ids) = 0 or cardinality(p_ticket_ids) > 50 then
    raise exception 'select 1 to 50 reports' using errcode = 'TK005';
  end if;

  for v_tid in select distinct u from unnest(p_ticket_ids) u where u is not null order by 1 loop
    -- Never lock, read back or record anything about a ticket outside this incident's
    -- organisation and building (as incident_resolve, GEN-011 §2).
    if not exists (select 1 from public.tickets x where x.id = v_tid
                    and x.organization_id = v.organization_id and x.building_id = v.building_id) then
      v_other := v_other + 1;
      ticket_id := null; reference := null; outcome := 'skipped'; reason := 'other_building'; return next;
      continue;
    end if;
    select * into t from public.tickets x where x.id = v_tid for update;
    if not exists (select 1 from public.incident_tickets l
                    where l.incident_id = v.id and l.ticket_id = t.id and l.unlinked_at is null) then
      v_reason := 'not_linked';
    elsif t.status = 'reported' then
      v_reason := null;
    elsif t.status = 'closed' then
      v_reason := 'closed';
    elsif t.status = 'cancelled' then
      v_reason := 'cancelled';
    else
      v_reason := 'already_acknowledged';
    end if;
    ticket_id := t.id; reference := t.reference;
    if v_reason is null then
      -- The existing T2 transition (re-locks the same row and re-checks permission and state).
      perform private.ticket_acknowledge(t.id);
      v_acknowledged := v_acknowledged || pg_catalog.to_jsonb(t.id);
      outcome := 'acknowledged'; reason := null;
    else
      v_skipped := v_skipped || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_array(t.id, v_reason));
      outcome := 'skipped'; reason := v_reason;
    end if;
    return next;
  end loop;

  perform private.incident_event(v, 'incident.reports_acknowledged', pg_catalog.jsonb_build_object(
    'acknowledged_count', pg_catalog.jsonb_array_length(v_acknowledged),
    'skipped_count', pg_catalog.jsonb_array_length(v_skipped) + v_other,
    'acknowledged', v_acknowledged, 'skipped', v_skipped, 'other_building', v_other), p_key);
end; $$;

-- Public wrappers (SECURITY INVOKER; the private functions decide), as every incident operation.
create function public.incident_acknowledgment_preview(p_incident_id uuid)
returns table (ticket_id uuid, reference text, status text, eligible boolean, reason text)
language sql stable security invoker set search_path = '' as $$
  select * from private.incident_acknowledgment_preview(p_incident_id);
$$;
create function public.incident_acknowledge(p_incident_id uuid, p_ticket_ids uuid[], p_key uuid)
returns table (ticket_id uuid, reference text, outcome text, reason text)
language sql security invoker set search_path = '' as $$
  select * from private.incident_acknowledge(p_incident_id, p_ticket_ids, p_key);
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'private.incident_acknowledgment_preview(uuid)', 'private.incident_acknowledge(uuid, uuid[], uuid)',
    'public.incident_acknowledgment_preview(uuid)', 'public.incident_acknowledge(uuid, uuid[], uuid)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
