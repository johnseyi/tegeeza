-- M2 guest intake (Option A PoC): gateway privileges, intake functions, RLS, tokens, events.
-- Each test file embeds the same synthetic fixture so it is self-contained and order-independent.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ===== Synthetic fixture (runs as the migration owner; rolled back at the end) =====
-- Org A: buildings A1, A2.  Org B: buildings B1, B2.
-- Users: a_admin, a_admin2 (org A admins), a_bm (manager of A1 only), a_tech, a_rep (tenant TA1),
--        b_admin, multi (admin of B AND manager of A2), staff_ok / staff_exp / staff_rev / staff_none,
--        outsider (authenticated, no membership).
insert into auth.users (id, email, aud, role) values
  ('a1000000-0000-4000-8000-000000000001', 'a.admin@example.test', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000002', 'a.bm@example.test', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000003', 'a.tech@example.test', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000004', 'a.rep@example.test', 'authenticated', 'authenticated'),
  ('a1000000-0000-4000-8000-000000000005', 'a.admin2@example.test', 'authenticated', 'authenticated'),
  ('b1000000-0000-4000-8000-000000000001', 'b.admin@example.test', 'authenticated', 'authenticated'),
  ('c1000000-0000-4000-8000-000000000001', 'multi@example.test', 'authenticated', 'authenticated'),
  ('d1000000-0000-4000-8000-000000000001', 'staff.ok@example.test', 'authenticated', 'authenticated'),
  ('d1000000-0000-4000-8000-000000000002', 'staff.expired@example.test', 'authenticated', 'authenticated'),
  ('d1000000-0000-4000-8000-000000000003', 'staff.revoked@example.test', 'authenticated', 'authenticated'),
  ('d1000000-0000-4000-8000-000000000004', 'staff.none@example.test', 'authenticated', 'authenticated'),
  ('e1000000-0000-4000-8000-000000000001', 'outsider@example.test', 'authenticated', 'authenticated');

insert into private.platform_staff (user_id) values
  ('d1000000-0000-4000-8000-000000000001'), ('d1000000-0000-4000-8000-000000000002'),
  ('d1000000-0000-4000-8000-000000000003'), ('d1000000-0000-4000-8000-000000000004');

insert into public.organizations (id, slug, name) values
  ('aa000000-0000-4000-8000-000000000000', 'org-a', 'Org A (synthetic)'),
  ('bb000000-0000-4000-8000-000000000000', 'org-b', 'Org B (synthetic)');

insert into public.tenant_companies (id, organization_id, name) values
  ('aa000000-0000-4000-8000-0000000007a1', 'aa000000-0000-4000-8000-000000000000', 'Tenant TA1'),
  ('aa000000-0000-4000-8000-0000000007a2', 'aa000000-0000-4000-8000-000000000000', 'Tenant TA2'),
  ('bb000000-0000-4000-8000-0000000007b1', 'bb000000-0000-4000-8000-000000000000', 'Tenant TB1');

insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('aa000000-0000-4000-8000-00000000e001', 'aa000000-0000-4000-8000-000000000000', 'a1000000-0000-4000-8000-000000000001', 'org_admin', null),
  ('aa000000-0000-4000-8000-00000000e002', 'aa000000-0000-4000-8000-000000000000', 'a1000000-0000-4000-8000-000000000002', 'building_manager', null),
  ('aa000000-0000-4000-8000-00000000e003', 'aa000000-0000-4000-8000-000000000000', 'a1000000-0000-4000-8000-000000000003', 'technician', null),
  ('aa000000-0000-4000-8000-00000000e004', 'aa000000-0000-4000-8000-000000000000', 'a1000000-0000-4000-8000-000000000004', 'tenant_rep', 'aa000000-0000-4000-8000-0000000007a1'),
  ('aa000000-0000-4000-8000-00000000e005', 'aa000000-0000-4000-8000-000000000000', 'a1000000-0000-4000-8000-000000000005', 'org_admin', null),
  ('aa000000-0000-4000-8000-00000000e006', 'aa000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-000000000001', 'building_manager', null),
  ('bb000000-0000-4000-8000-00000000e001', 'bb000000-0000-4000-8000-000000000000', 'b1000000-0000-4000-8000-000000000001', 'org_admin', null),
  ('bb000000-0000-4000-8000-00000000e002', 'bb000000-0000-4000-8000-000000000000', 'c1000000-0000-4000-8000-000000000001', 'org_admin', null);

insert into public.buildings (id, organization_id, name) values
  ('aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-000000000000', 'A1'),
  ('aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-000000000000', 'A2'),
  ('bb000000-0000-4000-8000-0000000000b1', 'bb000000-0000-4000-8000-000000000000', 'B1'),
  ('bb000000-0000-4000-8000-0000000000b2', 'bb000000-0000-4000-8000-000000000000', 'B2');

insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-00000000e002', 'aa000000-0000-4000-8000-0000000000b1'),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-00000000e006', 'aa000000-0000-4000-8000-0000000000b2');

