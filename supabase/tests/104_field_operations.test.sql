-- FIELD-001 G1 to G3: personnel independent of accounts, manager coordination records, on-behalf
-- attribution, concurrency, history, isolation, notification routing. Runs as the real roles;
-- self-contained synthetic fixture; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ===== Synthetic fixture =====
insert into auth.users (id, email, aud, role) values
  ('d2000000-0000-4000-8000-000000000001', 'f.admin@example.test', 'authenticated', 'authenticated'),
  ('d2000000-0000-4000-8000-000000000002', 'f.manager.a@example.test', 'authenticated', 'authenticated'),
  ('d2000000-0000-4000-8000-000000000003', 'f.tech@example.test', 'authenticated', 'authenticated'),
  ('d2000000-0000-4000-8000-000000000009', 'g.admin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('d2000000-0000-4000-8000-000000000000', 'field-org', 'Field Org (synthetic)'),
  ('d2000000-0000-4000-8000-0000000000ff', 'field-other', 'Field Other Org (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role) values
  ('d2000000-0000-4000-8000-0000000000e1', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-000000000001', 'org_admin'),
  ('d2000000-0000-4000-8000-0000000000e2', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-000000000002', 'building_manager'),
  ('d2000000-0000-4000-8000-0000000000e3', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-000000000003', 'technician'),
  ('d2000000-0000-4000-8000-0000000000e9', 'd2000000-0000-4000-8000-0000000000ff', 'd2000000-0000-4000-8000-000000000009', 'org_admin');
insert into public.buildings (id, organization_id, name) values
  ('d2000000-0000-4000-8000-0000000000b1', 'd2000000-0000-4000-8000-000000000000', 'Field A'),
  ('d2000000-0000-4000-8000-0000000000b2', 'd2000000-0000-4000-8000-000000000000', 'Field B');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('d2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000e2', 'd2000000-0000-4000-8000-0000000000b1');
insert into public.floors (id, organization_id, building_id, label) values
  ('d2000000-0000-4000-8000-0000000000f1', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b1', 'A L1'),
  ('d2000000-0000-4000-8000-0000000000f2', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b2', 'B L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('d2000000-0000-4000-8000-0000000005a1', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b1', 'd2000000-0000-4000-8000-0000000000f1', 'A Office', 'office'),
  ('d2000000-0000-4000-8000-0000000005b1', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b2', 'd2000000-0000-4000-8000-0000000000f2', 'B Office', 'office');
insert into public.issue_categories (id, organization_id, key, label) values
  ('d2000000-0000-4000-8000-0000000000c1', 'd2000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status) values
  ('d2000000-0000-4000-8000-00000000a001', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b1', 'd2000000-0000-4000-8000-0000000005a1', 'd2000000-0000-4000-8000-0000000000c1', 'R-FXDA01', 'staff', 'Field ticket 1', 'reported'),
  ('d2000000-0000-4000-8000-00000000a002', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b1', 'd2000000-0000-4000-8000-0000000005a1', 'd2000000-0000-4000-8000-0000000000c1', 'R-FXDA02', 'staff', 'Field ticket 2', 'reported'),
  ('d2000000-0000-4000-8000-00000000a003', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b1', 'd2000000-0000-4000-8000-0000000005a1', 'd2000000-0000-4000-8000-0000000000c1', 'R-FXDA03', 'staff', 'Field ticket 3', 'reported'),
  ('d2000000-0000-4000-8000-00000000a004', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b1', 'd2000000-0000-4000-8000-0000000005a1', 'd2000000-0000-4000-8000-0000000000c1', 'R-FXDA04', 'staff', 'Field ticket 4', 'reported'),
  ('d2000000-0000-4000-8000-00000000b001', 'd2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000b2', 'd2000000-0000-4000-8000-0000000005b1', 'd2000000-0000-4000-8000-0000000000c1', 'R-FXDB01', 'staff', 'Field ticket B', 'reported');
-- Workforce: account holder, two internal people without accounts, an independent external
-- technician, an external company through its responsible contact, and an inactive person.
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name, company_name, phone, email, is_active) values
  ('d2000000-0000-4000-8000-0000000000d1', 'd2000000-0000-4000-8000-000000000000', 'staff', 'd2000000-0000-4000-8000-0000000000e3', 'Tech With Account', null, null, null, true),
  ('d2000000-0000-4000-8000-0000000000d2', 'd2000000-0000-4000-8000-000000000000', 'staff', null, 'Basic Phone Technician', null, '+256 700 000 201', null, true),
  ('d2000000-0000-4000-8000-0000000000d3', 'd2000000-0000-4000-8000-000000000000', 'staff', null, 'No Phone Technician', null, null, null, true),
  ('d2000000-0000-4000-8000-0000000000d4', 'd2000000-0000-4000-8000-000000000000', 'contractor', null, 'Independent Electrician', null, '+256 700 000 202', 'electrician@example.test', true),
  ('d2000000-0000-4000-8000-0000000000d5', 'd2000000-0000-4000-8000-000000000000', 'contractor', null, 'Duty Contact', 'Cool Air Co (synthetic)', '+256 700 000 203', 'dispatch@example.test', true),
  ('d2000000-0000-4000-8000-0000000000d6', 'd2000000-0000-4000-8000-000000000000', 'staff', null, 'Former Technician', null, null, null, false),
  ('d2000000-0000-4000-8000-0000000000d7', 'd2000000-0000-4000-8000-000000000000', 'staff', null, 'Facilities Team (supervisor)', null, '+256 700 000 204', 'facilities@example.test', true);
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
select 'd2000000-0000-4000-8000-000000000000', id, 'd2000000-0000-4000-8000-0000000000b1' from public.maintenance_personnel
 where organization_id = 'd2000000-0000-4000-8000-000000000000';
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values
  ('d2000000-0000-4000-8000-000000000000', 'd2000000-0000-4000-8000-0000000000d1', 'd2000000-0000-4000-8000-0000000000b2');

-- ===== Signatures: no overloads left behind =====
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private') and p.proname in ('ticket_start_work', 'ticket_resolve', 'ticket_add_note')),
  6, 'exactly one public and one private signature each for start, resolve and note (no bypassing overload)');

-- ===== Manager A works building A =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"d2000000-0000-4000-8000-000000000002","role":"authenticated"}';

-- G1: an internal person without an account is assignable; the event snapshots who they are.
select lives_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a001', 'd2000000-0000-4000-8000-0000000000d2') $$,
  'a manager assigns an internal technician who has no account (basic phone)');
select results_eq($$ select data->>'name', data->>'relationship', (data->>'has_account')::boolean from public.ticket_events
                     where ticket_id = 'd2000000-0000-4000-8000-00000000a001' and event_type = 'ticket.assignment_created' $$,
  $$ values ('Basic Phone Technician'::text, 'internal'::text, false) $$, 'the assignment records name, relationship and that there is no account');
select throws_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a002', 'd2000000-0000-4000-8000-0000000000d6') $$,
  'TK003', null, 'an inactive person cannot receive a new assignment');
select lives_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a002', 'd2000000-0000-4000-8000-0000000000d5') $$,
  'an external company is assigned through its responsible contact');
select lives_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a003', 'd2000000-0000-4000-8000-0000000000d1') $$,
  'a technician with an account is assigned');
select lives_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a004', 'd2000000-0000-4000-8000-0000000000d7') $$,
  'an internal maintenance team is assigned through its supervisor (no account)');
reset role;
set local request.jwt.claims to '';

-- Notification routing: account -> assignee; no account with email -> contact email; no account and
-- no email -> nothing queued (so nothing can claim delivery).
select is((select count(*)::int from notify.outbox where ticket_id = 'd2000000-0000-4000-8000-00000000a001' and event_type = 'assignment_created'),
  0, 'no notification is queued for a person with no account and no email');
select results_eq($$ select recipient_kind from notify.outbox where ticket_id = 'd2000000-0000-4000-8000-00000000a002' and event_type = 'assignment_created' $$,
  $$ values ('contractor'::text) $$, 'the external company contact is notified at the email on record');
select results_eq($$ select recipient_kind from notify.outbox where ticket_id = 'd2000000-0000-4000-8000-00000000a003' and event_type = 'assignment_created' $$,
  $$ values ('assignee'::text) $$, 'the account holder is notified through the account');
select results_eq($$ select recipient_kind from notify.outbox where ticket_id = 'd2000000-0000-4000-8000-00000000a004' and event_type = 'assignment_created' $$,
  $$ values ('contractor'::text) $$, 'an internal team without accounts is notified at its email on record (classification does not decide routing)');

select id as asg1 from public.ticket_assignments where ticket_id = 'd2000000-0000-4000-8000-00000000a001' and ended_at is null \gset

set local role authenticated;
set local request.jwt.claims to '{"sub":"d2000000-0000-4000-8000-000000000002","role":"authenticated"}';
-- G2: coordination records (optional; no state change).
select lives_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a001', %L, 'instructions_given', 'phone', 'Called at 09:10, explained the leak') $$, :'asg1'),
  'the manager records that instructions were given by phone');
select lives_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a001', %L, 'work_accepted', 'phone') $$, :'asg1'),
  'the manager records that the technician accepted the work');
select is((select status::text from public.tickets where id = 'd2000000-0000-4000-8000-00000000a001'), 'assigned',
  'coordination records never change the request status');
select throws_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a001', %L, 'telepathy', 'phone') $$, :'asg1'),
  'TK005', null, 'an unknown coordination kind is refused');
select throws_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a001', %L, 'progress_reported', 'pigeon') $$, :'asg1'),
  'TK005', null, 'an unknown channel is refused');

-- G3: on-behalf start and resolve, recorded by the manager for the basic-phone technician.
select lives_ok(format($$ select public.ticket_start_work('d2000000-0000-4000-8000-00000000a001', %L, 'phone') $$, :'asg1'),
  'the manager starts the work on behalf of the technician, as reported by phone');
select throws_ok($$ select public.ticket_add_note('d2000000-0000-4000-8000-00000000a001', 'note', null, 'phone') $$,
  'TK005', null, 'a channel without the assignment it refers to is refused');
select lives_ok(format($$ select public.ticket_resolve('d2000000-0000-4000-8000-00000000a001', 'Replaced the valve, tested', %L, 'in_person') $$, :'asg1'),
  'the manager records the resolution reported in person');
reset role;
set local request.jwt.claims to '';

select results_eq($$ select actor_user_id, data->'on_behalf'->>'name', data->'on_behalf'->>'channel', data->'on_behalf'->>'assignment_id'
                       from public.ticket_events where ticket_id = 'd2000000-0000-4000-8000-00000000a001' and event_type = 'ticket.resolved' $$,
  format($$ values ('d2000000-0000-4000-8000-000000000002'::uuid, 'Basic Phone Technician'::text, 'in_person'::text, %L::text) $$, :'asg1'),
  'the resolution names the manager as actor and the technician and channel as source');
select results_eq($$ select data->>'kind', data->>'action', data->>'channel', data->'assignee'->>'name' from public.ticket_events
                       where ticket_id = 'd2000000-0000-4000-8000-00000000a001' and event_type = 'ticket.coordination_recorded' order by id $$,
  $$ values ('instructions_given'::text, null::text, 'phone'::text, 'Basic Phone Technician'::text),
            ('work_accepted', null, 'phone', 'Basic Phone Technician'),
            ('progress_reported', 'work_started', 'phone', 'Basic Phone Technician') $$,
  'instructions, acceptance and the reported start are separate, attributed records');
select is_empty($$ select 1 from public.ticket_events where ticket_id = 'd2000000-0000-4000-8000-00000000a001'
                     and visibility = 'public' and (data ? 'on_behalf' or data ? 'assignee' or data::text like '%Basic Phone%') $$,
  'no public (occupant-visible) event carries names, sources or channels');
select is_empty($$ select 1 from public.ticket_events where ticket_id = 'd2000000-0000-4000-8000-00000000a001'
                     and event_type = 'ticket.coordination_recorded' and visibility <> 'internal' $$,
  'coordination records are internal');

-- History survives later changes: a rename does not rewrite what was recorded.
update public.maintenance_personnel set display_name = 'Renamed Technician' where id = 'd2000000-0000-4000-8000-0000000000d2';
select is((select data->'on_behalf'->>'name' from public.ticket_events where ticket_id = 'd2000000-0000-4000-8000-00000000a001' and event_type = 'ticket.resolved'),
  'Basic Phone Technician', 'history keeps the name as it was when the work was recorded');

-- ===== Concurrency: a reassignment invalidates the old assignment id =====
select id as asg2 from public.ticket_assignments where ticket_id = 'd2000000-0000-4000-8000-00000000a002' and ended_at is null \gset
set local role authenticated;
set local request.jwt.claims to '{"sub":"d2000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a002', 'd2000000-0000-4000-8000-0000000000d3', 'd2000000-0000-4000-8000-0000000000d5') $$,
  'the request is reassigned to the technician without a phone');
