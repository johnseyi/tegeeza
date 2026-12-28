-- COMM-001 commercial foundation: scope integrity, plan immutability, subscription dates and
-- overlap, capacity classification, entitlement vs permission, planned capabilities, audit,
-- forced RLS on the owner, impersonation refusal, history preservation, and non-interference
-- with operations. Real personal operator logins, concurrency and revocation are proven in
-- tests/integration/commercial.test.ts (they need separate authenticated connections).
-- Self-contained synthetic fixture; rolled back.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

create temp table td as select (now() at time zone 'Africa/Kampala')::date as today;
grant select on td to public;
grant usage on schema extensions to commercial_owner;

-- ===== Synthetic fixture =====
insert into auth.users (id, email, aud, role) values
  ('e3000000-0000-4000-8000-000000000001', 'c.admin.a@example.test', 'authenticated', 'authenticated'),
  ('e3000000-0000-4000-8000-000000000002', 'c.manager.a1@example.test', 'authenticated', 'authenticated'),
  ('e3000000-0000-4000-8000-000000000003', 'c.tech.a2@example.test', 'authenticated', 'authenticated'),
  ('e3000000-0000-4000-8000-000000000009', 'c.admin.b@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('e3000000-0000-4000-8000-0000000000a0', 'comm-org-a', 'Commercial Org A (synthetic)'),
  ('e3000000-0000-4000-8000-0000000000b0', 'comm-org-b', 'Commercial Org B (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role) values
  ('e3000000-0000-4000-8000-0000000000e1', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-000000000001', 'org_admin'),
  ('e3000000-0000-4000-8000-0000000000e2', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-000000000002', 'building_manager'),
  ('e3000000-0000-4000-8000-0000000000e3', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-000000000003', 'technician'),
  ('e3000000-0000-4000-8000-0000000000e9', 'e3000000-0000-4000-8000-0000000000b0', 'e3000000-0000-4000-8000-000000000009', 'org_admin');
insert into public.buildings (id, organization_id, name) values
  ('e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-0000000000a0', 'Comm A1'),
  ('e3000000-0000-4000-8000-00000000ba02', 'e3000000-0000-4000-8000-0000000000a0', 'Comm A2'),
  ('e3000000-0000-4000-8000-00000000ba03', 'e3000000-0000-4000-8000-0000000000a0', 'Comm A3'),
  ('e3000000-0000-4000-8000-00000000bb01', 'e3000000-0000-4000-8000-0000000000b0', 'Comm B1');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-0000000000e2', 'e3000000-0000-4000-8000-00000000ba01');
insert into public.floors (id, organization_id, building_id, label) values
  ('e3000000-0000-4000-8000-00000000fa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'A1 L1'),
  ('e3000000-0000-4000-8000-00000000fa02', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02', 'A2 L1'),
  ('e3000000-0000-4000-8000-00000000fa03', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba03', 'A3 L1'),
  ('e3000000-0000-4000-8000-00000000fb01', 'e3000000-0000-4000-8000-0000000000b0', 'e3000000-0000-4000-8000-00000000bb01', 'B1 L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind, is_reportable)
select ('e3000000-0000-4000-8000-00000000' || v.sid)::uuid, 'e3000000-0000-4000-8000-0000000000a0',
       'e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-00000000fa01', v.name, v.kind::public.space_kind, v.rep
from (values
  ('c001', 'Office 1', 'office', true), ('c002', 'Office 2', 'office', true),
  ('c003', 'Shared office', 'shared_office', true), ('c004', 'Meeting room', 'meeting_room', true),
  ('c005', 'Store', 'storage', true), ('c006', 'Parking', 'parking', true),
  ('c007', 'Lobby', 'common_area', true), ('c008', 'Restroom', 'restroom', true),
  ('c009', 'Suite 300 front', 'office', true), ('c00a', 'Suite 300 back', 'office', true),
  ('c00b', 'Suite 300 store room', 'office', true), ('c00c', 'Vacant office', 'office', true),
  ('c00d', 'Office not reportable', 'office', false)) as v(sid, name, kind, rep);
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('e3000000-0000-4000-8000-00000000c101', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02', 'e3000000-0000-4000-8000-00000000fa02', 'A2 Office', 'office'),
  ('e3000000-0000-4000-8000-00000000c201', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba03', 'e3000000-0000-4000-8000-00000000fa03', 'A3 Office', 'office'),
  ('e3000000-0000-4000-8000-00000000cb01', 'e3000000-0000-4000-8000-0000000000b0', 'e3000000-0000-4000-8000-00000000bb01', 'e3000000-0000-4000-8000-00000000fb01', 'B1 Office', 'office');
-- The technician (an account holder) is in scope for building A2 only.
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name) values
  ('e3000000-0000-4000-8000-00000000d001', 'e3000000-0000-4000-8000-0000000000a0', 'staff', 'e3000000-0000-4000-8000-0000000000e3', 'A2 Technician');
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values
  ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000d001', 'e3000000-0000-4000-8000-00000000ba02');

-- ===== Ownership, forced RLS, schema exposure =====
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname in ('commercial', 'readiness') and c.relkind = 'r'
             and not (c.relrowsecurity and c.relforcerowsecurity)), 0,
  'every commercial and readiness table has RLS enabled AND forced');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'commercial' and c.relkind = 'r' and pg_get_userbyid(c.relowner) <> 'commercial_owner'), 0,
  'every commercial table is owned by commercial_owner');
select is((select bool_or(rolbypassrls or rolsuper or rolcanlogin) from pg_roles
           where rolname in ('commercial_owner', 'commercial_gateway', 'readiness_owner', 'readiness_gateway')), false,
  'owner and gateway roles cannot log in and have neither BYPASSRLS nor superuser');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'commercial' and p.prosecdef
             and not coalesce('search_path=""' = any (p.proconfig), false)), 0,
  'every SECURITY DEFINER commercial function pins an empty search_path');

-- ===== Impersonation: SET ROLE cannot become an operator (identity is session_user) =====
create role op_pgtap_probe nologin;
grant commercial_gateway to op_pgtap_probe with inherit true, set false;
select lives_ok($$ select commercial.operator_register('op_pgtap_probe', 'Probe (synthetic)') $$,
  'the database owner registers a personal operator login');
select throws_ok($$ select commercial.operator_register('postgres_not_op', 'x') $$, '22023', null,
  'a login that does not exist (or is not an operator role) cannot be registered');
create role op_pgtap_outsider nologin;
select throws_ok($$ select commercial.operator_register('op_pgtap_outsider', 'Outsider') $$, '22023', null,
  'a login that is not a member of commercial_gateway cannot be registered');
grant op_pgtap_probe to postgres with inherit false, set true;
grant usage on schema extensions to op_pgtap_probe;
set local role op_pgtap_probe;
select throws_ok($$ select * from commercial.whoami() $$, '42501', 'not an active commercial operator',
  'SET ROLE to an operator is refused: functions check the authenticated session_user, not current_user');
reset role;
select throws_ok($$ select * from commercial.plans_list() $$, '42501', null,
  'the database owner is not an operator either');

-- ===== Seed =====
select results_eq($$ select key, version, unit_min, unit_max, list_monthly_ugx, annual_discount_pct, published
                     from commercial.plans where version = 1 order by array_position(array['essential','professional','business','enterprise'], key) $$,
  $$ values ('essential'::text, 1, 1, 15, 200000::bigint, 5.00::numeric, false),
            ('professional', 1, 16, 50, 350000, 5.00, false),
            ('business', 1, 51, 150, 650000, 5.00, false),
            ('enterprise', 1, null::int, null::int, null::bigint, 0.00, false) $$,
  'seeded plan versions are the unpublished validation hypotheses (Decision D)');
select is((select count(*)::int from commercial.capabilities where status = 'planned'), 5, 'five planned capabilities');
select is((select count(*)::int from commercial.capabilities where status = 'optional'), 0,
  'no optional capability exists: every implemented capability is core');

-- ===== Fixture: optional capabilities for entitlement tests, agreements and subscriptions =====
set local role commercial_owner;
insert into commercial.capabilities (key, status, scope, name, description) values
  ('optional.test_feature', 'optional', 'building', 'Test feature', 'pgTAP only'),
  ('optional.test_org_feature', 'optional', 'organization', 'Test org feature', 'pgTAP only');
insert into commercial.plans (id, key, version, name, unit_min, unit_max, list_monthly_ugx, annual_discount_pct) values
  ('e3000000-0000-4000-8000-0000000002f2', 'professional', 2, 'Professional', 16, 50, 380000, 5);
insert into commercial.plan_capabilities (plan_id, capability_key) values
  ('e3000000-0000-4000-8000-0000000002f2', 'optional.test_feature');
insert into commercial.agreements (id, organization_id, status, billing_preference, starts_on, ends_on) values
  ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'active', 'monthly',
   (select today from td) - 30, (select today from td) + 365);
insert into commercial.agreements (id, organization_id, status, billing_preference, starts_on) values
  ('e3000000-0000-4000-8000-00000000ab01', 'e3000000-0000-4000-8000-0000000000b0', 'pilot', 'annual', (select today from td) - 10);

-- 1. Mixed plans within one organisation.
select lives_ok($$ insert into commercial.building_subscriptions (id, agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000a501', 'e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01',
          (select id from commercial.plans where key = 'essential' and version = 1), 5, (select today from td) - 30, (select today from td) + 365) $$,
  'building A1 subscribes to Essential');
select lives_ok($$ insert into commercial.building_subscriptions (id, agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000a502', 'e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02',
          'e3000000-0000-4000-8000-0000000002f2', 35, (select today from td) - 30, (select today from td) + 365) $$,
  'building A2 subscribes to Professional (version 2, with an optional capability)');
select lives_ok($$ insert into commercial.building_subscriptions (id, agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000a503', 'e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba03',
          (select id from commercial.plans where key = 'business' and version = 1), 90, (select today from td) + 1, (select today from td) + 365) $$,
  'building A3 subscribes to Business from tomorrow');

-- 2 and 3. Cross-organisation and scope integrity (rejected by the database).
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000bb01',
          (select id from commercial.plans where key = 'essential' and version = 1), 5, (select today from td), (select today from td) + 30) $$,
  '23503', null, 'org A''s agreement cannot subscribe org B''s building');
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
  values ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000b0', 'e3000000-0000-4000-8000-00000000bb01',
          (select id from commercial.plans where key = 'essential' and version = 1), 5, (select today from td)) $$,
  '23503', null, 'claiming org B for org A''s agreement is refused (agreement/organisation mismatch)');