insert into public.floors (id, organization_id, building_id, label) values
  ('aa000000-0000-4000-8000-0000000000f1', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'A1-G'),
  ('aa000000-0000-4000-8000-0000000000f2', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'A2-G'),
  ('bb000000-0000-4000-8000-0000000000f1', 'bb000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b1', 'B1-G'),
  ('bb000000-0000-4000-8000-0000000000f2', 'bb000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b2', 'B2-G');

insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000000f1', 'A1 Office', 'office'),
  ('aa000000-0000-4000-8000-0000000005a2', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000000f1', 'A1 Lobby', 'common_area'),
  ('aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000000f1', 'A1 Co-working', 'shared_office'),
  ('aa000000-0000-4000-8000-0000000005a4', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000000f1', 'A1 Restroom', 'restroom'),
  ('aa000000-0000-4000-8000-0000000005b1', 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000000f2', 'A2 Office', 'office'),
  ('bb000000-0000-4000-8000-0000000005a1', 'bb000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b1', 'bb000000-0000-4000-8000-0000000000f1', 'B1 Office', 'office');

insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2026-01-01'),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000005b1', 'aa000000-0000-4000-8000-0000000007a2', 'exclusive', date '2026-01-01'),
  ('bb000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b1', 'bb000000-0000-4000-8000-0000000005a1', 'bb000000-0000-4000-8000-0000000007b1', 'exclusive', date '2026-01-01');

-- Support grants: valid (staff_ok -> A), revoked (staff_rev -> A), expired (staff_exp -> A).
insert into public.support_access_grants (organization_id, platform_user_id, granted_by, reason, expires_at) values
  ('aa000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', 'Synthetic valid grant', now() + interval '1 day'),
  ('aa000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', 'Synthetic revoked grant', now() + interval '1 day');
update public.support_access_grants
  set revoked_at = now(), revoked_by = 'a1000000-0000-4000-8000-000000000001'
  where platform_user_id = 'd1000000-0000-4000-8000-000000000003';
-- An already-expired grant cannot be created through the guarded path (created_at is forced to
-- now() and the duration must be positive), so the guard trigger is bypassed for this fixture row
-- only. ALTER TABLE is transactional and rolled back with the test.
alter table public.support_access_grants disable trigger support_access_grants_guard;
insert into public.support_access_grants (organization_id, platform_user_id, granted_by, reason, created_at, expires_at) values
  ('aa000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', 'Synthetic expired grant', now() - interval '2 days', now() - interval '1 day');
alter table public.support_access_grants enable trigger support_access_grants_guard;
-- ===== End fixture =====

-- ===== M2 fixture (operator) =====
select private.install_default_categories('aa000000-0000-4000-8000-000000000000');
select private.install_default_categories('bb000000-0000-4000-8000-000000000000');
insert into public.location_tokens (organization_id, building_id, space_id, token_hash) values
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', extensions.digest('loc_a1_office', 'sha256')),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a2', extensions.digest('loc_a1_lobby', 'sha256')),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a4', extensions.digest('loc_a1_restroom', 'sha256')),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000005b1', extensions.digest('loc_a2_office', 'sha256')),
  ('bb000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b1', 'bb000000-0000-4000-8000-0000000005a1', extensions.digest('loc_b1_office', 'sha256'));
