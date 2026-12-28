-- ACTIVATION-001: production activation safeguards. Deployment setting (fail closed; production
-- never observes), the intake page lookup and authoritative submission check, idempotent retries
-- after deactivation, prerequisites, warnings that never deactivate, append-only history, and
-- structural separation (tracking, staff, commercial and readiness code never touch the state).
-- Real personal-login activation, cross-organisation refusal and concurrency are proven in
-- tests/integration/activation.test.ts. Self-contained synthetic fixture; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
grant usage on schema extensions to commercial_owner, readiness_owner, activation_owner, intake_gateway;

-- ===== Synthetic fixture =====
insert into auth.users (id, email, aud, role) values
  ('e7000000-0000-4000-8000-000000000001', 'act7.admin@example.test', 'authenticated', 'authenticated'),
  ('e7000000-0000-4000-8000-000000000002', 'act7.manager@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('e7000000-0000-4000-8000-0000000000a0', 'act7-org-a', 'Activation 7 Org A (synthetic)'),
  ('e7000000-0000-4000-8000-0000000000b0', 'act7-org-b', 'Activation 7 Org B (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role) values
  ('e7000000-0000-4000-8000-0000000000e1', 'e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-000000000001', 'org_admin'),
  ('e7000000-0000-4000-8000-0000000000e2', 'e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-000000000002', 'building_manager');
insert into public.buildings (id, organization_id, name, emergency_message, emergency_phone) values
  ('e7000000-0000-4000-8000-00000000ba01', 'e7000000-0000-4000-8000-0000000000a0', 'Act7 A1', 'Use the ground-floor fire exits. (Synthetic)', '+256 700 000 371'),
  ('e7000000-0000-4000-8000-00000000bb01', 'e7000000-0000-4000-8000-0000000000b0', 'Act7 B1', null, null);
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-0000000000e2', 'e7000000-0000-4000-8000-00000000ba01');
insert into public.floors (id, organization_id, building_id, label) values
  ('e7000000-0000-4000-8000-00000000fa01', 'e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'L1'),
  ('e7000000-0000-4000-8000-00000000fb01', 'e7000000-0000-4000-8000-0000000000b0', 'e7000000-0000-4000-8000-00000000bb01', 'L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('e7000000-0000-4000-8000-00000000c001', 'e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'e7000000-0000-4000-8000-00000000fa01', 'Office 1', 'office'),
  ('e7000000-0000-4000-8000-00000000cb01', 'e7000000-0000-4000-8000-0000000000b0', 'e7000000-0000-4000-8000-00000000bb01', 'e7000000-0000-4000-8000-00000000fb01', 'Office B1', 'office');
insert into public.location_tokens (id, organization_id, building_id, space_id, token_hash) values
  ('e7000000-0000-4000-8000-0000000007a1', 'e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'e7000000-0000-4000-8000-00000000c001', extensions.digest('act7-loc-a1', 'sha256')),
  ('e7000000-0000-4000-8000-0000000007b1', 'e7000000-0000-4000-8000-0000000000b0', 'e7000000-0000-4000-8000-00000000bb01', 'e7000000-0000-4000-8000-00000000cb01', extensions.digest('act7-loc-b1', 'sha256'));
insert into public.maintenance_personnel (id, organization_id, kind, display_name) values
  ('e7000000-0000-4000-8000-00000000d001', 'e7000000-0000-4000-8000-0000000000a0', 'staff', 'A1 Technician (synthetic)');
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values
  ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000d001', 'e7000000-0000-4000-8000-00000000ba01');
insert into public.issue_categories (organization_id, key, label) values
  ('e7000000-0000-4000-8000-0000000000a0', 'other', 'Other'),
  ('e7000000-0000-4000-8000-0000000000b0', 'other', 'Other');

create function pg_temp.submit(p_loc text, p_trk text, p_key uuid, p_text text)
returns table (reference text, replayed boolean) language sql as $$
  select * from intake.submit_report(extensions.digest(p_loc, 'sha256'), extensions.digest(p_trk, 'sha256'), p_key,
                                     extensions.digest('act7-src', 'sha256'), 'other', p_text) $$;
grant execute on function pg_temp.submit(text, text, uuid, text) to intake_gateway;
create function pg_temp.tickets(p_building uuid) returns integer language sql as $$
  select count(*)::int from public.tickets t where t.building_id = p_building $$;

-- ===== Deployment setting =====
select throws_ok($$ select activation.deployment_configure('production', 'observe', 'must be refused') $$,
  '22023', null, 'observe is refused for production');
select throws_ok($$ select activation.deployment_configure('qa', 'enforce', 'unknown environment') $$,
  '22023', null, 'an unknown environment is refused');
select lives_ok($$ select activation.deployment_configure('production', 'enforce', 'pgTAP: production') $$, 'production with enforce is recorded');
select results_eq($$ select environment, enforcement, configured from activation.deployment_current() $$,
  $$ values ('production'::text, 'enforce'::text, true) $$, 'production enforces');
select lives_ok($$ select activation.deployment_configure('local', 'observe', 'pgTAP: local observe') $$, 'a local database may observe');
select results_eq($$ select environment, enforcement from activation.deployment_current() $$,
  $$ values ('local'::text, 'observe'::text) $$, 'the latest record applies');
select is(activation.reporting_open('e7000000-0000-4000-8000-00000000ba01'), true, 'observe: a building that was never activated accepts reports');

-- Observe: reporting works as before; this report exists before any enforcement.
set local role intake_gateway;
select is((select availability from intake.resolve_location(extensions.digest('act7-loc-a1', 'sha256'))), 'available',
  'observe: the guest page offers the form');
select results_eq($$ select replayed from pg_temp.submit('act7-loc-a1', 'act7-trk-1', 'e7000000-0000-4000-8000-0000000000f1', 'Dripping tap before enforcement') $$,
  array[false], 'observe: a report is accepted');
reset role;
select is(pg_temp.tickets('e7000000-0000-4000-8000-00000000ba01'), 1, 'one report exists');

-- ===== Enforce: a building that was never activated =====
select lives_ok($$ select activation.deployment_configure('local', 'enforce', 'pgTAP: enforce') $$, 'enforcement switched on');
create temp table rl_before as select count(*)::int as n from intake.rate_limit_buckets;
create temp table sub_before as select count(*)::int as n from intake.submissions;
create temp table first_ref as select reference from public.tickets where building_id = 'e7000000-0000-4000-8000-00000000ba01';
grant select on rl_before, sub_before, first_ref to intake_gateway;
set local role intake_gateway;
select results_eq($$ select availability, building_name, location_label, categories, emergency_message, emergency_phone
                     from intake.resolve_location(extensions.digest('act7-loc-a1', 'sha256')) $$,
  $$ values ('reporting_unavailable'::text, 'Act7 A1'::text, 'L1 · Office 1'::text, null::jsonb,
             'Use the ground-floor fire exits. (Synthetic)'::text, '+256 700 000 371'::text) $$,
  'the guest page shows building identity and emergency guidance only (no form, no categories, no reason)');
select throws_ok($$ select * from pg_temp.submit('act7-loc-a1', 'act7-trk-2', 'e7000000-0000-4000-8000-0000000000f2', 'New report while not activated') $$,
  'IN007', null, 'a direct submission for a building that was never activated is refused');
select throws_ok($$ select * from pg_temp.submit('act7-loc-b1', 'act7-trk-3', 'e7000000-0000-4000-8000-0000000000f3', 'Other organisation, not activated') $$,
  'IN007', null, 'refused for every building that is not active');
select results_eq($$ select reference, replayed from pg_temp.submit('act7-loc-a1', 'act7-trk-1b', 'e7000000-0000-4000-8000-0000000000f1', 'Dripping tap before enforcement') $$,
  $$ select reference, true from first_ref $$,
  'an idempotent retry of a report that already exists returns that same report (truthful), even when reporting is closed');
select throws_ok($$ select * from pg_temp.submit('act7-loc-a1', 'act7-trk-1c', 'e7000000-0000-4000-8000-0000000000f1', 'Different text, same key') $$,
  'IN005', null, 'a reused key with different content is still refused as before');
reset role;
select is(pg_temp.tickets('e7000000-0000-4000-8000-00000000ba01'), 1, 'no duplicate and no new report was created');
select is((select count(*)::int from intake.submissions), (select n from sub_before), 'a refusal writes no idempotency record');
select is((select count(*)::int from intake.rate_limit_buckets) - (select n from rl_before) <= 1, true,
  'a refusal spends no location or organisation rate limit (only the retry touched the source bucket)');
select is((select count(*)::int from public.tracking_tokens t join public.tickets k on k.id = t.ticket_id
           where k.building_id = 'e7000000-0000-4000-8000-00000000ba01'), 2,
  'the truthful retry issued a fresh tracking capability for the existing report only');

-- ===== Prerequisites (evaluated by the database, never supplied) =====
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') ->> 'met')::boolean, false,
  'nothing recorded: prerequisites not met');
set local role commercial_owner;
insert into commercial.agreements (id, organization_id, status, billing_preference, starts_on)
values ('e7000000-0000-4000-8000-00000000aa01', 'e7000000-0000-4000-8000-0000000000a0', 'setup', 'monthly', current_date - 30);
insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
values ('e7000000-0000-4000-8000-00000000aa01', 'e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01',
        (select id from commercial.plans where key = 'essential' and version = 1), 1, current_date - 30);
reset role;
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') #>> '{commercial,met}')::boolean, false,
  'an agreement still in setup is not a valid commercial configuration for activation');
set local role commercial_owner;
select set_config('commercial.reason', 'pgTAP', true);
update commercial.agreements set status = 'active' where id = 'e7000000-0000-4000-8000-00000000aa01';
reset role;
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') #>> '{commercial,met}')::boolean, true,
  'an active agreement with an effective subscription is valid');

set local role authenticated;
set local request.jwt.claims to '{"sub":"e7000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ select public.building_accept_operations('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01') $$,
  'the customer administrator accepts operations');
