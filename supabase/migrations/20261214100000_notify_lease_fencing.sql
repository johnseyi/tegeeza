-- READINESS-001 WP1: notification outbox lease fencing and bounded retries after lease expiry.
--
-- Defects fixed (docs/BACKLOG.md TD-NOTIFY-FENCE, TD-NOTIFY-MAXATTEMPTS):
--  1. render and mark_* checked only status = 'sending'. A worker whose lease expired could still
--     render, send and mark a row that another worker had re-claimed, so the message went out
--     twice and the second worker's outcome could be overwritten.
--  2. claim re-claimed an expired lease without checking max_attempts, so a message that crashed
--     or timed out every worker was retried forever.
--
-- Design:
--  * The claim token is the row's attempt number. claim increments `attempts` on every claim, so
--    (id, attempts) identifies exactly one claim. render and every mark_* take the token and act
--    only while it still matches: a stale claimant's calls are no-ops (null).
--  * render additionally requires a live lease, so a worker that is already late does not start
--    a send. mark_* do NOT require a live lease: a worker that sent just before its lease lapsed
--    may still record the outcome, provided nobody has re-claimed the row (token unchanged).
--  * An expired lease on the final allowed attempt is moved to `failed` with a stated reason
--    instead of being re-claimed. Managers already see a failed notification on the request
--    page (public.ticket_notifications); notify.queue_health exposes counts for monitoring.
--  * mark_failed gains p_permanent: an error the provider says will never succeed (for example
--    an invalid address) fails at once instead of being retried.
--
-- Guarantee: AT-LEAST-ONCE delivery is preserved. This narrows duplicates; it does not make
-- delivery exactly-once (a worker can still crash after the provider accepted a message and
-- before mark_sent; the provider idempotency key and X-Notification-Id identify such repeats).
--
-- Only notification functions change. The outbox table, its data and the enqueue trigger are
-- untouched.

-- Remove the unfenced signatures so nothing can bypass the fence.
drop function notify.render(uuid);
drop function notify.mark_sent(uuid);
drop function notify.mark_skipped(uuid, text);
drop function notify.mark_failed(uuid, text);

create or replace function notify.claim(p_limit integer, p_lease_seconds integer)
returns table (id uuid, event_type text, recipient_kind text, attempts integer)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_max integer;
begin
  select p.max_attempts into v_max from notify.policy p;
  -- Final attempt whose lease expired without an outcome: terminal, not retried again.
  update notify.outbox o
     set status = 'failed', locked_until = null, processed_at = pg_catalog.now(),
         last_error = 'delivery not confirmed: the lease expired on the final attempt'
   where o.id in (
     select c.id from notify.outbox c
      where c.status = 'sending' and c.locked_until < pg_catalog.now() and c.attempts >= v_max
      for update skip locked);
  return query
  update notify.outbox o
     set status = 'sending', attempts = o.attempts + 1,
         locked_until = pg_catalog.now() + pg_catalog.make_interval(secs => greatest(10, least(p_lease_seconds, 600)))
   where o.id in (
     select c.id from notify.outbox c
      where (c.status in ('queued', 'retry') and c.next_attempt_at <= pg_catalog.now())
         or (c.status = 'sending' and c.locked_until < pg_catalog.now() and c.attempts < v_max)
      order by c.next_attempt_at
      limit greatest(1, least(p_limit, 50))
      for update skip locked)
  returning o.id, o.event_type, o.recipient_kind, o.attempts;
end; $$;

