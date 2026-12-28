-- GEN-013C (1): bulk acknowledgment of an incident's linked reports. Self-contained fixture; every
-- count is scoped to the fixture organisation. Real restricted roles. Covers authorisation
-- (allowed + forbidden), eligibility and skip reasons, closed/cancelled untouched, reuse of the
-- single T2 transition (same ticket_events and outbox rows), idempotent retry, a status change
-- between preview and execution, and no assignment, resolution or closure.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('a7100000-0000-4000-8000-000000000001', 'ba.admin@example.test', 'authenticated', 'authenticated'),
  ('a7100000-0000-4000-8000-000000000002', 'ba.bm1@example.test', 'authenticated', 'authenticated'),
  ('a7100000-0000-4000-8000-000000000003', 'ba.bm2@example.test', 'authenticated', 'authenticated'),
  ('a7100000-0000-4000-8000-000000000004', 'ba.tech@example.test', 'authenticated', 'authenticated'),
  ('a7100000-0000-4000-8000-000000000005', 'ba.rep@example.test', 'authenticated', 'authenticated'),
  ('b7100000-0000-4000-8000-000000000001', 'ba.badmin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('a7000000-0000-4000-8000-000000000000', 'ba-org-a', 'BA A (synthetic)'), ('b7000000-0000-4000-8000-000000000000', 'ba-org-b', 'BA B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('a7000000-0000-4000-8000-0000000007a1', 'a7000000-0000-4000-8000-000000000000', 'BA Tenant SECRET-TENANT (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('a7000000-0000-4000-8000-00000000e001', 'a7000000-0000-4000-8000-000000000000', 'a7100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('a7000000-0000-4000-8000-00000000e002', 'a7000000-0000-4000-8000-000000000000', 'a7100000-0000-4000-8000-000000000002', 'building_manager', null),
  ('a7000000-0000-4000-8000-00000000e003', 'a7000000-0000-4000-8000-000000000000', 'a7100000-0000-4000-8000-000000000003', 'building_manager', null),
  ('a7000000-0000-4000-8000-00000000e004', 'a7000000-0000-4000-8000-000000000000', 'a7100000-0000-4000-8000-000000000004', 'technician', null),
  ('a7000000-0000-4000-8000-00000000e005', 'a7000000-0000-4000-8000-000000000000', 'a7100000-0000-4000-8000-000000000005', 'tenant_rep', 'a7000000-0000-4000-8000-0000000007a1'),
  ('b7000000-0000-4000-8000-00000000e001', 'b7000000-0000-4000-8000-000000000000', 'b7100000-0000-4000-8000-000000000001', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values
  ('a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-000000000000', 'BA A1'), ('a7000000-0000-4000-8000-0000000000b2', 'a7000000-0000-4000-8000-000000000000', 'BA A2'),
  ('b7000000-0000-4000-8000-0000000000b1', 'b7000000-0000-4000-8000-000000000000', 'BA B1');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-00000000e002', 'a7000000-0000-4000-8000-0000000000b1'),
  ('a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-00000000e003', 'a7000000-0000-4000-8000-0000000000b2');
insert into public.floors (id, organization_id, building_id, label) values
  ('a7000000-0000-4000-8000-0000000000f1', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'BA L1'),
  ('a7000000-0000-4000-8000-0000000000f2', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b2', 'BA A2 L1'),
  ('b7000000-0000-4000-8000-0000000000f1', 'b7000000-0000-4000-8000-000000000000', 'b7000000-0000-4000-8000-0000000000b1', 'BA B L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000000f1', 'Office 101', 'office'),
  ('a7000000-0000-4000-8000-0000000005b1', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b2', 'a7000000-0000-4000-8000-0000000000f2', 'A2 Office', 'office'),
  ('b7000000-0000-4000-8000-0000000005a1', 'b7000000-0000-4000-8000-000000000000', 'b7000000-0000-4000-8000-0000000000b1', 'b7000000-0000-4000-8000-0000000000f1', 'B Office', 'office');
insert into public.issue_categories (id, organization_id, key, label) values
  ('a7000000-0000-4000-8000-0000000000c1', 'a7000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning'),
  ('b7000000-0000-4000-8000-0000000000c1', 'b7000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
-- 9101..9109: building A1. 9101 has a reporter email and tenant attribution (notification checks).
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email, tenant_company_id_at_report) values
  ('a7000000-0000-4000-8000-000000009101', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA1', 'staff', 'PRIVATE-ONE warm (synthetic)', 'reported', 'one@example.test', 'a7000000-0000-4000-8000-0000000007a1'),
  ('a7000000-0000-4000-8000-000000009102', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA2', 'staff', 'PRIVATE-TWO warm (synthetic)', 'reported', null, null),
  ('a7000000-0000-4000-8000-000000009103', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA3', 'staff', 'Already acknowledged (synthetic)', 'acknowledged', null, null),
  ('a7000000-0000-4000-8000-000000009104', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA4', 'staff', 'Being worked on (synthetic)', 'in_progress', null, null),
  ('a7000000-0000-4000-8000-000000009105', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA5', 'staff', 'Will be cancelled (synthetic)', 'reported', null, null),
  ('a7000000-0000-4000-8000-000000009106', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA6', 'staff', 'Will be closed (synthetic)', 'reported', null, null),
  ('a7000000-0000-4000-8000-000000009107', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA7', 'staff', 'Will be unlinked (synthetic)', 'reported', null, null),
  ('a7000000-0000-4000-8000-000000009108', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA8', 'staff', 'Never linked (synthetic)', 'reported', null, null),
  ('a7000000-0000-4000-8000-000000009109', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAAA9', 'staff', 'Changes meanwhile (synthetic)', 'reported', null, null),
  ('a7000000-0000-4000-8000-0000000091c0', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b1', 'a7000000-0000-4000-8000-0000000005a1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAACC0', 'staff', 'Control: single acknowledgment (synthetic)', 'reported', 'ctl@example.test', 'a7000000-0000-4000-8000-0000000007a1'),
  ('a7000000-0000-4000-8000-000000009201', 'a7000000-0000-4000-8000-000000000000', 'a7000000-0000-4000-8000-0000000000b2', 'a7000000-0000-4000-8000-0000000005b1', 'a7000000-0000-4000-8000-0000000000c1', 'R-BAAB21', 'staff', 'Other building (synthetic)', 'reported', null, null),
  ('b7000000-0000-4000-8000-000000009101', 'b7000000-0000-4000-8000-000000000000', 'b7000000-0000-4000-8000-0000000000b1', 'b7000000-0000-4000-8000-0000000005a1', 'b7000000-0000-4000-8000-0000000000c1', 'R-BABBB1', 'staff', 'Other org (synthetic)', 'reported', null, null);

-- The incident (created by the building manager): links 9101–9107 and 9109.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.incident_create('a7000000-0000-4000-8000-0000000000b1', 'Level 1 cooling', null, array[
  'a7000000-0000-4000-8000-000000009101', 'a7000000-0000-4000-8000-000000009102', 'a7000000-0000-4000-8000-000000009103',
  'a7000000-0000-4000-8000-000000009104', 'a7000000-0000-4000-8000-000000009105', 'a7000000-0000-4000-8000-000000009106',
  'a7000000-0000-4000-8000-000000009107', 'a7000000-0000-4000-8000-000000009109']::uuid[]) $$, 'fixture incident created');
select lives_ok($$ select public.incident_unlink((select id from public.incidents where organization_id = 'a7000000-0000-4000-8000-000000000000'), 'a7000000-0000-4000-8000-000000009107', 'Different fault') $$, 'fixture: one report unlinked');
reset role;
set local request.jwt.claims to '';
-- Fixture only (superuser): linked reports that are later cancelled or closed.
update public.tickets set status = 'cancelled', cancelled_at = now() where id = 'a7000000-0000-4000-8000-000000009105';
update public.tickets set status = 'closed', closed_at = now(), closure_type = 'management_reviewed', closed_by_kind = 'staff' where id = 'a7000000-0000-4000-8000-000000009106';
create temporary table ba_before on commit drop as
  select (select count(*) from public.ticket_events e where e.organization_id = 'a7000000-0000-4000-8000-000000000000') as events,
         (select count(*) from public.incident_events e where e.organization_id = 'a7000000-0000-4000-8000-000000000000') as incident_events;
grant select on ba_before to authenticated;

-- ===== Linking changes nothing =====
select is((select string_agg(reference || '=' || status::text, ',' order by reference) from public.tickets
            where id in ('a7000000-0000-4000-8000-000000009101', 'a7000000-0000-4000-8000-000000009102', 'a7000000-0000-4000-8000-000000009109')),
  'R-BAAAA1=reported,R-BAAAA2=reported,R-BAAAA9=reported', 'linking reports into an incident does not acknowledge them');

-- ===== Authorisation: preview =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.incident_acknowledgment_preview((select id from public.incidents where organization_id = 'a7000000-0000-4000-8000-000000000000'))), 0, 'technicians get no preview');
select is((select count(*)::int from public.incident_acknowledgment_preview('a7000000-0000-4000-8000-00000000f001')), 0, 'unknown incidents reveal nothing');
reset role;
set local request.jwt.claims to '';
-- Ids are fixed here so forbidden callers (who can't read incidents) can be tested directly.
create temporary table ba_inc on commit drop as select id from public.incidents where organization_id = 'a7000000-0000-4000-8000-000000000000';
grant select on ba_inc to authenticated, anon;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.incident_acknowledgment_preview((select id from ba_inc))), 0, 'technicians get no preview even with the real incident id');
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.incident_acknowledgment_preview((select id from ba_inc))), 0, 'tenant representatives get no preview');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.incident_acknowledgment_preview((select id from ba_inc))), 0, 'managers of another building get no preview');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"b7100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.incident_acknowledgment_preview((select id from ba_inc))), 0, 'other organisations get no preview');
reset role;
set local request.jwt.claims to '';

-- ===== Preview: eligibility and reasons =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select string_agg(reference || ':' || eligible::text || ':' || coalesce(reason, '-'), ',' order by reference) from public.incident_acknowledgment_preview((select id from ba_inc))),
  'R-BAAAA1:true:-,R-BAAAA2:true:-,R-BAAAA3:false:already_acknowledged,R-BAAAA4:false:already_acknowledged,R-BAAAA5:false:cancelled,R-BAAAA6:false:closed,R-BAAAA9:true:-',
  'the preview lists active linked reports: reported ones eligible, others skipped with a reason (unlinked ones not listed)');
reset role;
set local request.jwt.claims to '';

-- ===== Authorisation: execute (nothing written by refused calls) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'technicians cannot bulk acknowledge');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'tenant representatives cannot bulk acknowledge');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'a manager of another building cannot bulk acknowledge');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"b7100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'another organisation cannot bulk acknowledge');
reset role;
set local request.jwt.claims to '';
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'anonymous callers cannot bulk acknowledge');
select throws_ok($$ select * from public.incident_acknowledgment_preview((select id from ba_inc)) $$, '42501', null, 'anonymous callers cannot preview');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], null) $$, 'TK005', null, 'an idempotency key is required');
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array[]::uuid[], 'a7000000-0000-4000-8000-00000000aa02') $$, 'TK005', null, 'at least one report must be selected');
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array(select gen_random_uuid() from generate_series(1, 51)), 'a7000000-0000-4000-8000-00000000ab02') $$, 'TK005', null, 'at most 50 reports per run');
reset role;
set local request.jwt.claims to '';
select is((select count(*) from public.ticket_events where organization_id = 'a7000000-0000-4000-8000-000000000000'), (select events from ba_before), 'refused calls wrote no ticket events');
select is((select count(*) from public.incident_events where organization_id = 'a7000000-0000-4000-8000-000000000000'), (select incident_events from ba_before), 'refused calls wrote no incident events');
select is((select status::text from public.tickets where id = 'a7000000-0000-4000-8000-000000009101'), 'reported', 'refused calls changed no status');