update public.location_tokens set status = 'revoked' where token_hash = extensions.digest('loc_a2_office', 'sha256');
update public.spaces set is_reportable = false where id = 'aa000000-0000-4000-8000-0000000005a4';
update public.issue_categories set is_active = false where organization_id = 'aa000000-0000-4000-8000-000000000000' and key = 'pest_control';

-- ===================== Gateway role privileges =====================
select ok((select not rolsuper and not rolbypassrls and not rolcanlogin and not rolcreaterole and not rolcreatedb and not rolreplication
           from pg_roles where rolname = 'intake_gateway'), 'intake_gateway: no superuser, BYPASSRLS, login, createrole, createdb or replication');
select is_empty($$ select g.rolname from pg_auth_members m join pg_roles r on r.oid = m.member join pg_roles g on g.oid = m.roleid
                   where r.rolname = 'intake_gateway' $$, 'intake_gateway is a member of no other role (anon, authenticated, service_role, …)');
select is_empty($$ select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname in ('public', 'private', 'intake', 'auth', 'storage') and c.relkind in ('r', 'p', 'v', 'm', 'f')
                     and (has_table_privilege('intake_gateway', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                          or has_any_column_privilege('intake_gateway', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')) $$,
                'intake_gateway has no table or column privileges anywhere (public, private, intake, auth, storage)');
select results_eq($$ select p.proname::text collate "default" from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                     where n.nspname in ('public', 'private', 'intake') and has_function_privilege('intake_gateway', p.oid, 'EXECUTE') order by 1 $$,
                  array['deployment_environment', 'open_tracking', 'resolve_location', 'submit_report', 'track', 'tracking_action'], 'intake_gateway can execute exactly the guest functions (resolve, submit, track, tracking_action — Sprint 007; deployment_environment — ACTIVATION-001; open_tracking — TRACKING-001)');
select ok(not has_schema_privilege('intake_gateway', 'private', 'USAGE'), 'intake_gateway has no USAGE on private');
select ok(not has_schema_privilege('anon', 'intake', 'USAGE') and not has_schema_privilege('authenticated', 'intake', 'USAGE'),
          'anon and authenticated have no USAGE on the intake schema');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'intake' and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE')) $$,
                'anon and authenticated cannot execute any intake function');
select is_empty($$ select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_roles r on r.oid = p.proowner
                   where n.nspname = 'intake' and p.prosecdef and (r.rolsuper or not r.rolbypassrls or not coalesce(p.proconfig @> array['search_path=""'], false)) $$,
                'intake SECURITY DEFINER functions: non-superuser BYPASSRLS owner and empty search_path');
select is_empty($$ select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'intake' and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity) $$,
                'intake tables have RLS enabled and forced (defence in depth)');

-- pgTAP's own functions live in `extensions`, which the gateway (correctly) cannot use. Grant it
-- inside this rolled-back test transaction so assertions can run while acting as the gateway. The
-- privilege checks above ran before this grant.
grant usage on schema extensions to intake_gateway;

-- ===================== As the gateway: nothing but the two functions =====================

set local role intake_gateway;
set local request.jwt.claims to '';
select throws_ok($$ select 1 from public.tickets $$, '42501', null, 'gateway cannot read tickets');
select throws_ok($$ insert into public.tickets (organization_id) values ('aa000000-0000-4000-8000-000000000000') $$, '42501', null, 'gateway cannot insert tickets directly');
select throws_ok($$ select 1 from public.location_tokens $$, '42501', null, 'gateway cannot read location tokens');
select throws_ok($$ select 1 from public.tracking_tokens $$, '42501', null, 'gateway cannot read tracking tokens');
select throws_ok($$ select 1 from intake.submissions $$, '42501', null, 'gateway cannot read idempotency records');
select throws_ok($$ select intake.rate_limit_hit('location', 'x') $$, '42501', null, 'gateway cannot call internal rate-limit function');
select throws_ok($$ select intake.cleanup() $$, '42501', null, 'gateway cannot call housekeeping');
select throws_ok($$ select private.is_org_admin('aa000000-0000-4000-8000-000000000000') $$, '42501', null, 'gateway cannot call private helpers');
select throws_ok($$ update public.organizations set name = 'x' $$, '42501', null, 'gateway cannot modify customer data');

-- resolve_location
select results_eq($$ select availability, building_name, location_label from intake.resolve_location(extensions.digest('loc_a1_office', 'sha256')) $$,
                  $$ values ('available'::text, 'A1'::text, 'A1-G · A1 Office'::text) $$, 'valid token resolves to building, floor and space label');
select is((select jsonb_array_length(categories) from intake.resolve_location(extensions.digest('loc_a1_office', 'sha256'))), 8, 'only active categories are offered (pest control deactivated)');
select ok((select categories::text !~ '[0-9a-f]{8}-[0-9a-f]{4}' from intake.resolve_location(extensions.digest('loc_a1_office', 'sha256'))), 'resolved data contains no internal ids');
select is((select availability from intake.resolve_location(extensions.digest('loc_a2_office', 'sha256'))), 'unavailable', 'revoked token is unavailable');
select is((select availability from intake.resolve_location(extensions.digest('loc_unknown', 'sha256'))), 'unavailable', 'unknown token is unavailable');
select is((select availability from intake.resolve_location(extensions.digest('loc_a1_restroom', 'sha256'))), 'unavailable', 'non-reportable space is unavailable');
select is((select availability from intake.resolve_location('\x00'::bytea)), 'unavailable', 'malformed hash is unavailable');
select is((select building_name from intake.resolve_location(extensions.digest('loc_a2_office', 'sha256'))), null, 'unavailable locations reveal nothing');

-- submit_report: success, attribution, validation, idempotency
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_1', 'sha256'), '11111111-1111-4111-8111-111111111111'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Leaking tap in the kitchen') $$,
                  array[false], 'valid report is accepted');
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_a1_lobby', 'sha256'), extensions.digest('trk_2', 'sha256'), '22222222-2222-4222-8222-222222222222'::uuid, extensions.digest('src_1', 'sha256'), 'cleaning', 'Spill near the entrance') $$,
                  array[false], 'common-area report is accepted without a tenant company');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a2_office', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Revoked location report') $$, 'IN001', null, 'revoked location token is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_unknown', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Unknown location report') $$, 'IN001', null, 'unknown location token is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_restroom', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Not reportable') $$, 'IN001', null, 'non-reportable space is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'no_such_key', 'Bad category') $$, 'IN003', null, 'unknown category is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'pest_control', 'Inactive category') $$, 'IN003', null, 'inactive category is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', '  x ') $$, 'IN004', null, 'too-short description is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333', extensions.digest('src_1', 'sha256'), 'plumbing', repeat('x', 2001)) $$, 'IN004', null, 'over-long description is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_3', 'sha256'), '33333333-3333-4333-8333-333333333333'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Valid text', null, 'not-an-email') $$, 'IN004', null, 'malformed email is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), '\x01'::bytea, '33333333-3333-4333-8333-333333333333', extensions.digest('src_1', 'sha256'), 'plumbing', 'Valid text') $$, 'IN004', null, 'malformed tracking hash is rejected');
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_1b', 'sha256'), '11111111-1111-4111-8111-111111111111'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Leaking tap in the kitchen') $$,
                  array[true], 'same idempotency key and content is a replay, not a duplicate');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_office', 'sha256'), extensions.digest('trk_1c', 'sha256'), '11111111-1111-4111-8111-111111111111'::uuid, extensions.digest('src_1', 'sha256'), 'plumbing', 'Different text this time') $$, 'IN005', null, 'same idempotency key with different content is rejected');
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_b1_office', 'sha256'), extensions.digest('trk_4', 'sha256'), '44444444-4444-4444-8444-444444444444'::uuid, extensions.digest('src_2', 'sha256'), 'electrical', 'Light flickering', 'Sam', 'sam@example.test', '+256 700 000000') $$,
                  array[false], 'org B report with contact details is accepted');

