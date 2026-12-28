-- COMM-001: customer operational acceptance, Tegeeza technical readiness and the informational
-- go-live status. Separation of the three records, scope integrity, withdrawal, staleness,
-- verified-vs-attested, immutability and access. Real reviewer logins are proven in
-- tests/integration/commercial.test.ts. Self-contained synthetic fixture; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
grant usage on schema extensions to commercial_owner, readiness_owner;

-- ===== Synthetic fixture =====
insert into auth.users (id, email, aud, role) values
  ('e4000000-0000-4000-8000-000000000001', 'act.admin@example.test', 'authenticated', 'authenticated'),
  ('e4000000-0000-4000-8000-000000000002', 'act.manager@example.test', 'authenticated', 'authenticated'),
  ('e4000000-0000-4000-8000-000000000009', 'act.other.admin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('e4000000-0000-4000-8000-0000000000a0', 'act-org-a', 'Activation Org A (synthetic)'),
  ('e4000000-0000-4000-8000-0000000000b0', 'act-org-b', 'Activation Org B (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role) values
  ('e4000000-0000-4000-8000-0000000000e1', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-000000000001', 'org_admin'),
  ('e4000000-0000-4000-8000-0000000000e2', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-000000000002', 'building_manager'),
  ('e4000000-0000-4000-8000-0000000000e9', 'e4000000-0000-4000-8000-0000000000b0', 'e4000000-0000-4000-8000-000000000009', 'org_admin');
insert into public.buildings (id, organization_id, name, emergency_message) values
  ('e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-0000000000a0', 'Act A1', 'Call the front desk on the ground floor.'),
  ('e4000000-0000-4000-8000-00000000ba02', 'e4000000-0000-4000-8000-0000000000a0', 'Act A2', null),
  ('e4000000-0000-4000-8000-00000000bb01', 'e4000000-0000-4000-8000-0000000000b0', 'Act B1', null);
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-0000000000e2', 'e4000000-0000-4000-8000-00000000ba01');
insert into public.floors (id, organization_id, building_id, label) values
  ('e4000000-0000-4000-8000-00000000fa01', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'L1'),
  ('e4000000-0000-4000-8000-00000000fa02', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba02', 'L1'),
  ('e4000000-0000-4000-8000-00000000fb01', 'e4000000-0000-4000-8000-0000000000b0', 'e4000000-0000-4000-8000-00000000bb01', 'L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('e4000000-0000-4000-8000-00000000c001', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-00000000fa01', 'Office 1', 'office'),
  ('e4000000-0000-4000-8000-00000000c101', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba02', 'e4000000-0000-4000-8000-00000000fa02', 'Office A2', 'office'),
  ('e4000000-0000-4000-8000-00000000cb01', 'e4000000-0000-4000-8000-0000000000b0', 'e4000000-0000-4000-8000-00000000bb01', 'e4000000-0000-4000-8000-00000000fb01', 'Office B1', 'office');
insert into public.location_tokens (organization_id, building_id, space_id, token_hash) values
  ('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-00000000c001', extensions.digest('act-loc-a1', 'sha256'));
insert into public.maintenance_personnel (id, organization_id, kind, display_name) values
  ('e4000000-0000-4000-8000-00000000d001', 'e4000000-0000-4000-8000-0000000000a0', 'staff', 'A1 Technician (no account)');
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values
  ('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000d001', 'e4000000-0000-4000-8000-00000000ba01');
insert into public.issue_categories (id, organization_id, key, label) values
  ('e4000000-0000-4000-8000-0000000000c1', 'e4000000-0000-4000-8000-0000000000a0', 'other', 'Other');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status) values
  ('e4000000-0000-4000-8000-00000000a001', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-00000000c001', 'e4000000-0000-4000-8000-0000000000c1', 'R-ACTA01', 'staff', 'Acceptance test request (synthetic)', 'reported'),
  ('e4000000-0000-4000-8000-00000000a002', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba02', 'e4000000-0000-4000-8000-00000000c101', 'e4000000-0000-4000-8000-0000000000c1', 'R-ACTA02', 'staff', 'Request in another building', 'reported');

-- ===== Customer operational acceptance =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"e4000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') $$,
  '42501', null, 'a building manager cannot accept operations (customer administrator only)');
set local request.jwt.claims to '{"sub":"e4000000-0000-4000-8000-000000000009","role":"authenticated"}';
select throws_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') $$,
  '42501', null, 'another organisation''s administrator cannot accept for this building');
select throws_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000b0', 'e4000000-0000-4000-8000-00000000ba01') $$,
  '42501', null, 'a building cannot be accepted under a different organisation');
set local request.jwt.claims to '{"sub":"e4000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-00000000a002') $$,
  '23503', null, 'an acceptance-test request from another building is refused (composite scope)');
select lives_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-00000000a001') $$,
  'the customer administrator accepts operations for building A1 with its acceptance-test request');
select results_eq($$ select (checklist->>'reportable_spaces')::int, (checklist->>'active_location_codes')::int,
                            (checklist->>'building_managers_assigned')::int, (checklist->>'scoped_active_personnel')::int,
                            (checklist->>'emergency_guidance_set')::boolean, (checklist->>'complete')::boolean
                     from public.building_activations where building_id = 'e4000000-0000-4000-8000-00000000ba01' $$,
  $$ values (1, 1, 1, 1, true, true) $$, 'the checklist is computed from real records, not supplied by the caller');
select lives_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba02') $$,
  'A2 can be accepted even though it is incomplete (the record says so)');