-- ===== Control: one ordinary single acknowledgment (what each bulk transition must equal) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_acknowledge('a7000000-0000-4000-8000-0000000091c0') $$, 'control: a single acknowledgment');
-- Status changes between preview and execution: another manager acknowledges 9109 individually.
select lives_ok($$ select public.ticket_acknowledge('a7000000-0000-4000-8000-000000009109') $$, 'meanwhile, R-BAAAA9 is acknowledged on its own');
reset role;
set local request.jwt.claims to '';

-- ===== Execute =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
create temporary table ba_first on commit drop as
  select * from public.incident_acknowledge((select id from ba_inc), array[
    'a7000000-0000-4000-8000-000000009101', 'a7000000-0000-4000-8000-000000009102', 'a7000000-0000-4000-8000-000000009103',
    'a7000000-0000-4000-8000-000000009104', 'a7000000-0000-4000-8000-000000009105', 'a7000000-0000-4000-8000-000000009106',
    'a7000000-0000-4000-8000-000000009107', 'a7000000-0000-4000-8000-000000009108', 'a7000000-0000-4000-8000-000000009109',
    'a7000000-0000-4000-8000-000000009201', 'b7000000-0000-4000-8000-000000009101', 'a7000000-0000-4000-8000-000000009101']::uuid[],
    'a7000000-0000-4000-8000-00000000aa03');