reset role;
set local request.jwt.claims to '';
select is((select count(*)::int from public.tickets where organization_id = 'aa000000-0000-4000-8000-000000000000'), 2, 'org A has exactly two tickets (no duplicate from the replay)');
select results_eq($$ select building_id, space_id, tenant_company_id_at_report, status::text, source::text from public.tickets where description = 'Leaking tap in the kitchen' $$,
                  $$ values ('aa000000-0000-4000-8000-0000000000b1'::uuid, 'aa000000-0000-4000-8000-0000000005a1'::uuid, 'aa000000-0000-4000-8000-0000000007a1'::uuid, 'reported'::text, 'guest_qr'::text) $$,
                  'ticket is bound to the token''s building and space, with the exclusive occupant attributed at report time');
select is((select tenant_company_id_at_report from public.tickets where description = 'Spill near the entrance'), null, 'common-area ticket has no tenant company');
select is((select organization_id from public.tickets where description = 'Light flickering'), 'bb000000-0000-4000-8000-000000000000'::uuid, 'a token determines the organisation (no way to target another org)');
select is((select count(*)::int from public.tracking_tokens t join public.tickets k on k.id = t.ticket_id where k.description = 'Leaking tap in the kitchen'), 2,
          'the replay issued a second tracking capability for the same ticket');
