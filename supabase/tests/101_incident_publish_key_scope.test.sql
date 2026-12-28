-- GEN-014: incident publication request keys are scoped to the publication action
-- (migration 20261213130000). Self-contained fixture, real restricted roles. Covers: same-type
-- retry returns the same count and writes nothing; a key used by another incident action is
-- refused (TK005) and writes nothing; per-ticket public updates and notifications unchanged;
-- authorisation unchanged (other building, technician, tenant rep, other organisation, anon).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('a8100000-0000-4000-8000-000000000001', 'pk.admin@example.test', 'authenticated', 'authenticated'),
  ('a8100000-0000-4000-8000-000000000002', 'pk.bm1@example.test', 'authenticated', 'authenticated'),
  ('a8100000-0000-4000-8000-000000000003', 'pk.bm2@example.test', 'authenticated', 'authenticated'),
  ('a8100000-0000-4000-8000-000000000004', 'pk.tech@example.test', 'authenticated', 'authenticated'),
  ('a8100000-0000-4000-8000-000000000005', 'pk.rep@example.test', 'authenticated', 'authenticated'),
  ('b8100000-0000-4000-8000-000000000001', 'pk.badmin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('a8000000-0000-4000-8000-000000000000', 'pk-org-a', 'PK A (synthetic)'), ('b8000000-0000-4000-8000-000000000000', 'pk-org-b', 'PK B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('a8000000-0000-4000-8000-0000000007a1', 'a8000000-0000-4000-8000-000000000000', 'PK Tenant (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('a8000000-0000-4000-8000-00000000e001', 'a8000000-0000-4000-8000-000000000000', 'a8100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('a8000000-0000-4000-8000-00000000e002', 'a8000000-0000-4000-8000-000000000000', 'a8100000-0000-4000-8000-000000000002', 'building_manager', null),
  ('a8000000-0000-4000-8000-00000000e003', 'a8000000-0000-4000-8000-000000000000', 'a8100000-0000-4000-8000-000000000003', 'building_manager', null),
  ('a8000000-0000-4000-8000-00000000e004', 'a8000000-0000-4000-8000-000000000000', 'a8100000-0000-4000-8000-000000000004', 'technician', null),
  ('a8000000-0000-4000-8000-00000000e005', 'a8000000-0000-4000-8000-000000000000', 'a8100000-0000-4000-8000-000000000005', 'tenant_rep', 'a8000000-0000-4000-8000-0000000007a1'),
  ('b8000000-0000-4000-8000-00000000e001', 'b8000000-0000-4000-8000-000000000000', 'b8100000-0000-4000-8000-000000000001', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values
  ('a8000000-0000-4000-8000-0000000000b1', 'a8000000-0000-4000-8000-000000000000', 'PK A1'), ('a8000000-0000-4000-8000-0000000000b2', 'a8000000-0000-4000-8000-000000000000', 'PK A2');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-00000000e002', 'a8000000-0000-4000-8000-0000000000b1'),
  ('a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-00000000e003', 'a8000000-0000-4000-8000-0000000000b2');
insert into public.floors (id, organization_id, building_id, label) values
  ('a8000000-0000-4000-8000-0000000000f1', 'a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-0000000000b1', 'PK L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('a8000000-0000-4000-8000-0000000005a1', 'a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-0000000000b1', 'a8000000-0000-4000-8000-0000000000f1', 'PK Office', 'office');
insert into public.issue_categories (id, organization_id, key, label) values
  ('a8000000-0000-4000-8000-0000000000c1', 'a8000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email, tenant_company_id_at_report) values
  ('a8000000-0000-4000-8000-000000009101', 'a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-0000000000b1', 'a8000000-0000-4000-8000-0000000005a1', 'a8000000-0000-4000-8000-0000000000c1', 'R-PKAAA1', 'staff', 'Warm office one (synthetic)', 'reported', 'one@example.test', 'a8000000-0000-4000-8000-0000000007a1'),
  ('a8000000-0000-4000-8000-000000009102', 'a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-0000000000b1', 'a8000000-0000-4000-8000-0000000005a1', 'a8000000-0000-4000-8000-0000000000c1', 'R-PKAAA2', 'staff', 'Warm office two (synthetic)', 'reported', 'two@example.test', null),
  ('a8000000-0000-4000-8000-000000009103', 'a8000000-0000-4000-8000-000000000000', 'a8000000-0000-4000-8000-0000000000b1', 'a8000000-0000-4000-8000-0000000005a1', 'a8000000-0000-4000-8000-0000000000c1', 'R-PKAAA3', 'staff', 'Will be closed (synthetic)', 'reported', null, null);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.incident_create('a8000000-0000-4000-8000-0000000000b1', 'Level 1 cooling', null, array[
  'a8000000-0000-4000-8000-000000009101', 'a8000000-0000-4000-8000-000000009102', 'a8000000-0000-4000-8000-000000009103']::uuid[]) $$, 'fixture incident created');
reset role;
set local request.jwt.claims to '';
update public.tickets set status = 'closed', closed_at = now(), closure_type = 'management_reviewed', closed_by_kind = 'staff' where id = 'a8000000-0000-4000-8000-000000009103';
create temporary table pk_inc on commit drop as select id from public.incidents where organization_id = 'a8000000-0000-4000-8000-000000000000';
grant select on pk_inc to authenticated;
-- Side-effect counters (read as the test owner between steps).
create temporary view pk_counts as
  select (select count(*) from public.ticket_events where organization_id = 'a8000000-0000-4000-8000-000000000000') as ticket_events,
         (select count(*) from public.incident_events where organization_id = 'a8000000-0000-4000-8000-000000000000') as incident_events,
         (select count(*) from notify.outbox where organization_id = 'a8000000-0000-4000-8000-000000000000') as outbox;
create temporary table pk_snap on commit drop as select * from pk_counts;

-- ===== First publication, then a same-type retry =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select public.incident_publish_update((select id from pk_inc), 'Cooling back by 3 pm.', 'a8000000-0000-4000-8000-00000000aa01')), 2,
  'the update reaches the two open linked reports (the closed one is skipped)');
reset role;
set local request.jwt.claims to '';
select is((select count(*)::int from public.ticket_events where organization_id = 'a8000000-0000-4000-8000-000000000000' and event_type = 'ticket.public_update_published'), 2,
  'one public update per open linked report');
select is((select count(*)::int from notify.outbox where organization_id = 'a8000000-0000-4000-8000-000000000000' and event_type = 'public_update' and recipient_kind = 'reporter'), 2,
  'one reporter notification per report with an email');
select is((select count(*)::int from public.incident_events where organization_id = 'a8000000-0000-4000-8000-000000000000' and event_type = 'incident.update_published'), 1,
  'one incident audit event');
select is((select data - 'body' from public.incident_events where organization_id = 'a8000000-0000-4000-8000-000000000000' and event_type = 'incident.update_published'), '{"recipients": 2}'::jsonb,
  'the audit event holds the count (and the body) only');
delete from pk_snap; insert into pk_snap select * from pk_counts;

set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select public.incident_publish_update((select id from pk_inc), 'Cooling back by 3 pm.', 'a8000000-0000-4000-8000-00000000aa01')), 2,
  'a same-type retry returns the original count');