select throws_ok($$ insert into commercial.unit_classifications (organization_id, building_id, space_id, classification, reason)
  values ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-00000000cb01', 'managed_unit', 'probe') $$,
  '23503', null, 'a classification cannot name a space of another organisation or building');
select throws_ok($$ insert into commercial.unit_classifications (organization_id, building_id, space_id, classification, reason)
  values ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02', 'e3000000-0000-4000-8000-00000000c001', 'managed_unit', 'probe') $$,
  '23503', null, 'a classification cannot attach a space to a different building of the same organisation');

-- Overlap and date semantics.
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01',
          (select id from commercial.plans where key = 'essential' and version = 1), 5, (select today from td) + 100, (select today from td) + 200) $$,
  '23P01', null, 'an overlapping subscription for the same building is refused, even with explicit end dates');
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02',
          (select id from commercial.plans where key = 'essential' and version = 1), 5, (select today from td) - 60, (select today from td) - 31) $$,
  '22023', 'the subscription starts before the agreement', 'a subscription cannot start before its agreement');
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
  values ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01',
          (select id from commercial.plans where key = 'essential' and version = 1), 5, (select today from td) + 365) $$,
  '22023', null, 'an open-ended subscription cannot run past a dated agreement');
select throws_ok($$ update commercial.agreements set ends_on = (select today from td) + 100 where id = 'e3000000-0000-4000-8000-00000000aa01' $$,
  '22023', 'subscriptions extend past the agreement end; end them first', 'the agreement cannot be shortened under its subscriptions');

