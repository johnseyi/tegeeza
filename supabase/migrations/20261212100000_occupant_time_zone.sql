-- GEN-012 §2 (approved): occupant-facing tracking times in the building's IANA time zone.
--
-- The guest tracking projection gains ONE column: the building's configured time zone (e.g.
-- Africa/Kampala). Timestamps stay timestamptz (UTC in storage); only display changes. No
-- organisation, tenant or building identifier is added. private.public_projection (shared with
-- the tenant view, which already formats in the building's zone) is unchanged.

drop function intake.track(bytea);
create function intake.track(p_tracking_token_hash bytea)
returns table (
  reference text, location_label text, category_label text, status text, closure_type text,
  reported_at timestamptz, reopen_pending boolean, events jsonb, time_zone text
)
language plpgsql stable security definer set search_path = '' as $$
declare v_ticket uuid; v_time_zone text;
begin
  select tt.ticket_id into v_ticket from private.tracking_ticket(p_tracking_token_hash) tt;
  if v_ticket is null then return; end if;
  select b.timezone into v_time_zone
    from public.tickets k
    join public.buildings b on b.id = k.building_id and b.organization_id = k.organization_id
   where k.id = v_ticket;
  return query select p.reference, p.location_label, p.category_label, p.status, p.closure_type,
                      p.reported_at, p.reopen_pending, p.events, v_time_zone
                 from private.public_projection(v_ticket) p;
end; $$;

-- Same privileges as before: the intake gateway only.
revoke execute on function intake.track(bytea) from public, anon, authenticated;
grant execute on function intake.track(bytea) to intake_gateway;