select throws_ok($$ select activation.activate('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'customer self-activation') $$,
  '42501', null, 'a customer administrator cannot activate (no access to the activation schema)');
reset role;
set local role commercial_owner;
select throws_ok($$ select activation.activate('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'commercial activation') $$,
  '42501', null, 'the commercial owner cannot activate');
reset role;
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') #>> '{customer_acceptance,met}')::boolean, true,
  'a complete, current acceptance meets the customer prerequisite');
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') ->> 'met')::boolean, false,
  'still not met without technical readiness');

set local role readiness_owner;
insert into readiness.technical_readiness (organization_id, building_id, verified_checks, verified_passed, attestations)
values ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', '{"probe": {"passed": true}}', true,
        '{"security_review": {"attested": true, "evidence": "review note 1 (synthetic)"}}');
reset role;
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') ->> 'met')::boolean, true,
  'outside production: commercial + current acceptance + passing verified checks');
select is(private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'production') #> '{technical_readiness,attestations_missing}',
  '["accessibility_review", "hosted_validation", "legal_review", "recovery_drill"]'::jsonb,
  'in production all five readiness attestations are required; the missing ones are named');
select is((private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'production') ->> 'met')::boolean, false,
  'production activation is refused without the attestations');
select is(private.activation_prerequisites('e7000000-0000-4000-8000-00000000ba01', 'local') #>> '{technical_readiness,attestation_meaning}',
  'attested by a named person, not verified by the system', 'attestations are never presented as verified');