-- Future subscriptions are never effective early; the boundary day belongs to the new row.
select is((commercial.effective_subscription('e3000000-0000-4000-8000-00000000ba03')).id, null::uuid,
  'a subscription that starts tomorrow is not effective today');
select is((commercial.effective_subscription('e3000000-0000-4000-8000-00000000ba03', (select today from td) + 1)).id,
  'e3000000-0000-4000-8000-00000000a503'::uuid, 'it is effective from the start of its first day');
select is((commercial.effective_subscription('e3000000-0000-4000-8000-00000000ba01', (select today from td) + 365)).id, null::uuid,
  'effective_until is exclusive: not effective on the end date');

-- Upgrade boundary: old [from, D), new [D, ...) is allowed with no gap and no overlap.
select lives_ok($$ update commercial.building_subscriptions set effective_until = (select today from td) + 10, end_reason = 'upgrade'
                   where id = 'e3000000-0000-4000-8000-00000000a501' $$, 'end Essential at D (today + 10)');
select lives_ok($$ insert into commercial.building_subscriptions (id, agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000a504', 'e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01',
          (select id from commercial.plans where key = 'professional' and version = 1), 16, (select today from td) + 10, (select today from td) + 365) $$,
  'Professional from D: adjacent half-open ranges do not overlap');