reset role;
set local request.jwt.claims to '';
select is((select row(c.*)::text from pk_counts c), (select row(s.*)::text from pk_snap s), 'a same-type retry writes nothing (events, audit, notifications)');

-- ===== A key used by another incident action is refused =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.incident_acknowledge((select id from pk_inc), array['a8000000-0000-4000-8000-000000009101']::uuid[], 'a8000000-0000-4000-8000-00000000ab01') where outcome = 'acknowledged'), 1,
  'fixture: a bulk acknowledgment uses key ab01');
reset role;
set local request.jwt.claims to '';
delete from pk_snap; insert into pk_snap select * from pk_counts;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update((select id from pk_inc), 'Engineer on site.', 'a8000000-0000-4000-8000-00000000ab01') $$,
  'TK005', 'this request key was already used for another action', 'a key used by the bulk acknowledgment is refused, not replayed as a success');
reset role;
set local request.jwt.claims to '';
select is((select row(c.*)::text from pk_counts c), (select row(s.*)::text from pk_snap s), 'the refused request writes nothing');
select is((select count(*)::int from public.ticket_events where organization_id = 'a8000000-0000-4000-8000-000000000000' and data ->> 'body' = 'Engineer on site.'), 0,
  'no occupant receives the refused update');

-- Any other incident event type holding the key is refused too (fixture: superuser).
insert into public.incident_events (organization_id, incident_id, event_type, actor_user_id, idempotency_key, data)
select organization_id, id, 'incident.note_added', 'a8100000-0000-4000-8000-000000000002', 'a8000000-0000-4000-8000-00000000ab02', '{}'::jsonb
  from public.incidents where organization_id = 'a8000000-0000-4000-8000-000000000000';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update((select id from pk_inc), 'Engineer on site.', 'a8000000-0000-4000-8000-00000000ab02') $$,
  'TK005', null, 'a key held by any other incident event type is refused');