select is((select (checklist->>'complete')::boolean from public.building_activations
           where building_id = 'e4000000-0000-4000-8000-00000000ba02' and withdrawn_at is null), false,
  'an incomplete building is recorded as incomplete: a timestamp alone is never readiness');
select throws_ok($$ update public.building_activations set checklist = '{}' $$, '42501', null,
  'customers cannot edit acceptance records directly');
select throws_ok($$ select public.building_go_live_status('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000bb01') $$,
  '42501', null, 'status for another organisation''s building is refused');
select is((select count(*)::int from public.building_activations), 2, 'the administrator sees their organisation''s acceptances');
set local request.jwt.claims to '{"sub":"e4000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.building_activations), 0, 'a building manager does not see acceptance records');
select throws_ok($$ select public.building_go_live_status('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') $$,
  '42501', null, 'a building manager cannot read the go-live status');
set local request.jwt.claims to '{"sub":"e4000000-0000-4000-8000-000000000009","role":"authenticated"}';
select is((select count(*)::int from public.building_activations), 0, 'another organisation sees nothing');
reset role;
set local role anon;
select throws_ok($$ select public.building_go_live_status('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') $$,
  '42501', null, 'anon cannot read the go-live status');
reset role;

-- ===== Separation: no record stands in for another =====
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, false,
  'customer acceptance alone is not enough');
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'enforced')::boolean, false,
  'the status states that it is not enforced');
select ok((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'meaning') like 'Informational only.%',
  'the status explains that reporting and tracking do not depend on it');
select ok(not (private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ? 'live'),
  'the status never reports a building as "live"');

set local role commercial_owner;
insert into commercial.agreements (id, organization_id, status, billing_preference, starts_on)
values ('e4000000-0000-4000-8000-00000000aa01', 'e4000000-0000-4000-8000-0000000000a0', 'pilot', 'monthly', current_date - 5);
insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
values ('e4000000-0000-4000-8000-00000000aa01', 'e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01',
        (select id from commercial.plans where key = 'essential' and version = 1), 1, current_date - 5);
reset role;
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, false,
  'commercial subscription + customer acceptance without technical readiness is not enough');

set local role readiness_owner;
insert into readiness.technical_readiness (organization_id, building_id, verified_checks, verified_passed, attestations)
values ('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', '{"probe": {"passed": false}}', false,
        '{"hosted_validation": {"attested": true, "evidence": "staging run 1 (synthetic)"}}');
reset role;
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, false,
  'a readiness record whose verified checks failed does not count');
select is(private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') #>> '{technical_readiness,attestations,hosted_validation}',
  'attested, not verified', 'a human attestation is always reported as attested, never as verified');
set local role readiness_owner;
update readiness.technical_readiness set withdrawn_by_login = 'rd_pgtap', withdrawn_at = now(), withdrawn_reason = 'superseded in test'
where building_id = 'e4000000-0000-4000-8000-00000000ba01' and withdrawn_at is null;
insert into readiness.technical_readiness (organization_id, building_id, verified_checks, verified_passed)
values ('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', '{"probe": {"passed": true}}', true);
select throws_ok($$ update readiness.technical_readiness set verified_passed = true where withdrawn_at is not null $$,
  '42501', null, 'a readiness record cannot be edited (only withdrawn)');
