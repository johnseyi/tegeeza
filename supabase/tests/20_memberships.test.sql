-- Membership integrity: escalation, self-changes, last administrator, assignments, bootstrap.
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


-- >>> acting as a_admin2
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$ update public.organization_memberships set role = 'technician' where id = 'aa000000-0000-4000-8000-00000000e005' $$, '42501', null, 'administrators cannot change their own role');
select throws_ok($$ update public.organization_memberships set status = 'suspended' where id = 'aa000000-0000-4000-8000-00000000e005' $$, '42501', null, 'administrators cannot change their own status');

-- >>> acting as a_admin
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ update public.organization_memberships set user_id = 'e1000000-0000-4000-8000-000000000001' where id = 'aa000000-0000-4000-8000-00000000e002' $$, '42501', null, 'membership user_id cannot be rewritten');
select throws_ok($$ update public.organization_memberships set organization_id = 'bb000000-0000-4000-8000-000000000000' where id = 'aa000000-0000-4000-8000-00000000e002' $$, '42501', null, 'membership organization_id cannot be rewritten');
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role) values ('bb000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'org_admin') $$, '42501', null, 'org A admin cannot create memberships in org B');
select lives_ok($$ update public.organization_memberships set role = 'org_admin' where id = 'bb000000-0000-4000-8000-00000000e001' $$, 'org A admin update of org B membership is filtered');
select lives_ok($$ delete from public.organization_memberships where id = 'bb000000-0000-4000-8000-00000000e001' $$, 'org A admin delete of org B membership is filtered');
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role, tenant_company_id) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'tenant_rep', 'bb000000-0000-4000-8000-0000000007b1') $$, '23503', null, 'tenant rep cannot be linked to another organization''s tenant company');
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'tenant_rep') $$, '23514', null, 'tenant rep membership requires a tenant company');
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role, tenant_company_id) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'technician', 'aa000000-0000-4000-8000-0000000007a1') $$, '23514', null, 'only tenant reps may have a tenant company');
select throws_ok($$ insert into public.building_assignments (organization_id, membership_id, building_id) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-00000000e003', 'aa000000-0000-4000-8000-0000000000b1') $$, '23514', null, 'building assignments require a building_manager membership');
select throws_ok($$ insert into public.building_assignments (organization_id, membership_id, building_id) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-00000000e002', 'bb000000-0000-4000-8000-0000000000b1') $$, '23503', null, 'building assignment cannot reference another organization''s building');
select lives_ok($$ insert into public.organization_memberships (organization_id, user_id, role) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'technician') $$, 'org A admin can add a member to org A');
-- Provenance cannot be forged (GEN-004 finding).
select lives_ok($$ insert into public.organization_memberships (organization_id, user_id, role, created_by) values ('aa000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000004', 'technician', 'e1000000-0000-4000-8000-000000000001') $$, 'membership insert with a forged created_by is accepted…');
select is((select created_by from public.organization_memberships where organization_id = 'aa000000-0000-4000-8000-000000000000' and user_id = 'd1000000-0000-4000-8000-000000000004'), 'a1000000-0000-4000-8000-000000000001'::uuid, '…but created_by is recorded as the acting administrator');
select lives_ok($$ insert into public.building_assignments (organization_id, membership_id, building_id, created_by) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-00000000e002', 'aa000000-0000-4000-8000-0000000000b2', 'e1000000-0000-4000-8000-000000000001') $$, 'building assignment insert with a forged created_by is accepted…');
select is((select created_by from public.building_assignments where membership_id = 'aa000000-0000-4000-8000-00000000e002' and building_id = 'aa000000-0000-4000-8000-0000000000b2'), 'a1000000-0000-4000-8000-000000000001'::uuid, '…but building assignment created_by is the acting administrator');
select lives_ok($$ update public.organization_memberships set role = 'technician' where id = 'aa000000-0000-4000-8000-00000000e002' $$, 'org A admin can change a manager to technician');
select results_eq($$ select count(*)::int from public.building_assignments where membership_id = 'aa000000-0000-4000-8000-00000000e002' $$, array[0], 'changing role away from building_manager removes building assignments');
select lives_ok($$ update public.organization_memberships set role = 'building_manager' where id = 'aa000000-0000-4000-8000-00000000e005' $$, 'org A admin can demote another admin while one admin remains');
select throws_ok($$ delete from public.organization_memberships where id = 'aa000000-0000-4000-8000-00000000e001' $$, '23514', null, 'the last active administrator cannot be removed');
select throws_ok($$ update public.organization_memberships set role = 'technician' where id = 'aa000000-0000-4000-8000-00000000e001' $$, '42501', null, 'the last administrator cannot demote themselves (self-change)');

-- >>> acting as a_admin2
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000005","role":"authenticated"}';
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role) values ('aa000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000004', 'org_admin') $$, '42501', null, 'a demoted administrator immediately loses admin rights');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select throws_ok($$ update public.organization_memberships set status = 'suspended' where id = 'aa000000-0000-4000-8000-00000000e001' $$, '23514', null, 'even privileged operator sessions cannot suspend the last administrator');
select throws_ok($$ delete from public.organization_memberships where id = 'aa000000-0000-4000-8000-00000000e001' $$, '23514', null, 'even privileged operator sessions cannot delete the last administrator');
select throws_ok($$ update public.organizations set slug = 'renamed' where id = 'aa000000-0000-4000-8000-000000000000' $$, '23514', null, 'organization slug is immutable');

-- >>> acting as outsider
set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select private.bootstrap_organization('rogue-org', 'Rogue', 'e1000000-0000-4000-8000-000000000001') $$, '42501', null, 'authenticated users cannot bootstrap organizations');

-- >>> acting as anon
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select private.bootstrap_organization('rogue-org', 'Rogue', 'e1000000-0000-4000-8000-000000000001') $$, '42501', null, 'anon cannot bootstrap organizations');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select throws_ok($$ select private.bootstrap_organization('no-admin', 'No Admin', null) $$, '23514', null, 'bootstrap requires an initial administrator');
select lives_ok($$ select private.bootstrap_organization('org-c', 'Org C (synthetic)', 'e1000000-0000-4000-8000-000000000001') $$, 'operator can bootstrap an organization');
select is((select count(*)::int from public.organization_memberships m join public.organizations o on o.id = m.organization_id where o.slug = 'org-c' and m.role = 'org_admin' and m.status = 'active'), 1, 'bootstrapped organization has exactly one active administrator');

select * from finish();
rollback;