select ok(exists (select 1 from public.tracking_tokens where token_hash = extensions.digest('trk_1', 'sha256')), 'tracking token stored as its SHA-256 hash');
select results_eq($$ select event_type, visibility::text, actor_kind from public.ticket_events e join public.tickets k on k.id = e.ticket_id where k.description = 'Leaking tap in the kitchen' $$,
                  $$ values ('ticket.reported'::text, 'public'::text, 'guest'::text) $$, 'the submission wrote exactly one public reported event');
select ok((select reporter_email = 'sam@example.test' from public.tickets where description = 'Light flickering'), 'contact details stored on the ticket (private)');

-- Rate limits (policies tightened for the test; rolled back)
update intake.rate_limit_policies set max_hits = 1 where scope = 'source_location';

set local role intake_gateway;
set local request.jwt.claims to '';
select lives_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_lobby', 'sha256'), extensions.digest('trk_5', 'sha256'), '55555555-5555-4555-8555-555555555555'::uuid, extensions.digest('src_3', 'sha256'), 'cleaning', 'First from this source') $$, 'first report from a source at a location is allowed');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_lobby', 'sha256'), extensions.digest('trk_6', 'sha256'), '66666666-6666-4666-8666-666666666666'::uuid, extensions.digest('src_3', 'sha256'), 'cleaning', 'Second from this source') $$, 'IN002', null, 'per source+location limit is enforced');
select lives_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_lobby', 'sha256'), extensions.digest('trk_7', 'sha256'), '77777777-7777-4777-8777-777777777777'::uuid, extensions.digest('src_4', 'sha256'), 'cleaning', 'Colleague on the same floor') $$, 'another source at the same location is unaffected');

reset role;
set local request.jwt.claims to '';
select is((select count(*)::int from public.tickets where description = 'Second from this source'), 0, 'a rate-limited report creates nothing');
update intake.rate_limit_policies set max_hits = 3 where scope = 'location';

set local role intake_gateway;
set local request.jwt.claims to '';
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_a1_lobby', 'sha256'), extensions.digest('trk_8', 'sha256'), '88888888-8888-4888-8888-888888888888'::uuid, extensions.digest('src_5', 'sha256'), 'cleaning', 'Third at the lobby') $$, 'IN002', null, 'per-location limit is enforced across sources');

reset role;
set local request.jwt.claims to '';

-- ===================== Staff visibility (RLS) =====================

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 4, 'org A admin sees all org A tickets (and none of org B)');
select throws_ok($$ select token_hash from public.location_tokens $$, '42501', null, 'token hashes are not readable by staff');
select throws_ok($$ select 1 from public.tracking_tokens $$, '42501', null, 'tracking tokens are not readable by staff');
select throws_ok($$ insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description) select 'aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', id, 'R-AAAAAA', 'staff', 'direct insert' from public.issue_categories where organization_id = 'aa000000-0000-4000-8000-000000000000' limit 1 $$, '42501', null, 'staff cannot insert tickets directly (M3 functions only)');
select throws_ok($$ update public.ticket_events set visibility = 'internal' $$, '42501', null, 'staff cannot modify ticket events');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 4, 'building manager of A1 sees A1 tickets');
select is((select count(*)::int from public.tickets where building_id <> 'aa000000-0000-4000-8000-0000000000b1'), 0, 'building manager sees no tickets from unassigned buildings');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 0, 'tenant representatives see no tickets yet (M3 decides)');

