-- TRACKING-001: tracking links carry their credential in the URL fragment (never in a request
-- path). The browser posts it to POST /t/open, which validates it through this function before
-- the existing cookie + handle exchange (DEC-049 unchanged after that point).
--
-- intake.open_tracking(token_hash, source_hash) → 'ok' | 'invalid' | 'rate_limited'
--   * 'ok' whenever the credential is valid (not revoked, not expired): a valid link is never
--     blocked, so a shared connection (a building's Wi-Fi, a carrier NAT) can't lock occupants out;
--   * failed attempts are counted per source in the new 'tracking_open' bucket (20 per hour);
--     beyond that, failures answer 'rate_limited' instead of 'invalid'.
-- Raw credentials never reach the database: only SHA-256 hashes (as for intake.track).

alter table intake.rate_limit_policies drop constraint rate_limit_policies_scope_check;
alter table intake.rate_limit_policies add constraint rate_limit_policies_scope_check
  check (scope in ('location', 'source', 'source_location', 'organization', 'tracking_action', 'tracking_open'));
insert into intake.rate_limit_policies (scope, max_hits, window_length) values ('tracking_open', 20, interval '1 hour');

create function intake.open_tracking(p_tracking_token_hash bytea, p_source_hash bytea)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_source_hash is null or octet_length(p_source_hash) <> 32 then
    raise exception 'invalid source' using errcode = '22023';
  end if;
  if exists (select 1 from private.tracking_ticket(p_tracking_token_hash)) then
    return 'ok';
  end if;
  if not intake.rate_limit_hit('tracking_open', pg_catalog.encode(p_source_hash, 'hex')) then
    return 'rate_limited';
  end if;
  return 'invalid';
end;
$$;

revoke execute on function intake.open_tracking(bytea, bytea) from public, anon, authenticated;
grant execute on function intake.open_tracking(bytea, bytea) to intake_gateway;

comment on function intake.open_tracking(bytea, bytea) is
  'TRACKING-001: validates a tracking credential for POST /t/open; counts failed attempts per source (tracking_open).';