reset role;
set local request.jwt.claims to '';
select is((select string_agg(coalesce(reference, '(hidden)') || '=' || outcome || coalesce(':' || reason, ''), ',' order by reference nulls last, reason) from ba_first),
  'R-BAAAA1=acknowledged,R-BAAAA2=acknowledged,R-BAAAA3=skipped:already_acknowledged,R-BAAAA4=skipped:already_acknowledged,R-BAAAA5=skipped:cancelled,R-BAAAA6=skipped:closed,R-BAAAA7=skipped:not_linked,R-BAAAA8=skipped:not_linked,R-BAAAA9=skipped:already_acknowledged,(hidden)=skipped:other_building,(hidden)=skipped:other_building',
  'eligible reports are acknowledged; every other selection is skipped with its reason (duplicates once)');
select ok((select bool_and(ticket_id is null) from ba_first where reason = 'other_building'), 'other building or organisation ids come back without id or reference');
select is((select string_agg(reference || '=' || status::text, ',' order by reference) from public.tickets where organization_id = 'a7000000-0000-4000-8000-000000000000' and id::text like 'a7000000-0000-4000-8000-0000000091%' and id <> 'a7000000-0000-4000-8000-0000000091c0'),
  'R-BAAAA1=acknowledged,R-BAAAA2=acknowledged,R-BAAAA3=acknowledged,R-BAAAA4=in_progress,R-BAAAA5=cancelled,R-BAAAA6=closed,R-BAAAA7=reported,R-BAAAA8=reported,R-BAAAA9=acknowledged',
  'only eligible reports changed; closed, cancelled, later, unlinked and unlinked-elsewhere reports are untouched');
