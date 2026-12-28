-- READINESS-001 amendment (approved): scheduled cleanup through a dedicated restricted gateway.
--
-- `maintenance_gateway` (NOLOGIN; a per-environment LOGIN role is a member of it, like the intake
-- and notify gateways) may EXECUTE exactly one function: intake.cleanup(interval). It has no
-- table privileges and no access to customer operational data.
--
-- intake.cleanup keeps its behaviour (delete rate-limit buckets older than the retention, default
-- two days) and becomes SECURITY DEFINER with an empty search path, so the gateway needs no table
-- privilege. One guard is added: it refuses to keep less than one day. Rate-limit windows are at
-- most one day (intake.rate_limit_policies check), so a caller can never delete a LIVE counter
-- and reset guest rate limits. No submission deletion, history deletion or new retention
-- behaviour.

do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'maintenance_gateway') then
    create role maintenance_gateway nologin noinherit;
  end if;
end $$;
grant maintenance_gateway to postgres with inherit false, set true;
grant usage on schema intake to maintenance_gateway;

create or replace function intake.cleanup(p_keep interval default interval '2 days')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted integer;
begin
  if p_keep is null or p_keep < interval '1 day' then
    raise exception 'cleanup must keep at least one day of rate-limit windows' using errcode = '22023';
  end if;
  delete from intake.rate_limit_buckets b where b.window_start < pg_catalog.now() - p_keep;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function intake.cleanup(interval) from public, anon, authenticated, intake_gateway, notify_gateway;
grant execute on function intake.cleanup(interval) to maintenance_gateway;