select is((commercial.effective_subscription('e3000000-0000-4000-8000-00000000ba01', (select today from td) + 9)).id,
  'e3000000-0000-4000-8000-00000000a501'::uuid, 'the day before D is still Essential');
select is((commercial.effective_subscription('e3000000-0000-4000-8000-00000000ba01', (select today from td) + 10)).id,
  'e3000000-0000-4000-8000-00000000a504'::uuid, 'D itself is Professional');
select throws_ok($$ update commercial.building_subscriptions set effective_until = (select today from td) - 1
                   where id = 'e3000000-0000-4000-8000-00000000a502' $$, '22023', null, 'a subscription cannot be ended retroactively');
select throws_ok($$ update commercial.building_subscriptions set contracted_units = 40
                   where id = 'e3000000-0000-4000-8000-00000000a502' $$, '42501', null,
  'contracted terms are immutable; a change is a new subscription');
select throws_ok($$ update commercial.building_subscriptions set cancelled_at = now(), cancellation_reason = 'probe'
                   where id = 'e3000000-0000-4000-8000-00000000a502' $$, '22023', null,
  'a subscription that has started cannot be cancelled (it is ended instead)');
select lives_ok($$ update commercial.building_subscriptions set cancelled_at = now(), cancellation_reason = 'customer withdrew before start'
                   where id = 'e3000000-0000-4000-8000-00000000a503' $$, 'a future subscription can be cancelled before it starts');
select is((commercial.effective_subscription('e3000000-0000-4000-8000-00000000ba03', (select today from td) + 1)).id, null::uuid,
  'a cancelled subscription is never effective');
select is((select count(*)::int from commercial.building_subscriptions where id = 'e3000000-0000-4000-8000-00000000a503'), 1,
  'the cancelled subscription is kept as history');

-- 4. Plan immutability, including capability composition.
select throws_ok($$ update commercial.plans set list_monthly_ugx = 250000 where key = 'essential' and version = 1 $$,
  '42501', null, 'a referenced plan version''s price cannot change');
insert into commercial.capabilities (key, status, scope, name, description) values ('optional.second_feature', 'optional', 'building', 'Second', 'pgTAP only');
select throws_ok($$ insert into commercial.plan_capabilities (plan_id, capability_key) values ('e3000000-0000-4000-8000-0000000002f2', 'optional.second_feature') $$,
  '42501', null, 'a referenced plan version''s capability composition cannot change');
select lives_ok($$ update commercial.plans set published = true where key = 'essential' and version = 1 $$,
  'publishing a referenced version is allowed');
select is((select coalesce(s.negotiated_monthly_ugx, p.list_monthly_ugx) from commercial.building_subscriptions s
           join commercial.plans p on p.id = s.plan_id where s.id = 'e3000000-0000-4000-8000-00000000a501'), 200000::bigint,
  'publishing did not change the existing subscription''s commercial terms');
select lives_ok($$ insert into commercial.plans (key, version, name, unit_min, unit_max, list_monthly_ugx, annual_discount_pct)
                   values ('essential', 2, 'Essential', 1, 15, 220000, 5) $$, 'a price change is a new version');
select is((select p.version from commercial.building_subscriptions s join commercial.plans p on p.id = s.plan_id
           where s.id = 'e3000000-0000-4000-8000-00000000a501'), 1, 'the existing subscription still references version 1');

-- Enterprise flexibility: negotiated scope regardless of size; standard ranges preserved.
select lives_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, negotiated_monthly_ugx, effective_from)
  values ('e3000000-0000-4000-8000-00000000ab01', 'e3000000-0000-4000-8000-0000000000b0', 'e3000000-0000-4000-8000-00000000bb01',
          (select id from commercial.plans where key = 'enterprise'), 20, 900000, (select today from td) - 10) $$,
  'an Enterprise arrangement covers 20 units (below 151) with a negotiated price');
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from)
  values ('e3000000-0000-4000-8000-00000000ab01', 'e3000000-0000-4000-8000-0000000000b0', 'e3000000-0000-4000-8000-00000000bb01',
          (select id from commercial.plans where key = 'enterprise'), 20, (select today from td) + 400) $$,
  '22023', 'an Enterprise subscription needs a negotiated monthly price', 'Enterprise always needs a negotiated price');
select throws_ok($$ insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id, contracted_units, effective_from, effective_until)
  values ('e3000000-0000-4000-8000-00000000aa01', 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba03',
          (select id from commercial.plans where key = 'essential' and version = 1), 20, (select today from td) + 50, (select today from td) + 60) $$,
  '22023', null, 'Essential cannot contract 20 units (range 1 to 15)');