select throws_ok($$ delete from readiness.technical_readiness $$, '42501', null, 'readiness records are never deleted');
reset role;
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, true,
  'all three records present, complete, current and verified');
set local role readiness_owner;
select is((select count(*)::int from readiness.technical_readiness where building_id = 'e4000000-0000-4000-8000-00000000ba01'), 2,
  'the superseded readiness record is kept');
reset role;

-- Staleness: a configuration change after acceptance is reported, never auto-withdrawn.
insert into public.spaces (organization_id, building_id, floor_id, name, kind) values
  ('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'e4000000-0000-4000-8000-00000000fa01', 'Office 2', 'office');
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') #>> '{customer_acceptance,stale}')::boolean, true,
  'adding a space after acceptance marks the acceptance stale');
select is((private.building_go_live_status_internal('e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, false,
  'a stale acceptance needs renewal before all three are recorded');
select is((select count(*)::int from public.building_activations where building_id = 'e4000000-0000-4000-8000-00000000ba01' and withdrawn_at is null), 1,
  'the stale acceptance is not withdrawn automatically');

set local role authenticated;
set local request.jwt.claims to '{"sub":"e4000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ select public.building_accept_operations('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') $$,
  'the administrator renews the acceptance');
select is((public.building_go_live_status('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, true,
  'after renewal all three are recorded again (administrator view)');
select is((select count(*)::int from public.building_activations where building_id = 'e4000000-0000-4000-8000-00000000ba01'), 2,
  'the superseded acceptance is kept as history');
select lives_ok($$ select public.building_withdraw_acceptance('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'tenant fit-out in progress') $$,
  'the administrator withdraws the acceptance deliberately');
select throws_ok($$ select public.building_withdraw_acceptance('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01', 'again') $$,
  '22023', null, 'there is nothing left to withdraw');
select is((public.building_go_live_status('e4000000-0000-4000-8000-0000000000a0', 'e4000000-0000-4000-8000-00000000ba01') ->> 'all_three_recorded')::boolean, false,
  'withdrawal is reflected in the status');
reset role;
select is((select withdrawn_by from public.building_activations where withdrawn_reason = 'tenant fit-out in progress'),
  'e4000000-0000-4000-8000-000000000001'::uuid, 'withdrawal records who withdrew and why');
select throws_ok($$ update public.building_activations set withdrawn_reason = 'rewritten' where withdrawn_reason = 'tenant fit-out in progress' $$,
  '42501', null, 'a withdrawn acceptance cannot be rewritten');
select throws_ok($$ delete from public.building_activations $$, '42501', null, 'acceptance records are never deleted');

-- ===== Technical readiness identity and verified checks =====
create role rd_pgtap_probe nologin;
grant readiness_gateway to rd_pgtap_probe with inherit true, set false;
grant rd_pgtap_probe to postgres with inherit false, set true;
grant usage on schema extensions to rd_pgtap_probe;
select lives_ok($$ select readiness.reviewer_register('rd_pgtap_probe', 'Probe reviewer (synthetic)') $$, 'the database owner registers a reviewer login');
set local role rd_pgtap_probe;
select throws_ok($$ select readiness.record('e4000000-0000-4000-8000-00000000ba02') $$, '42501', null,
  'SET ROLE cannot impersonate a reviewer: identity is the authenticated session user');
reset role;
select ok((private.readiness_verified_checks('e4000000-0000-4000-8000-00000000ba01') ->> 'active_location_codes') is not null
          and (private.readiness_verified_checks('e4000000-0000-4000-8000-00000000ba01') #>> '{active_location_codes,passed}')::boolean,
  'verified checks are computed by the database');
select is((private.readiness_verified_checks('e4000000-0000-4000-8000-00000000ba02') #>> '{active_location_codes,passed}')::boolean, false,
  'a building with no active code fails that verified check');
select is((select count(*)::int from pg_catalog.jsonb_object_keys(private.readiness_verified_checks('e4000000-0000-4000-8000-00000000ba01')) k
           where k in ('hosted_validation', 'recovery_drill', 'security_review', 'legal_review')), 0,
  'hosted validation, recovery, security and legal review are never computed as verified checks');

select * from finish();
rollback;