select throws_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a002', %L, 'progress_reported', 'phone') $$, :'asg2'),
  'TK004', null, 'a record for the previous assignment is refused after reassignment (no wrong attribution)');
select throws_ok(format($$ select public.ticket_start_work('d2000000-0000-4000-8000-00000000a002', %L, 'phone') $$, :'asg2'),
  'TK004', null, 'an on-behalf start for the previous assignment is refused');
select id as asg3 from public.ticket_assignments where ticket_id = 'd2000000-0000-4000-8000-00000000a002' and ended_at is null \gset
select lives_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a002', %L, 'instructions_given', 'in_person') $$, :'asg3'),
  'instructions given in person to the technician without a phone');

-- Deactivating the company contact (its assignment ended by the reassignment) keeps history.
reset role;
set local request.jwt.claims to '';
update public.maintenance_personnel set is_active = false where id = 'd2000000-0000-4000-8000-0000000000d5';
select results_eq($$ select count(*)::int, count(*) filter (where ended_at is not null)::int from public.ticket_assignments
                       where personnel_id = 'd2000000-0000-4000-8000-0000000000d5' $$,
  $$ values (1, 1) $$, 'a deactivated contact keeps its (ended) assignment history');
select is((select data->>'name' from public.ticket_events where ticket_id = 'd2000000-0000-4000-8000-00000000a002'
           and event_type = 'ticket.assignment_created' order by id limit 1), 'Duty Contact',
  'the original assignment still shows who it was');