-- 13. Planned capabilities are never grantable and never change status outside a migration.
select throws_ok($$ insert into commercial.plan_capabilities (plan_id, capability_key)
                   values ((select id from commercial.plans where key = 'essential' and version = 2), 'planned.advanced_analytics') $$,
  '22023', null, 'a planned capability cannot be added to a plan');
select throws_ok($$ insert into commercial.plan_capabilities (plan_id, capability_key)
                   values ((select id from commercial.plans where key = 'essential' and version = 2), 'core.guest_reporting') $$,
  '22023', null, 'a core capability is never a plan option (it is always available)');
select throws_ok($$ insert into commercial.agreement_capabilities (agreement_id, capability_key, granted, reason)
                   values ('e3000000-0000-4000-8000-00000000aa01', 'planned.portfolio_reporting', true, 'probe') $$,
  '22023', null, 'a planned capability cannot be granted to an agreement');
select throws_ok($$ update commercial.capabilities set status = 'optional', key = 'optional.advanced_analytics' where key = 'planned.advanced_analytics' $$,
  '42501', null, 'a planned capability cannot be made available outside a reviewed migration');
insert into commercial.agreement_capabilities (agreement_id, capability_key, granted, reason)
values ('e3000000-0000-4000-8000-00000000aa01', 'optional.test_org_feature', true, 'pgTAP grant');

-- 8. Capacity classification (counts only; reporting availability ignored).
select is((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'calculated_units')::int, 8,
  'default policy: 7 offices (incl. vacant and not-reportable) + 1 shared office = 8; meeting, storage, parking, common area and restroom excluded');
select is((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'physical_spaces')::int, 13,
  'physical registered spaces are reported separately (13)');
insert into commercial.unit_classifications (organization_id, building_id, space_id, classification, suite_key, reason)
select 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', ('e3000000-0000-4000-8000-00000000' || sid)::uuid,
       'suite', 'Suite 300', 'one independently managed suite of three rooms'
from unnest(array['c009', 'c00a', 'c00b']) sid;
select is((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'calculated_units')::int, 6,
  'an office suite of three rooms counts once (8 - 3 + 1 = 6)');
insert into commercial.unit_classifications (organization_id, building_id, space_id, classification, reason) values
  ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-00000000c005', 'managed_unit', 'storage leased as a separately managed unit'),
  ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-00000000c002', 'excluded', 'agreed: used by building management');
select is((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'calculated_units')::int, 6,
  'an expressly agreed managed storage unit counts (+1) and an excluded office does not (-1)');
select is((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'suites')::int, 1, 'one suite reported');
reset role;
update public.spaces set is_reportable = false where building_id = 'e3000000-0000-4000-8000-00000000ba01' and kind = 'office';
set local role commercial_owner;
select is((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'calculated_units')::int, 6,
  'reporting availability never changes capacity');
select throws_ok($$ insert into commercial.unit_classifications (organization_id, building_id, space_id, classification, reason)
  values ('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-00000000c001', 'suite', 'no key') $$,
  '23514', null, 'a suite classification needs a suite key');

-- 7 and 14. Audit and history.
select ok((select count(*) from commercial.changes where entity = 'building_subscriptions') >= 6, 'subscription mutations are audited');
select is((select count(*)::int from commercial.changes where operator_login <> session_user::text and at >= now()), 0,
  'audit rows written in this transaction carry the authenticated session user');
select throws_ok($$ delete from commercial.building_subscriptions where id = 'e3000000-0000-4000-8000-00000000a503' $$,
  '42501', null, 'commercial records are never deleted (owner has no DELETE privilege)');
select throws_ok($$ truncate commercial.plans cascade $$, '42501', null, 'commercial tables cannot be truncated');
select throws_ok($$ update commercial.changes set reason = 'edited' $$, '42501', null, 'the audit log cannot be updated');
reset role;
select throws_ok($$ delete from commercial.changes $$, '42501', null, 'not even the database owner role can delete audit rows directly');

-- 11. Grace and termination: no effect on service; history kept.
set local role commercial_owner;
select lives_ok($$ update commercial.agreements set status = 'grace' where id = 'e3000000-0000-4000-8000-00000000aa01' $$,
  'active -> grace is an operator decision, never automatic');
select throws_ok($$ update commercial.agreements set status = 'setup' where id = 'e3000000-0000-4000-8000-00000000aa01' $$,
  '22023', null, 'invalid status transitions are refused');
