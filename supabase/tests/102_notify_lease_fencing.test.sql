-- READINESS-001 WP1: outbox lease fencing, bounded retries after lease expiry, permanent
-- failures, terminal-failure visibility and queue health. Runs as the real worker role
-- (notify_gateway); self-contained synthetic fixture; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- Test-only (rolled back): let the worker role resolve pgTAP's functions in `extensions`.
grant usage on schema extensions to notify_gateway, intake_gateway;

-- ===== Synthetic fixture =====
insert into auth.users (id, email, aud, role) values
  ('c1000000-0000-4000-8000-000000000001', 'wp1.admin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values ('c1000000-0000-4000-8000-000000000000', 'wp1-org', 'WP1 Org (synthetic)');
insert into public.organization_memberships (organization_id, user_id, role) values
  ('c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-000000000001', 'org_admin');
insert into public.buildings (id, organization_id, name) values ('c1000000-0000-4000-8000-0000000000b1', 'c1000000-0000-4000-8000-000000000000', 'WP1 Building');
insert into public.floors (id, organization_id, building_id, label) values ('c1000000-0000-4000-8000-0000000000f1', 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1', 'WP1 L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('c1000000-0000-4000-8000-0000000005a1', 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1', 'c1000000-0000-4000-8000-0000000000f1', 'WP1 Office', 'office');
insert into public.issue_categories (id, organization_id, key, label) values ('c1000000-0000-4000-8000-0000000000c1', 'c1000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email) values
  ('c1000000-0000-4000-8000-000000000a01', 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1', 'c1000000-0000-4000-8000-0000000005a1', 'c1000000-0000-4000-8000-0000000000c1', 'R-WP1AA1', 'staff', 'WP1 fixture', 'in_progress', 'wp1.reporter@example.test');
insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_kind, data) values
  ('c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-000000000a01', 'ticket.note_added', 'internal', 'system', '{}');
select id as ev from public.ticket_events where ticket_id = 'c1000000-0000-4000-8000-000000000a01' order by id desc limit 1 \gset
-- Isolate: every other pending row in this database is parked for the duration of the test.
update notify.outbox set status = 'skipped' where status in ('queued', 'retry', 'sending');
-- Five rows, one per scenario (A takeover, B lapsed lease, C final-attempt expiry, D crash loop,
-- E permanent failure).
insert into notify.outbox (id, organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind, idempotency_key, next_attempt_at)
select ('c1000000-0000-4000-8000-0000000000' || x)::uuid, 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1',
       'c1000000-0000-4000-8000-000000000a01', :ev, 'resolution_recorded', 'reporter', 'wp1:' || x, now() - (ord || ' seconds')::interval
  from (values ('a1', 5), ('b1', 4), ('c1', 3), ('d1', 2), ('e1', 1)) v(x, ord);
-- D and E become due only when their own scenario starts (claims take every due row).
update notify.outbox set next_attempt_at = now() + interval '1 hour'
 where id in ('c1000000-0000-4000-8000-0000000000d1', 'c1000000-0000-4000-8000-0000000000e1');

-- ===== Old unfenced signatures are gone =====
select ok(to_regprocedure('notify.render(uuid)') is null, 'the unfenced render(uuid) no longer exists');
select ok(to_regprocedure('notify.mark_sent(uuid)') is null, 'the unfenced mark_sent(uuid) no longer exists');
select ok(to_regprocedure('notify.mark_skipped(uuid,text)') is null, 'the unfenced mark_skipped(uuid,text) no longer exists');
select ok(to_regprocedure('notify.mark_failed(uuid,text)') is null, 'the unfenced mark_failed(uuid,text) no longer exists');

-- ===== A: a stale claimant cannot act after another worker takes the row over =====
set local role notify_gateway;
select is((select attempts from notify.claim(1, 60) where id = 'c1000000-0000-4000-8000-0000000000a1'), 1, 'worker 1 claims A with token 1');
select is((select recipient_email from notify.render('c1000000-0000-4000-8000-0000000000a1', 1)), 'wp1.reporter@example.test', 'the current claimant can render');
select is((select count(*)::int from notify.render('c1000000-0000-4000-8000-0000000000a1', 2)), 0, 'a wrong token renders nothing');
reset role;
update notify.outbox set locked_until = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000a1';
set local role notify_gateway;
select is((select attempts from notify.claim(1, 60) where id = 'c1000000-0000-4000-8000-0000000000a1'), 2, 'worker 2 re-claims the expired lease with token 2');
select is((select count(*)::int from notify.render('c1000000-0000-4000-8000-0000000000a1', 1)), 0, 'the stale claimant (token 1) can no longer render');
select is((select notify.mark_sent('c1000000-0000-4000-8000-0000000000a1', 1)), null, 'the stale claimant cannot mark it sent');
select is((select notify.mark_failed('c1000000-0000-4000-8000-0000000000a1', 1, 'stale')), null, 'the stale claimant cannot mark it failed');
select is((select notify.mark_skipped('c1000000-0000-4000-8000-0000000000a1', 1, 'stale')), null, 'the stale claimant cannot mark it skipped');
select is((select notify.mark_sent('c1000000-0000-4000-8000-0000000000a1', 2)), true, 'the current claimant records the outcome');
select is((select notify.mark_sent('c1000000-0000-4000-8000-0000000000a1', 2)), null, 'an outcome is recorded once');
reset role;
select results_eq($$ select status, attempts, last_error from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000a1' $$,
  $$ values ('sent'::text, 2, null::text) $$, 'A ends sent at attempt 2 with no error');

-- ===== B: a lapsed lease stops new sends but still lets the claimant record an outcome =====
set local role notify_gateway;
select is((select attempts from notify.claim(1, 60) where id = 'c1000000-0000-4000-8000-0000000000b1'), 1, 'B claimed with token 1');
reset role;
update notify.outbox set locked_until = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000b1';
set local role notify_gateway;
select is((select count(*)::int from notify.render('c1000000-0000-4000-8000-0000000000b1', 1)), 0, 'a claimant whose lease lapsed does not start a send (render refuses)');
select is((select notify.mark_failed('c1000000-0000-4000-8000-0000000000b1', 1, 'provider timeout')), 'retry', 'but it may still record the outcome while nobody re-claimed (token unchanged)');
reset role;
select ok((select next_attempt_at > now() from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000b1'), 'B is scheduled for a later retry (backoff)');

-- ===== C: an expired lease on the final attempt becomes a terminal, visible failure =====
update notify.outbox set status = 'sending', attempts = 8, locked_until = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000c1';
set local role notify_gateway;
select is((select count(*)::int from notify.claim(50, 60) where id = 'c1000000-0000-4000-8000-0000000000c1'), 0, 'a final-attempt expired lease is not re-claimed');
reset role;
select results_eq($$ select status, attempts, last_error, processed_at is not null from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000c1' $$,
  $$ values ('failed'::text, 8, 'delivery not confirmed: the lease expired on the final attempt'::text, true) $$,
  'C is failed with a stated reason, attempts unchanged');

-- ===== E: a permanent provider refusal fails at once =====
update notify.outbox set next_attempt_at = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000e1';
set local role notify_gateway;
select is((select count(*)::int from notify.claim(50, 60) where id = 'c1000000-0000-4000-8000-0000000000e1'), 1, 'E claimed');
select is((select notify.mark_failed('c1000000-0000-4000-8000-0000000000e1', 1, 'provider status 422', true)), 'failed', 'a permanent error fails at the first attempt');
reset role;
select results_eq($$ select status, attempts, last_error from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000e1' $$,
  $$ values ('failed'::text, 1, 'provider status 422'::text) $$, 'E failed with the content-free provider code');

-- ===== D: a message that crashes every worker stops after max_attempts =====
update notify.outbox set next_attempt_at = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000d1';
do $$
declare i integer; n integer;
begin
  for i in 1..10 loop
    update notify.outbox set next_attempt_at = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000d1' and status = 'retry';
    perform 1 from notify.claim(50, 60);  -- as owner: same function; grants are tested separately
    update notify.outbox set locked_until = now() - interval '1 second' where id = 'c1000000-0000-4000-8000-0000000000d1' and status = 'sending';
  end loop;
end $$;
select results_eq($$ select status, attempts from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000d1' $$,
  $$ values ('failed'::text, 8) $$, 'D (worker crashes on every attempt) ends failed after exactly max_attempts (8) claims');

-- Retryable errors still back off and stay bounded (existing policy).
update notify.outbox set status = 'sending', attempts = 7, locked_until = now() + interval '1 minute' where id = 'c1000000-0000-4000-8000-0000000000b1';
set local role notify_gateway;
select is((select notify.mark_failed('c1000000-0000-4000-8000-0000000000b1', 7, 'provider status 503')), 'retry', 'a retryable error before the last attempt schedules a retry');
reset role;
update notify.outbox set status = 'sending', attempts = 8, locked_until = now() + interval '1 minute' where id = 'c1000000-0000-4000-8000-0000000000b1';
set local role notify_gateway;
select is((select notify.mark_failed('c1000000-0000-4000-8000-0000000000b1', 8, 'provider status 503')), 'failed', 'a retryable error on the last attempt fails');

-- ===== Retry window and provider-wide deferral (READINESS-001 amendment) =====
reset role;
select results_eq($$ select max_attempts, base_backoff, max_backoff from notify.policy $$,
  $$ values (8, interval '1 minute', interval '1 hour') $$, 'policy: eight attempts, backoff from one minute capped at one hour');
select is((select sum(least(interval '1 hour', interval '1 minute' * power(2, n - 1))) from generate_series(1, 7) n),
  interval '123 minutes', 'cumulative wait between the first and the eighth attempt is about two hours (123 minutes)');
insert into notify.outbox (id, organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind, idempotency_key, next_attempt_at, created_at)
values ('c1000000-0000-4000-8000-0000000000f1', 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1',
        'c1000000-0000-4000-8000-000000000a01', :ev, 'resolution_recorded', 'reporter', 'wp1:f1', now() - interval '20 minutes', now() - interval '20 minutes');
update notify.outbox set status = 'sending', attempts = 8, deferrals = 7, locked_until = now() + interval '1 minute'
 where id = 'c1000000-0000-4000-8000-0000000000f1';
set local role notify_gateway;
select is((select notify.defer('c1000000-0000-4000-8000-0000000000f1', 7, 'stale')), null, 'a stale claimant cannot defer');
select is((select notify.defer('c1000000-0000-4000-8000-0000000000f1', 8, 'provider status 429', 900)), 'deferred',
  'a provider-wide refusal defers the message');
reset role;
select results_eq($$ select status, attempts, deferrals, attempts - deferrals, last_error,
                            next_attempt_at >= now() + interval '15 minutes', next_attempt_at <= now() + interval '1 hour'
                       from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000f1' $$,
  $$ values ('retry'::text, 8, 8, 0, 'provider status 429'::text, true, true) $$,
  'deferral uses no delivery attempt, honours Retry-After (900 s) and stays within the one-hour cap');
update notify.outbox set status = 'sending', attempts = 9, deferrals = 8, locked_until = now() + interval '1 minute'
 where id = 'c1000000-0000-4000-8000-0000000000f1';
set local role notify_gateway;
select is((select notify.defer('c1000000-0000-4000-8000-0000000000f1', 9, 'provider unreachable', 999999)), 'deferred', 'a huge Retry-After is accepted');
reset role;
select ok((select next_attempt_at <= now() + interval '1 hour' from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000f1'),
  'but the wait never exceeds the one-hour cap');
-- Eight deferrals do not exhaust the message: a later message-specific failure still retries.
update notify.outbox set status = 'sending', attempts = 10, deferrals = 9, locked_until = now() + interval '1 minute'
 where id = 'c1000000-0000-4000-8000-0000000000f1';
set local role notify_gateway;
select is((select notify.mark_failed('c1000000-0000-4000-8000-0000000000f1', 10, 'provider timeout')), 'retry',
  'after many deferrals one used attempt is still far from the limit');
reset role;
select throws_ok($$ update notify.outbox set deferrals = attempts + 1 where id = 'c1000000-0000-4000-8000-0000000000f1' $$,
  '23514', null, 'deferrals can never exceed attempts');

-- ===== Deferral safety (checkpoint 002 verification) =====
insert into notify.outbox (id, organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind, idempotency_key, status, attempts, deferrals, next_attempt_at, locked_until)
values
  ('c1000000-0000-4000-8000-0000000000a7', 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1',
   'c1000000-0000-4000-8000-000000000a01', :ev, 'resolution_recorded', 'reporter', 'wp1:g1', 'sending', 2, 0, now(), now() + interval '1 minute'),
  ('c1000000-0000-4000-8000-0000000000a8', 'c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1',
   'c1000000-0000-4000-8000-000000000a01', :ev, 'resolution_recorded', 'reporter', 'wp1:g2', 'retry', 3, 1, now() + interval '10 minutes', null);
set local role notify_gateway;
select is((select notify.defer('c1000000-0000-4000-8000-0000000000a7', 2, 'provider status 503', 0)), 'deferred', 'a provider-wide refusal with Retry-After 0 is deferred');
select is((select count(*)::int from notify.claim(50, 60) where id = 'c1000000-0000-4000-8000-0000000000a7'), 0,
  'a deferred message is not immediately claimable again (no immediate retry loop)');
reset role;
select results_eq($$ select attempts, deferrals, next_attempt_at >= now() + interval '1 minute' from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000a7' $$,
  $$ values (2, 1, true) $$, 'deferral keeps the attempt count (no reset) and waits at least one minute even with Retry-After 0');
select results_eq($$ select status, attempts, deferrals from notify.outbox where id = 'c1000000-0000-4000-8000-0000000000a8' $$,
  $$ values ('retry'::text, 3, 1) $$, 'an unrelated message is untouched by another message''s deferral');
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok((select bool_and(status in ('queued', 'retry', 'sending', 'sent', 'failed', 'skipped')) from public.ticket_notifications('c1000000-0000-4000-8000-000000000a01')),
  'managers see only truthful delivery states');
select is((select count(*)::int from public.ticket_notifications('c1000000-0000-4000-8000-000000000a01') where status = 'retry' and sent_at is not null), 0,
  'a deferred (retrying) notification is never shown with a sent time');
reset role;
set local request.jwt.claims to '';

-- ===== Queue health (counts only) =====
select results_eq($$ select failed_total >= 4, failed_last_24h >= 4, sending >= 0, oldest_pending_seconds >= 1200, deferred >= 1 from notify.queue_health() $$,
  $$ values (true, true, true, true, true) $$, 'queue_health reports terminal failures, the oldest undelivered age and deferrals');
reset role;
insert into notify.outbox (organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind, idempotency_key, next_attempt_at)
values ('c1000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-0000000000b1', 'c1000000-0000-4000-8000-000000000a01', :ev,
        'resolution_recorded', 'reporter', 'wp1:age', now() - interval '10 minutes');
set local role notify_gateway;
select ok((select due >= 1 and oldest_due_seconds >= 600 from notify.queue_health()), 'queue_health reports the backlog and its oldest due age');
select is((select count(*)::int from (select * from notify.queue_health()) h), 1, 'queue_health returns one summary row');
reset role;

-- ===== Terminal failures stay visible to managers on the request =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select ok((select count(*) >= 4 from public.ticket_notifications('c1000000-0000-4000-8000-000000000a01') where status = 'failed'),
  'the organisation admin sees the failed notifications on the request');
select throws_ok($$ select * from notify.queue_health() $$, '42501', null, 'staff cannot call queue_health');
select throws_ok($$ select * from notify.claim(1, 60) $$, '42501', null, 'staff cannot claim notification work');
reset role;
set local request.jwt.claims to '';
set local role intake_gateway;
select throws_ok($$ select * from notify.queue_health() $$, '42501', null, 'the intake gateway cannot call queue_health');
reset role;

select * from finish();
rollback;