select is((select status::text from public.tickets where id = 'a7000000-0000-4000-8000-000000009201'), 'reported', 'the other building''s report is untouched');
select is((select status::text from public.tickets where id = 'b7000000-0000-4000-8000-000000009101'), 'reported', 'the other organisation''s report is untouched');
select ok((select acknowledged_at is not null from public.tickets where id = 'a7000000-0000-4000-8000-000000009101'), 'acknowledged_at is set as by a single acknowledgment');

-- Same per-ticket events and outbox rows as the control single acknowledgment.
select is((select string_agg(event_type || '/' || visibility::text || '/' || (data ->> 'from') || '>' || (data ->> 'to'), ',' order by id) from public.ticket_events where ticket_id = 'a7000000-0000-4000-8000-000000009101' and event_type <> 'ticket.incident_linked'),
          (select string_agg(event_type || '/' || visibility::text || '/' || (data ->> 'from') || '>' || (data ->> 'to'), ',' order by id) from public.ticket_events where ticket_id = 'a7000000-0000-4000-8000-0000000091c0'),
  'each acknowledged report gets exactly the ticket events of a single acknowledgment');
select is((select string_agg(event_type, ',' order by id) from public.ticket_events where ticket_id = 'a7000000-0000-4000-8000-000000009101' and event_type <> 'ticket.incident_linked'),
  'ticket.status_changed', 'one public status change per acknowledged report');
select is((select count(*)::int from notify.outbox where ticket_id = 'a7000000-0000-4000-8000-000000009101'),
          (select count(*)::int from notify.outbox where ticket_id = 'a7000000-0000-4000-8000-0000000091c0'),
  'each acknowledged report gets the same outbox rows as a single acknowledgment (preferences apply identically)');
select is((select count(*)::int from public.ticket_events where ticket_id = 'a7000000-0000-4000-8000-000000009109' and event_type = 'ticket.status_changed'), 1, 'the report acknowledged meanwhile was not acknowledged twice');
select is((select count(*)::int from public.ticket_events where organization_id = 'a7000000-0000-4000-8000-000000000000'
             and ticket_id in ('a7000000-0000-4000-8000-000000009103', 'a7000000-0000-4000-8000-000000009104', 'a7000000-0000-4000-8000-000000009105', 'a7000000-0000-4000-8000-000000009106', 'a7000000-0000-4000-8000-000000009107', 'a7000000-0000-4000-8000-000000009108')
             and event_type not in ('ticket.incident_linked', 'ticket.incident_unlinked')), 0, 'skipped reports got no events');

-- No assignment, resolution or closure.
select is((select count(*)::int from public.ticket_assignments where organization_id = 'a7000000-0000-4000-8000-000000000000'), 0, 'no assignment is created');
select is((select count(*)::int from public.ticket_events where organization_id = 'a7000000-0000-4000-8000-000000000000' and event_type in ('ticket.resolved', 'ticket.closed', 'ticket.assignment_created')), 0, 'nothing is resolved, closed or assigned');
select is((select status::text from public.incidents where id = (select id from ba_inc)), 'open', 'the incident status is unchanged');