select throws_ok($$ update commercial.agreements set status = 'ended' where id = 'e3000000-0000-4000-8000-00000000ab01' $$,
  '22023', null, 'an agreement without an end date cannot be ended (no subscription left open-ended)');
reset role;
-- Termination through the operator function needs a real operator login (integration test);
-- here: ending a dated agreement keeps every row and changes nothing operational.
set local role commercial_owner;
select lives_ok($$ update commercial.agreements set status = 'ended' where id = 'e3000000-0000-4000-8000-00000000aa01' $$,
  'grace -> ended');
select ok((select ended_at is not null from commercial.agreements where id = 'e3000000-0000-4000-8000-00000000aa01'),
  'ended_at is recorded');
select throws_ok($$ update commercial.agreements set notes = 'rewrite' where id = 'e3000000-0000-4000-8000-00000000aa01' $$,
  '42501', null, 'an ended agreement is an immutable historical record');
select is((select count(*)::int from commercial.building_subscriptions where agreement_id = 'e3000000-0000-4000-8000-00000000aa01'), 4,
  'ending the agreement deleted no subscription history');
reset role;

-- 9. Overage and status never interfere: operations do not reference the commercial schema.
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'intake', 'notify', 'private')
             and p.prosrc ~ 'commercial\.'
             -- ACTIVATION-001: the activation prerequisite check reads commercial facts only at the
             -- moment of an explicit activation; it is not on any operational path.
             and p.proname not in ('capability_allowed', 'building_go_live_status_internal', 'activation_prerequisites')),
  0, 'no intake, tracking, operational or notification function reads the commercial schema');
select lives_ok($$ insert into public.spaces (organization_id, building_id, floor_id, name, kind)
  select 'e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'e3000000-0000-4000-8000-00000000fa01', 'Office ' || g, 'office'
  from generate_series(10, 40) g $$, 'spaces are still created freely above contracted capacity');
set local role commercial_owner;
select ok((commercial.capacity_counts('e3000000-0000-4000-8000-00000000ba01') ->> 'calculated_units')::int > 30,
  'capacity is now well above the contracted units (informational only)');
reset role;

-- 12. Entitlement is evaluated after, and never instead of, permission and scope.
set local role authenticated;
set local request.jwt.claims to '{"sub":"e3000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'core.guest_reporting'), true,
  'core capabilities are available to a manager in their building');
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02', 'optional.test_feature'), false,
  'cross-building probe: a manager of A1 cannot learn A2''s optional entitlement');
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'planned.advanced_analytics'), false,
  'planned capabilities are unavailable');
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000bb01', 'core.guest_reporting'), false,
  'a building of another organisation is never evaluated');
set local request.jwt.claims to '{"sub":"e3000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02', 'optional.test_feature'), true,
  'the technician in scope for A2 sees A2''s plan option');
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba01', 'optional.test_feature'), false,
  'but not for A1, which is outside their scope');
select throws_ok($$ select public.building_go_live_status('e3000000-0000-4000-8000-0000000000a0', 'e3000000-0000-4000-8000-00000000ba02') $$,
  '42501', null, 'an entitlement grants no administrator action (the existing permission check still refuses)');
set local request.jwt.claims to '{"sub":"e3000000-0000-4000-8000-000000000009","role":"authenticated"}';
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', null, 'optional.test_org_feature'), false,
  'another organisation''s administrator cannot probe org A''s organisation entitlement');
set local request.jwt.claims to '{"sub":"e3000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is(private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', null, 'optional.test_org_feature'), false,
  'org A''s organisation entitlement ended with its agreement');
select throws_ok($$ select * from commercial.plans $$, '42501', null, 'authenticated users cannot use the commercial schema');
reset role;
set local role anon;
select throws_ok($$ select private.capability_allowed('e3000000-0000-4000-8000-0000000000a0', null, 'core.guest_reporting') $$,
  '42501', null, 'anon cannot evaluate entitlements');
reset role;

-- Forced RLS really applies to the owner: without its select policy, the owner sees no rows.
-- (Last, because it drops a policy; the whole file is rolled back.)
set local role commercial_owner;
select ok((select count(*) from commercial.plans) >= 4, 'the owner sees plans through its explicit policy');
drop policy owner_select on commercial.plans;
select is((select count(*)::int from commercial.plans), 0,
  'with the owner policy removed the owner sees nothing: ownership does not bypass forced RLS');
reset role;

select * from finish();
rollback;