-- ===== Identity: SET ROLE cannot impersonate an activation operator =====
create role act_pgtap_probe nologin;
grant activation_gateway to act_pgtap_probe with inherit true, set false;
grant act_pgtap_probe to postgres with inherit false, set true;
grant usage on schema extensions to act_pgtap_probe;
select lives_ok($$ select activation.operator_register('act_pgtap_probe', 'Probe activator (synthetic)') $$, 'the database owner registers an activation login');
select throws_ok($$ select activation.operator_register('op_local_sales_a', 'Commercial operator') $$, '22023', null,
  'a commercial operator login cannot be registered as an activation operator');
set local role act_pgtap_probe;
select throws_ok($$ select activation.activate('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'impersonation') $$,
  '42501', null, 'SET ROLE cannot impersonate an activation operator: identity is the authenticated session user');
reset role;

-- ===== An active building (state written as its owner, as activation.activate does) =====
set local role activation_owner;
insert into activation.events (organization_id, building_id, action, from_state, to_state, environment, enforcement, reason, basis)
values ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'activate', 'not_activated', 'active',
        'local', 'enforce', 'pgTAP activation', '{}');
insert into activation.building_states (building_id, organization_id, state, last_event_id)
values ('e7000000-0000-4000-8000-00000000ba01', 'e7000000-0000-4000-8000-0000000000a0', 'active', (select max(id) from activation.events));
select throws_ok($$ update activation.events set reason = 'rewritten' $$, '42501', null, 'activation history cannot be edited');
select throws_ok($$ delete from activation.events $$, '42501', null, 'activation history cannot be deleted');
select throws_ok($$ delete from activation.building_states $$, '42501', null, 'activation states cannot be deleted');
select throws_ok($$ update activation.deployment_settings set enforcement = 'observe' $$, '42501', null, 'the deployment setting history cannot be edited');
select throws_ok($$ update activation.building_states set organization_id = 'e7000000-0000-4000-8000-0000000000b0' $$, '42501', null,
  'a state cannot be moved to another organisation');