-- One incident event summarising the outcome, without occupants' data.
select is((select count(*)::int from public.incident_events where organization_id = 'a7000000-0000-4000-8000-000000000000' and event_type = 'incident.reports_acknowledged'), 1, 'one incident event records the bulk acknowledgment');
select is((select (data ->> 'acknowledged_count') || '/' || (data ->> 'skipped_count') || '/' || (data ->> 'other_building') from public.incident_events where organization_id = 'a7000000-0000-4000-8000-000000000000' and event_type = 'incident.reports_acknowledged'),
  '2/9/2', 'the event summarises acknowledged and skipped counts');
select ok((select data::text !~ 'PRIVATE|SECRET-TENANT|example.test|R-BAAB21|R-BABBB1|a7000000-0000-4000-8000-000000009201|b7000000-0000-4000-8000-000000009101' and actor_user_id = 'a7100000-0000-4000-8000-000000000002'
           from public.incident_events where organization_id = 'a7000000-0000-4000-8000-000000000000' and event_type = 'incident.reports_acknowledged'),
  'the summary holds no descriptions, contacts, tenants or other buildings'' tickets, and names its actor');

-- ===== Idempotent retry =====
create temporary table ba_events_after on commit drop as
  select (select count(*) from public.ticket_events where organization_id = 'a7000000-0000-4000-8000-000000000000') as events,
         (select count(*) from public.incident_events where organization_id = 'a7000000-0000-4000-8000-000000000000') as incident_events,
         (select count(*) from notify.outbox where organization_id = 'a7000000-0000-4000-8000-000000000000') as outbox;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000001","role":"authenticated"}';
create temporary table ba_retry on commit drop as
  select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009108']::uuid[], 'a7000000-0000-4000-8000-00000000aa03');
reset role;
set local request.jwt.claims to '';
select is((select string_agg(coalesce(ticket_id::text, '-') || '=' || outcome || coalesce(':' || reason, ''), ',' order by ticket_id nulls last, reason) from ba_retry),
          (select string_agg(coalesce(ticket_id::text, '-') || '=' || outcome || coalesce(':' || reason, ''), ',' order by ticket_id nulls last, reason) from ba_first),
  'repeating the request with the same key returns the original result');
select is((select count(*) from public.ticket_events where organization_id = 'a7000000-0000-4000-8000-000000000000'), (select events from ba_events_after), 'the retry wrote no ticket events');
select is((select count(*) from public.incident_events where organization_id = 'a7000000-0000-4000-8000-000000000000'), (select incident_events from ba_events_after), 'the retry wrote no incident events');
select is((select count(*) from notify.outbox where organization_id = 'a7000000-0000-4000-8000-000000000000'), (select outbox from ba_events_after), 'the retry queued no notifications');

-- A new key on the same selection now finds nothing eligible (already acknowledged).
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select string_agg(outcome || ':' || reason, ',') from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa04')),
  'skipped:already_acknowledged', 'a second run with a new key never acknowledges twice');
reset role;
set local request.jwt.claims to '';

-- A closed incident refuses new bulk acknowledgments (as other incident operations).
update public.incidents set status = 'closed', closed_at = now() where id = (select id from ba_inc);
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa05') $$, 'TK001', null, 'a closed incident refuses bulk acknowledgment');
select is((select count(*)::int from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000aa03')), 11, 'an earlier request can still be replayed after closure');
reset role;
set local request.jwt.claims to '';

-- Direct writes stay impossible.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ insert into public.incident_events (organization_id, incident_id, event_type) select organization_id, id, 'incident.reports_acknowledged' from public.incidents $$, '42501', null, 'no direct incident event writes');
reset role;
set local request.jwt.claims to '';

-- ===== A key already used by another incident action is refused (independent review, GEN-013C) =====
-- Fixture only (superuser): a publication event holding key ab01, as incident_publish_update writes.
insert into public.incident_events (organization_id, incident_id, event_type, actor_user_id, idempotency_key, data)
select organization_id, id, 'incident.update_published', 'a7100000-0000-4000-8000-000000000002', 'a7000000-0000-4000-8000-00000000ab01', '{"recipients": 2}'::jsonb
  from public.incidents where organization_id = 'a7000000-0000-4000-8000-000000000000';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a7100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select * from public.incident_acknowledge((select id from ba_inc), array['a7000000-0000-4000-8000-000000009101']::uuid[], 'a7000000-0000-4000-8000-00000000ab01') $$, 'TK005', null, 'a key already used by another action is refused, not replayed as an empty success');
reset role;
set local request.jwt.claims to '';

select * from finish();
rollback;