-- Everything a template may use, resolved at delivery time, for the CURRENT claimant only (token
-- matches and the lease is still live). Occupant notifications carry only public information.
create function notify.render(p_id uuid, p_attempt integer)
returns table (
  recipient_email text, event_type text, recipient_kind text, reference text, building_name text,
  location_label text, category_label text, status text, public_body text, retracted boolean
)
language sql stable security definer set search_path = '' as $$
  select
    case o.recipient_kind
      when 'reporter' then k.reporter_email
      when 'contractor' then p.email
      else u.email::text
    end,
    o.event_type, o.recipient_kind, k.reference, b.name, f.label || ' · ' || s.name, c.label, k.status::text,
    case when o.event_type = 'public_update' then e.data ->> 'body' end,
    exists (select 1 from public.ticket_events r where r.ticket_id = k.id and r.event_type = 'ticket.event_retracted'
            and (r.data ->> 'event_id')::bigint = o.source_event_id)
  from notify.outbox o
  join public.tickets k on k.id = o.ticket_id
  join public.buildings b on b.id = k.building_id
  join public.spaces s on s.id = k.space_id
  join public.floors f on f.id = s.floor_id
  join public.issue_categories c on c.id = k.category_id
  join public.ticket_events e on e.id = o.source_event_id
  left join auth.users u on u.id = o.recipient_user_id
  left join public.maintenance_personnel p on p.id = o.recipient_personnel_id
  where o.id = p_id and o.status = 'sending' and o.attempts = p_attempt
    and o.locked_until > pg_catalog.now();
$$;

create function notify.mark_sent(p_id uuid, p_attempt integer)
returns boolean language sql security definer set search_path = '' as $$
  update notify.outbox set status = 'sent', sent_at = pg_catalog.now(), processed_at = pg_catalog.now(),
                           locked_until = null, last_error = null
   where id = p_id and status = 'sending' and attempts = p_attempt
  returning true;
$$;

create function notify.mark_skipped(p_id uuid, p_attempt integer, p_reason text)
returns boolean language sql security definer set search_path = '' as $$
  update notify.outbox set status = 'skipped', processed_at = pg_catalog.now(), locked_until = null,
                           last_error = left(p_reason, 300)
   where id = p_id and status = 'sending' and attempts = p_attempt
  returning true;
$$;

-- Failed attempt: exponential backoff (base × 2^(attempts-1), capped) until max_attempts, or at
-- once when the error is permanent. Returns the new status, or null for a stale claimant.
create function notify.mark_failed(p_id uuid, p_attempt integer, p_error text, p_permanent boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare v notify.outbox; pol notify.policy; v_status text;
begin
  select * into pol from notify.policy;
  select * into v from notify.outbox where id = p_id and status = 'sending' and attempts = p_attempt for update;
  if not found then return null; end if;
  v_status := case when coalesce(p_permanent, false) or v.attempts >= pol.max_attempts then 'failed' else 'retry' end;
  update notify.outbox
     set status = v_status, locked_until = null, last_error = left(p_error, 300),
         processed_at = case when v_status = 'failed' then pg_catalog.now() end,
         next_attempt_at = pg_catalog.now() + least(pol.max_backoff, pol.base_backoff * power(2, greatest(v.attempts - 1, 0)))
   where id = p_id;
  return v_status;
end; $$;

-- Monitoring (counts and ages only: no addresses, content or identifiers).
create function notify.queue_health()
returns table (
  due integer, oldest_due_seconds integer, sending integer, expired_leases integer,
  retrying integer, failed_last_24h integer, failed_total integer
)
language sql stable security definer set search_path = '' as $$
  select
    (count(*) filter (where o.status in ('queued', 'retry') and o.next_attempt_at <= pg_catalog.now()))::integer,
    coalesce(extract(epoch from pg_catalog.now() - min(o.next_attempt_at)
      filter (where o.status in ('queued', 'retry') and o.next_attempt_at <= pg_catalog.now())), 0)::integer,
    (count(*) filter (where o.status = 'sending'))::integer,
    (count(*) filter (where o.status = 'sending' and o.locked_until < pg_catalog.now()))::integer,
    (count(*) filter (where o.status = 'retry'))::integer,
    (count(*) filter (where o.status = 'failed' and o.processed_at > pg_catalog.now() - interval '24 hours'))::integer,
    (count(*) filter (where o.status = 'failed'))::integer
  from notify.outbox o;
$$;

-- Grants: the worker role, and nobody else.
revoke execute on all functions in schema notify from public, anon, authenticated, intake_gateway;
grant execute on function notify.claim(integer, integer) to notify_gateway;
grant execute on function notify.render(uuid, integer) to notify_gateway;
grant execute on function notify.mark_sent(uuid, integer) to notify_gateway;
grant execute on function notify.mark_skipped(uuid, integer, text) to notify_gateway;
grant execute on function notify.mark_failed(uuid, integer, text, boolean) to notify_gateway;
grant execute on function notify.queue_health() to notify_gateway;
