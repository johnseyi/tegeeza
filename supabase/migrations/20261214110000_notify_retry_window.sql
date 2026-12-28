-- READINESS-001 amendment (approved): notification retry window and provider-wide deferral.
--
-- 1. Eight delivery attempts with exponential backoff capped at one hour: the waits after
--    attempts 1..7 are 1, 2, 4, 8, 16, 32 and 60 minutes, about two hours between the first and
--    the last attempt (was five attempts, about fifteen minutes).
-- 2. Provider-wide refusals (credentials, throttling, outage, unreachable) are DEFERRED: the row
--    goes back to `retry` without consuming a delivery attempt, waits at least the provider's
--    Retry-After and grows its own backoff (capped at one hour). A service-wide configuration
--    problem therefore cannot silently exhaust messages, and one probe per run (the worker stops
--    the run on the first provider-wide refusal) avoids retry storms. Stuck deferrals stay
--    visible through notify.queue_health (oldest pending age, deferred count).
-- 3. Permanent refusals still fail at once (mark_failed with p_permanent).
--
-- Fencing is unchanged: `attempts` still increases on every claim and stays the claim token.
-- Delivery attempts actually consumed = attempts - deferrals.
-- AT-LEAST-ONCE delivery is preserved. Lease fencing cannot prevent every duplicate external
-- side effect (a provider may accept a message whose outcome is never recorded); the provider
-- idempotency key mitigates but does not eliminate duplicate delivery.

update notify.policy set max_attempts = 8, base_backoff = interval '1 minute', max_backoff = interval '1 hour';

alter table notify.outbox add column deferrals integer not null default 0 check (deferrals >= 0 and deferrals <= attempts);

create or replace function notify.claim(p_limit integer, p_lease_seconds integer)
returns table (id uuid, event_type text, recipient_kind text, attempts integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_max integer;
begin
  select p.max_attempts into v_max from notify.policy p;
  -- Final delivery attempt whose lease expired without an outcome: terminal, not retried again.
  update notify.outbox o
     set status = 'failed', locked_until = null, processed_at = pg_catalog.now(),
         last_error = 'delivery not confirmed: the lease expired on the final attempt'
   where o.id in (
     select c.id from notify.outbox c
      where c.status = 'sending' and c.locked_until < pg_catalog.now() and c.attempts - c.deferrals >= v_max
      for update skip locked);
  return query
  update notify.outbox o
     set status = 'sending', attempts = o.attempts + 1,
         locked_until = pg_catalog.now() + pg_catalog.make_interval(secs => greatest(10, least(p_lease_seconds, 600)))
   where o.id in (
     select c.id from notify.outbox c
      where (c.status in ('queued', 'retry') and c.next_attempt_at <= pg_catalog.now())
         or (c.status = 'sending' and c.locked_until < pg_catalog.now() and c.attempts - c.deferrals < v_max)
      order by c.next_attempt_at
      limit greatest(1, least(p_limit, 50))
      for update skip locked)
  returning o.id, o.event_type, o.recipient_kind, o.attempts;
end; $$;

-- Message-specific failure: consumes the attempt; backoff by consumed attempts; terminal at the
-- maximum, or at once when permanent. Null for a stale claimant.
create or replace function notify.mark_failed(p_id uuid, p_attempt integer, p_error text, p_permanent boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare v notify.outbox; pol notify.policy; v_used integer; v_status text;
begin
  select * into pol from notify.policy;
  select * into v from notify.outbox where id = p_id and status = 'sending' and attempts = p_attempt for update;
  if not found then return null; end if;
  v_used := v.attempts - v.deferrals;
  v_status := case when coalesce(p_permanent, false) or v_used >= pol.max_attempts then 'failed' else 'retry' end;
  update notify.outbox
     set status = v_status, locked_until = null, last_error = left(p_error, 300),
         processed_at = case when v_status = 'failed' then pg_catalog.now() end,
         next_attempt_at = pg_catalog.now() + least(pol.max_backoff, pol.base_backoff * power(2, greatest(v_used - 1, 0)))
   where id = p_id;
  return v_status;
end; $$;

-- Provider-wide refusal: back to retry WITHOUT consuming a delivery attempt. Waits at least the
-- provider's Retry-After (capped at one hour) and at least its own growing backoff. Returns
-- 'deferred', or null for a stale claimant.
create function notify.defer(p_id uuid, p_attempt integer, p_reason text, p_retry_after_seconds integer default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v notify.outbox; pol notify.policy; v_wait interval;
begin
  select * into pol from notify.policy;
  select * into v from notify.outbox where id = p_id and status = 'sending' and attempts = p_attempt for update;
  if not found then return null; end if;
  v_wait := least(pol.max_backoff, greatest(
    pol.base_backoff * power(2, least(v.deferrals, 10)),
    pg_catalog.make_interval(secs => greatest(coalesce(p_retry_after_seconds, 0), 0))));
  update notify.outbox
     set status = 'retry', deferrals = v.deferrals + 1, locked_until = null, last_error = left(p_reason, 300),
         next_attempt_at = pg_catalog.now() + v_wait
   where id = p_id;
  return 'deferred';
end; $$;

-- Monitoring (counts and ages only). Adds the age of the oldest undelivered notification and
-- the number waiting on a provider-wide problem, so a long deferral is never invisible.
drop function notify.queue_health();
create function notify.queue_health()
returns table (
  due integer, oldest_due_seconds integer, oldest_pending_seconds integer, sending integer,
  expired_leases integer, retrying integer, deferred integer, failed_last_24h integer, failed_total integer
)
language sql stable security definer set search_path = '' as $$
  select
    (count(*) filter (where o.status in ('queued', 'retry') and o.next_attempt_at <= pg_catalog.now()))::integer,
    coalesce(extract(epoch from pg_catalog.now() - min(o.next_attempt_at)
      filter (where o.status in ('queued', 'retry') and o.next_attempt_at <= pg_catalog.now())), 0)::integer,
    coalesce(extract(epoch from pg_catalog.now() - min(o.created_at)
      filter (where o.status in ('queued', 'retry', 'sending'))), 0)::integer,
    (count(*) filter (where o.status = 'sending'))::integer,
    (count(*) filter (where o.status = 'sending' and o.locked_until < pg_catalog.now()))::integer,
    (count(*) filter (where o.status = 'retry'))::integer,
    (count(*) filter (where o.status = 'retry' and o.deferrals > 0))::integer,
    (count(*) filter (where o.status = 'failed' and o.processed_at > pg_catalog.now() - interval '24 hours'))::integer,
    (count(*) filter (where o.status = 'failed'))::integer
  from notify.outbox o;
$$;

revoke execute on all functions in schema notify from public, anon, authenticated, intake_gateway;
grant execute on function notify.claim(integer, integer) to notify_gateway;
grant execute on function notify.render(uuid, integer) to notify_gateway;
grant execute on function notify.mark_sent(uuid, integer) to notify_gateway;
grant execute on function notify.mark_skipped(uuid, integer, text) to notify_gateway;
grant execute on function notify.mark_failed(uuid, integer, text, boolean) to notify_gateway;
grant execute on function notify.defer(uuid, integer, text, integer) to notify_gateway;
grant execute on function notify.queue_health() to notify_gateway;