select throws_ok($$ insert into activation.events (organization_id, building_id, action, from_state, to_state, environment, enforcement, reason)
                    values ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'deactivate_planned', 'active', 'deactivated', 'local', 'enforce', 'no references') $$,
  '23514', null, 'a planned deactivation needs the customer authorisation and offboarding references');
select throws_ok($$ insert into activation.events (organization_id, building_id, action, from_state, to_state, environment, enforcement, reason)
                    values ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'deactivate_emergency', 'active', 'deactivated', 'local', 'enforce', 'no incident') $$,
  '23514', null, 'an emergency deactivation needs an incident reference');
select throws_ok($$ insert into activation.building_states (building_id, organization_id, state, last_event_id)
                    values ('e7000000-0000-4000-8000-00000000bb01', 'e7000000-0000-4000-8000-0000000000a0', 'active', 1) $$,
  '23503', null, 'a state cannot pair a building with another organisation');
reset role;

set local role intake_gateway;
select is((select availability from intake.resolve_location(extensions.digest('act7-loc-a1', 'sha256'))), 'available',
  'active: the guest page offers the form');
select results_eq($$ select replayed from pg_temp.submit('act7-loc-a1', 'act7-trk-4', 'e7000000-0000-4000-8000-0000000000f4', 'Light flickering after activation') $$,
  array[false], 'active: a new report is accepted');
select throws_ok($$ select * from pg_temp.submit('act7-loc-b1', 'act7-trk-5', 'e7000000-0000-4000-8000-0000000000f5', 'Other building still closed') $$,
  'IN007', null, 'activating one building opens no other building');
reset role;

-- ===== Warnings never deactivate =====
set local role commercial_owner;
select set_config('commercial.reason', 'pgTAP', true);
update commercial.agreements set status = 'grace' where id = 'e7000000-0000-4000-8000-00000000aa01';
reset role;
insert into public.spaces (organization_id, building_id, floor_id, name, kind) values
  ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'e7000000-0000-4000-8000-00000000fa01', 'Office 2', 'office'),
  ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'e7000000-0000-4000-8000-00000000fa01', 'Office 3', 'office');
set local role readiness_owner;
update readiness.technical_readiness set withdrawn_by_login = 'rd_pgtap', withdrawn_at = now(), withdrawn_reason = 'withdrawn in test'
where building_id = 'e7000000-0000-4000-8000-00000000ba01' and withdrawn_at is null;
reset role;
select is(private.activation_overview('e7000000-0000-4000-8000-00000000ba01') -> 'warnings',
  '["commercial_configuration_not_current", "capacity_above_contracted", "customer_acceptance_stale_renewal_recommended", "technical_readiness_withdrawn"]'::jsonb,
  'grace status, capacity overage, a stale acceptance and a withdrawn readiness record are reported as warnings');
select is(private.activation_overview('e7000000-0000-4000-8000-00000000ba01') ->> 'state', 'active',
  'none of them deactivates the building');
set local role intake_gateway;
select results_eq($$ select replayed from pg_temp.submit('act7-loc-a1', 'act7-trk-6', 'e7000000-0000-4000-8000-0000000000f6', 'Report during grace and overage') $$,
  array[false], 'reports are still accepted (no automatic commercial suspension)');
reset role;
set local role commercial_owner;
select set_config('commercial.reason', 'pgTAP', true);
update commercial.building_subscriptions set effective_until = current_date + 1, end_reason = 'agreement ending (pgTAP)'
where agreement_id = 'e7000000-0000-4000-8000-00000000aa01';
update commercial.agreements set ends_on = current_date + 1 where id = 'e7000000-0000-4000-8000-00000000aa01';
update commercial.agreements set status = 'ended' where id = 'e7000000-0000-4000-8000-00000000aa01';
reset role;
select is(activation.reporting_open('e7000000-0000-4000-8000-00000000ba01'), true, 'an ended agreement does not close reporting');
select is(private.building_go_live_status_internal('e7000000-0000-4000-8000-00000000ba01') #>> '{activation,state}', 'active',
  'the administrator and platform status shows the activation state');