set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.tickets where organization_id = 'aa000000-0000-4000-8000-000000000000'), 0, 'org B admin sees no org A tickets');

set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 0, 'outsider sees no tickets');

set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select 1 from public.tickets $$, '42501', null, 'anon cannot read tickets');
select throws_ok($$ select 1 from public.issue_categories $$, '42501', null, 'anon cannot read categories');
select throws_ok($$ select * from intake.resolve_location('\x00'::bytea) $$, '42501', null, 'anon cannot call intake functions');

reset role;
set local request.jwt.claims to '';
select throws_ok($$ delete from public.ticket_events $$, '42501', null, 'ticket events are append-only even for privileged sessions');
select throws_ok($$ update public.ticket_events set data = '{}' $$, '42501', null, 'ticket events cannot be updated even by privileged sessions');

-- ===================== Location token lifecycle =====================

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_label) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', extensions.digest('loc_a1_office_v2', 'sha256'), 'Suite 1 kitchenette') $$, 'rotation: a new token for the space is issued');

reset role;
set local request.jwt.claims to '';
select is((select status::text from public.location_tokens where token_hash = extensions.digest('loc_a1_office', 'sha256')), 'revoked', 'rotation revoked the previous token in the same transaction');
select is((select revoked_by from public.location_tokens where token_hash = extensions.digest('loc_a1_office', 'sha256')), 'a1000000-0000-4000-8000-000000000001'::uuid, 'rotation is attributed to the acting user');

set local role intake_gateway;
set local request.jwt.claims to '';
select is((select availability from intake.resolve_location(extensions.digest('loc_a1_office', 'sha256'))), 'unavailable', 'the old printed code stops working after rotation');
select is((select location_label from intake.resolve_location(extensions.digest('loc_a1_office_v2', 'sha256'))), 'Suite 1 kitchenette', 'the new code works and shows its public label');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ update public.location_tokens set status = 'active' where status = 'revoked' $$, '23514', null, 'a revoked token cannot be reactivated');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000005b1', extensions.digest('loc_bm_forged', 'sha256')) $$, '42501', null, 'building manager cannot issue tokens for an unassigned building');

set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', extensions.digest('loc_cross_org', 'sha256')) $$, '42501', null, 'another organisation cannot issue tokens here');
select throws_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash) values ('bb000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', extensions.digest('loc_cross_org2', 'sha256')) $$, null, null, 'forged org id with another org''s space is rejected (unique/composite key)');

reset role;
set local request.jwt.claims to '';

select is((select status::text from public.location_tokens where token_hash = extensions.digest('loc_a1_office_v2', 'sha256')), 'active', 'forgery attempts left the real token untouched');
select is((select count(*)::int from public.location_tokens where token_hash in (extensions.digest('loc_cross_org', 'sha256'), extensions.digest('loc_cross_org2', 'sha256'), extensions.digest('loc_bm_forged', 'sha256'))), 0, 'no forged token was stored');

-- ===================== Attachments (metadata limits) =====================
insert into public.ticket_attachments (organization_id, ticket_id, storage_path, content_type, byte_size)
  select organization_id, id, 'pending/' || id || '/' || n, 'image/jpeg', 1000 from public.tickets, generate_series(1, 3) n where description = 'Leaking tap in the kitchen';
select throws_ok($$ insert into public.ticket_attachments (organization_id, ticket_id, storage_path, content_type, byte_size) select organization_id, id, 'pending/' || id || '/4', 'image/jpeg', 1000 from public.tickets where description = 'Leaking tap in the kitchen' $$, '23514', null, 'a fourth attachment is rejected');
select throws_ok($$ insert into public.ticket_attachments (organization_id, ticket_id, storage_path, content_type, byte_size) select organization_id, id, 'pending/' || id || '/pdf', 'application/pdf', 1000 from public.tickets where description = 'Spill near the entrance' $$, '23514', null, 'non-image content types are rejected');
select throws_ok($$ insert into public.ticket_attachments (organization_id, ticket_id, storage_path, content_type, byte_size) select organization_id, id, 'pending/' || id || '/big', 'image/png', 5242881 from public.tickets where description = 'Spill near the entrance' $$, '23514', null, 'attachments over 5 MB are rejected');

select * from finish();
rollback;