-- The reverse direction stays refused (bulk acknowledgment with the publication key).
select throws_ok($$ select * from public.incident_acknowledge((select id from pk_inc), array['a8000000-0000-4000-8000-000000009102']::uuid[], 'a8000000-0000-4000-8000-00000000aa01') $$,
  'TK005', null, 'the bulk acknowledgment still refuses a publication key');
-- A fresh key still publishes normally.
select is((select public.incident_publish_update((select id from pk_inc), 'Engineer on site.', 'a8000000-0000-4000-8000-00000000aa02')), 2,
  'a fresh key publishes normally');
select throws_ok($$ select public.incident_publish_update((select id from pk_inc), 'Engineer on site.', null) $$, 'TK005', null, 'a key is still required');

-- ===== Authorisation unchanged (checked before any key lookup) =====
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update('a8000000-0000-4000-8000-00000000f0f0', 'x x x', 'a8000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'unknown incidents reveal nothing');
reset role;
set local request.jwt.claims to '';
create temporary table pk_id on commit drop as select id from pk_inc;
grant select on pk_id to authenticated;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update((select id from pk_id), 'x x x', 'a8000000-0000-4000-8000-00000000aa01') $$, '42501', null,
  'a manager of another building cannot replay (or learn about) the key');
select throws_ok($$ select public.incident_publish_update((select id from pk_id), 'x x x', 'a8000000-0000-4000-8000-00000000ab01') $$, '42501', null,
  'a manager of another building gets 42501, not TK005, for another action''s key');
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update((select id from pk_id), 'x x x', 'a8000000-0000-4000-8000-00000000ab01') $$, '42501', null, 'a technician cannot publish');
set local request.jwt.claims to '{"sub":"a8100000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update((select id from pk_id), 'x x x', 'a8000000-0000-4000-8000-00000000ab01') $$, '42501', null, 'a tenant representative cannot publish');
set local request.jwt.claims to '{"sub":"b8100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update((select id from pk_id), 'x x x', 'a8000000-0000-4000-8000-00000000ab01') $$, '42501', null, 'another organisation''s admin cannot publish');
reset role;
set local request.jwt.claims to '';
set local role anon;
select throws_ok($$ select public.incident_publish_update('a8000000-0000-4000-8000-00000000f0f0', 'x x x', 'a8000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'anon cannot execute it');
reset role;

select ok(exists (select 1 from pg_proc p where p.oid = 'private.incident_publish_update(uuid, text, uuid)'::regprocedure
                    and p.prosecdef and p.proconfig @> array['search_path=""']), 'still SECURITY DEFINER with an empty search_path');
select ok(not has_function_privilege('anon', 'private.incident_publish_update(uuid, text, uuid)', 'EXECUTE')
          and has_function_privilege('authenticated', 'private.incident_publish_update(uuid, text, uuid)', 'EXECUTE'), 'grants unchanged');

select * from finish();
rollback;
