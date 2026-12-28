-- READINESS-001 amendment: scheduled cleanup through the restricted maintenance gateway.
-- Runs as the real roles; self-contained synthetic fixture; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- Test-only (rolled back): let the gateway roles resolve pgTAP's functions in `extensions`.
grant usage on schema extensions to maintenance_gateway, intake_gateway, notify_gateway;

-- ===== Privileges =====
select results_eq(
  $$ select p.oid::regprocedure::text collate "default"
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private', 'intake', 'notify', 'guard')
       and has_function_privilege('maintenance_gateway', p.oid, 'EXECUTE')
     order by 1 $$,
  array['intake.cleanup(interval)']::text[],
  'maintenance_gateway executes exactly one function: intake.cleanup(interval)');
select is_empty(
  $$ select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname in ('public', 'private', 'intake', 'notify', 'auth', 'storage') and c.relkind in ('r', 'p', 'v', 'm')
       and (has_table_privilege('maintenance_gateway', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
            or has_any_column_privilege('maintenance_gateway', c.oid, 'SELECT, INSERT, UPDATE')) $$,
  'maintenance_gateway has no table or column privileges anywhere (no customer data)');
select ok(not exists (select 1 from pg_roles where rolname = 'maintenance_gateway' and (rolcanlogin or rolsuper or rolbypassrls)),
  'maintenance_gateway cannot log in, is not a superuser and cannot bypass RLS');
select is_empty(
  $$ select r from unnest(array['anon', 'authenticated', 'intake_gateway', 'notify_gateway']) r
     where has_function_privilege(r, 'intake.cleanup(interval)', 'EXECUTE') $$,
  'no other application role can run the cleanup');
select ok((select p.prosecdef and p.proconfig @> array['search_path=""'] from pg_proc p
           where p.oid = 'intake.cleanup(interval)'::regprocedure),
  'cleanup is SECURITY DEFINER with an empty search path');

-- ===== Behaviour =====
insert into intake.rate_limit_buckets (bucket_key, window_start, hits) values
  ('m:old-' || gen_random_uuid(), now() - interval '3 days', 1),
  ('m:old-' || gen_random_uuid(), now() - interval '50 hours', 1),
  ('m:recent-' || gen_random_uuid(), now() - interval '30 hours', 1),
  ('m:live-' || gen_random_uuid(), now() - interval '5 minutes', 1);
-- Snapshot of maintenance history, including records older than the cleanup retention.
create temporary table history_before on commit drop as
select (select count(*) from public.tickets) t, (select count(*) from public.ticket_events) e,
       (select count(*) from public.ticket_assignments) a, (select count(*) from intake.submissions) s,
       (select count(*) from notify.outbox) o, (select count(*) from public.tracking_tokens) k;
grant select on history_before to maintenance_gateway;
set local role maintenance_gateway;
select throws_ok($$ select intake.cleanup(interval '0 seconds') $$, '22023', null,
  'the gateway cannot shorten retention below one day (live rate-limit counters are safe)');
select throws_ok($$ select intake.cleanup(null) $$, '22023', null, 'a null retention is refused');
select cmp_ok((select intake.cleanup()), '>=', 2, 'the gateway removes rate-limit windows older than two days');
select throws_ok($$ select count(*) from intake.rate_limit_buckets $$, '42501', null, 'the gateway cannot read the buckets it cleans');
select throws_ok($$ select count(*) from public.tickets $$, '42501', null, 'the gateway cannot read maintenance requests');
select throws_ok($$ select count(*) from intake.submissions $$, '42501', null, 'the gateway cannot read or delete submissions');
select throws_ok($$ select * from notify.claim(1, 60) $$, '42501', null, 'the gateway cannot touch notifications');
reset role;
select is((select count(*)::int from intake.rate_limit_buckets where bucket_key like 'm:old-%'), 0, 'expired windows were removed');
select results_eq($$ select (select count(*) from public.tickets), (select count(*) from public.ticket_events),
                            (select count(*) from public.ticket_assignments), (select count(*) from intake.submissions),
                            (select count(*) from notify.outbox), (select count(*) from public.tracking_tokens) $$,
  $$ select t, e, a, s, o, k from history_before $$,
  'cleanup leaves all maintenance history intact (requests, events, assignments, submissions, notifications, tracking)');
select is((select count(*)::int from intake.rate_limit_buckets where bucket_key like 'm:recent-%' or bucket_key like 'm:live-%'), 2,
  'recent and live windows were kept');

set local role intake_gateway;
select throws_ok($$ select intake.cleanup() $$, '42501', null, 'the intake gateway still cannot run housekeeping');
reset role;
set local role authenticated;
select throws_ok($$ select intake.cleanup() $$, '42501', null, 'signed-in staff cannot run housekeeping');
reset role;

select * from finish();
rollback;