select ok(private.building_go_live_status_internal('e7000000-0000-4000-8000-00000000ba01') #> '{activation,warnings}' ? 'commercial_configuration_not_current',
  'and its warnings');
select is((private.building_go_live_status_internal('e7000000-0000-4000-8000-00000000ba01') ->> 'enforced')::boolean, false,
  'the three-record summary itself still enforces nothing');

-- ===== Deactivated =====
set local role activation_owner;
insert into activation.events (organization_id, building_id, action, from_state, to_state, environment, enforcement, reason, incident_ref)
values ('e7000000-0000-4000-8000-0000000000a0', 'e7000000-0000-4000-8000-00000000ba01', 'deactivate_emergency', 'active', 'deactivated',
        'local', 'enforce', 'pgTAP emergency', 'INC-PGTAP-1');
update activation.building_states set state = 'deactivated', last_event_id = (select max(id) from activation.events)
where building_id = 'e7000000-0000-4000-8000-00000000ba01';
reset role;
set local role intake_gateway;
select is((select availability from intake.resolve_location(extensions.digest('act7-loc-a1', 'sha256'))), 'reporting_unavailable',
  'deactivated: the existing valid sign shows the unavailable-reporting page');
select throws_ok($$ select * from pg_temp.submit('act7-loc-a1', 'act7-trk-7', 'e7000000-0000-4000-8000-0000000000f7', 'After deactivation') $$,
  'IN007', null, 'deactivated: a new report is refused');
select results_eq($$ select replayed from pg_temp.submit('act7-loc-a1', 'act7-trk-4b', 'e7000000-0000-4000-8000-0000000000f4', 'Light flickering after activation') $$,
  array[true], 'deactivated: a retry of an earlier successful report returns it (no duplicate)');
select is((select reference from intake.track(extensions.digest('act7-trk-4', 'sha256'))) is not null, true,
  'deactivated: existing tracking still works');
reset role;
select is((select status::text from public.location_tokens where id = 'e7000000-0000-4000-8000-0000000007a1'), 'active',
  'deactivation does not revoke the location code');
select is(pg_temp.tickets('e7000000-0000-4000-8000-00000000ba01'), 3, 'no report was deleted or duplicated');

-- ===== Structural separation =====
select is_empty($$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where p.prosrc ~* '(insert into|update)\s+activation\.building_states'
                     and p.oid::regprocedure::text not in ('activation.activate(uuid,uuid,text)',
                                                          'activation.deactivate(uuid,uuid,text,text,text,text,text)') $$,
  'only activation.activate and activation.deactivate write the activation state');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname in ('commercial', 'readiness', 'notify') and p.prosrc ~* 'activation\.' $$,
  'no commercial, readiness or notification function reads or changes the activation state');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'intake' and p.proname not in ('resolve_location', 'submit_report', 'deployment_environment')
                     and p.prosrc ~* 'activation\.' $$,
  'tracking, occupant actions and housekeeping never read the activation state');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'activation' and p.prosrc ~* 'location_tokens|public\.tickets|delete from' $$,
  'no activation function touches location codes or reports, or deletes anything');
select is_empty($$ select t.tgrelid::regclass::text || '.' || t.tgname from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                   join pg_namespace n on n.oid = p.pronamespace
                   where not t.tgisinternal and n.nspname = 'activation' and t.tgrelid::regclass::text !~ '^activation\.' $$,
  'no trigger outside the activation schema runs activation code');

-- ===== Fail closed: no deployment setting at all =====
set local role activation_owner;
grant truncate on activation.deployment_settings to activation_owner;
alter table activation.deployment_settings disable trigger deployment_settings_no_truncate;
truncate activation.deployment_settings;
reset role;
select results_eq($$ select environment, enforcement, configured from activation.deployment_current() $$,
  $$ values ('production'::text, 'enforce'::text, false) $$, 'with no setting recorded the database is production and enforcing');
select is(activation.reporting_open('e7000000-0000-4000-8000-00000000bb01'), false, 'and a never-activated building is closed');

select * from finish();
rollback;