set local role authenticated;
set local request.jwt.claims to '{"sub":"d2000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a002', 'd2000000-0000-4000-8000-0000000000d5', 'd2000000-0000-4000-8000-0000000000d3') $$,
  'TK003', null, 'the deactivated contact cannot receive new work');

-- ===== Isolation =====
select throws_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000b001', 'd2000000-0000-4000-8000-0000000000d1') $$,
  '42501', null, 'a manager of building A cannot assign in building B');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"d2000000-0000-4000-8000-000000000009","role":"authenticated"}';
select throws_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a002', %L, 'work_accepted', 'phone') $$, :'asg3'),
  '42501', null, 'another organisation cannot record coordination');
select throws_ok($$ select public.ticket_assign('d2000000-0000-4000-8000-00000000a003', 'd2000000-0000-4000-8000-0000000000d2') $$,
  '42501', null, 'another organisation cannot assign');
reset role;
set local request.jwt.claims to '';

-- ===== The assignee with an account records their own work; on-behalf is a manager action =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"d2000000-0000-4000-8000-000000000003","role":"authenticated"}';
select id as asg4 from public.ticket_assignments where ticket_id = 'd2000000-0000-4000-8000-00000000a003' and ended_at is null \gset
select throws_ok(format($$ select public.ticket_start_work('d2000000-0000-4000-8000-00000000a003', %L, 'phone') $$, :'asg4'),
  '42501', null, 'a technician cannot record on behalf of anyone');
select throws_ok(format($$ select public.ticket_record_coordination('d2000000-0000-4000-8000-00000000a003', %L, 'work_accepted', 'phone') $$, :'asg4'),
  '42501', null, 'coordination records are a manager action');
select lives_ok($$ select public.ticket_start_work('d2000000-0000-4000-8000-00000000a003') $$, 'the digital technician starts their own work');
select lives_ok($$ select public.ticket_resolve('d2000000-0000-4000-8000-00000000a003', 'Fixed it myself') $$, 'and resolves it');
reset role;
set local request.jwt.claims to '';
select results_eq($$ select actor_user_id, data ? 'on_behalf' from public.ticket_events
                       where ticket_id = 'd2000000-0000-4000-8000-00000000a003' and event_type = 'ticket.resolved' $$,
  $$ values ('d2000000-0000-4000-8000-000000000003'::uuid, false) $$, 'self-recorded work names the technician as actor and no on-behalf source');

select * from finish();
rollback;
