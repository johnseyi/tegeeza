-- GEN-014: request-key reuse in incident publication.
--
-- private.incident_publish_update replayed on (incident_id, idempotency_key) regardless of the
-- stored event type, so a key already used by ANOTHER incident action (e.g. the bulk
-- acknowledgment) returned a silent no-op "success" with a meaningless count, and the occupant
-- update was never published. Same correction as 20261213100000_incident_bulk_acknowledge.sql:
-- a key already used by another incident action is refused (TK005).
--
-- Everything else is unchanged: authorisation (lock_incident_for_manager first: lock + building
-- access, 42501), the incident lock serialising concurrent requests, the unique
-- (incident_id, idempotency_key) constraint as backstop, the same-type retry returning the
-- original recipient count and writing nothing, one public update (and its notification) per
-- active linked ticket, closed/cancelled tickets skipped, the incident audit event holding the
-- body and the count only. CREATE OR REPLACE keeps the existing EXECUTE grants; they are
-- restated below for clarity.

create or replace function private.incident_publish_update(p_incident_id uuid, p_body text, p_key uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v public.incidents := private.lock_incident_for_manager(p_incident_id);
  v_body text := pg_catalog.btrim(p_body);
  v_event bigint; v_count integer := 0; v_type text; v_data jsonb; t public.tickets; r record;
begin
  if p_key is null then raise exception 'idempotency key required' using errcode = 'TK005'; end if;
  -- Idempotent retry: same key on this incident for the same action → the original count, nothing written.
  select e.event_type, e.data into v_type, v_data from public.incident_events e
   where e.idempotency_key = p_key and e.incident_id = v.id;
  if found then
    -- A key already used by another incident action is an input error, never a silent no-op.
    -- The type is checked before reading the stored count, so no other event's data is parsed.
    if v_type <> 'incident.update_published' then
      raise exception 'this request key was already used for another action' using errcode = 'TK005';
    end if;
    v_count := (v_data ->> 'recipients')::int;
    return v_count;
  end if;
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

revoke execute on function private.incident_publish_update(uuid, text, uuid) from public, anon;
grant execute on function private.incident_publish_update(uuid, text, uuid) to authenticated;
