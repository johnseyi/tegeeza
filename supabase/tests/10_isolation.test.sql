-- Cross-organisation, cross-building and role isolation (reads, inserts, updates, deletes).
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


-- >>> acting as anon
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select 1 from public.organizations $$, '42501', null, 'anon cannot read organizations');
select throws_ok($$ select 1 from public.profiles $$, '42501', null, 'anon cannot read profiles');
select throws_ok($$ select 1 from public.tenant_companies $$, '42501', null, 'anon cannot read tenant_companies');
select throws_ok($$ select 1 from public.organization_memberships $$, '42501', null, 'anon cannot read organization_memberships');
select throws_ok($$ select 1 from public.buildings $$, '42501', null, 'anon cannot read buildings');
select throws_ok($$ select 1 from public.floors $$, '42501', null, 'anon cannot read floors');
select throws_ok($$ select 1 from public.spaces $$, '42501', null, 'anon cannot read spaces');
select throws_ok($$ select 1 from public.building_assignments $$, '42501', null, 'anon cannot read building_assignments');
select throws_ok($$ select 1 from public.occupancies $$, '42501', null, 'anon cannot read occupancies');
select throws_ok($$ select 1 from public.support_access_grants $$, '42501', null, 'anon cannot read support_access_grants');
select throws_ok($$ insert into public.buildings (organization_id, name) values ('aa000000-0000-4000-8000-000000000000', 'x') $$, '42501', null, 'anon cannot insert buildings');
select throws_ok($$ select 1 from private.platform_staff $$, '42501', null, 'anon cannot read private.platform_staff');

-- >>> acting as outsider
set local role authenticated;
set local request.jwt.claims to '{"sub":"e1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq($$ select count(*)::int from public.organizations $$, array[0], 'authenticated outsider sees no organizations');
select results_eq($$ select count(*)::int from public.tenant_companies $$, array[0], 'authenticated outsider sees no tenant_companies');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[0], 'authenticated outsider sees no organization_memberships');
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'authenticated outsider sees no buildings');
select results_eq($$ select count(*)::int from public.floors $$, array[0], 'authenticated outsider sees no floors');
select results_eq($$ select count(*)::int from public.spaces $$, array[0], 'authenticated outsider sees no spaces');
select results_eq($$ select count(*)::int from public.building_assignments $$, array[0], 'authenticated outsider sees no building_assignments');
select results_eq($$ select count(*)::int from public.occupancies $$, array[0], 'authenticated outsider sees no occupancies');
select results_eq($$ select count(*)::int from public.support_access_grants $$, array[0], 'authenticated outsider sees no support_access_grants');
select results_eq($$ select display_name::text from public.profiles order by 1 $$, array['']::text[], 'outsider sees only own (blank) profile');
select throws_ok($$ insert into public.organizations (slug, name) values ('rogue', 'Rogue') $$, '42501', null, 'users cannot create organizations directly');
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'org_admin') $$, '42501', null, 'outsider cannot add themselves to an organization');

-- >>> acting as a_admin
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq($$ select name::text from public.organizations order by 1 $$, array['Org A (synthetic)']::text[], 'org A admin sees only org A');
select results_eq($$ select name::text from public.buildings order by 1 $$, array['A1', 'A2']::text[], 'org A admin sees all org A buildings and none of org B');
select results_eq($$ select count(*)::int from public.floors $$, array[2], 'org A admin sees only org A floors');
select results_eq($$ select count(*)::int from public.spaces $$, array[5], 'org A admin sees only org A spaces');
select results_eq($$ select count(*)::int from public.tenant_companies $$, array[2], 'org A admin sees only org A tenant companies');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[6], 'org A admin sees all org A memberships only');
select results_eq($$ select count(*)::int from public.occupancies $$, array[2], 'org A admin sees only org A occupancies');
select results_eq($$ select count(*)::int from public.profiles $$, array[6], 'org A admin sees profiles of org A members only');
select throws_ok($$ insert into public.buildings (organization_id, name) values ('bb000000-0000-4000-8000-000000000000', 'Injected') $$, '42501', null, 'org A admin cannot insert a building into org B');
select throws_ok($$ insert into public.floors (organization_id, building_id, label) values ('aa000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b1', 'forged') $$, '23503', null, 'forged org A id + org B building is rejected by composite foreign key');
select throws_ok($$ insert into public.floors (organization_id, building_id, label) values ('bb000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-0000000000b1', 'forged') $$, '42501', null, 'org A admin cannot insert a floor into an org B building');
select throws_ok($$ insert into public.spaces (organization_id, building_id, floor_id, name, kind) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000000f2', 'forged', 'office') $$, '23503', null, 'space cannot reference a floor from another building');
select throws_ok($$ update public.buildings set organization_id = 'bb000000-0000-4000-8000-000000000000' where id = 'aa000000-0000-4000-8000-0000000000b1' $$, '42501', null, 'tenancy keys cannot be updated (column privilege)');
select lives_ok($$ update public.buildings set name = 'Hacked' where id = 'bb000000-0000-4000-8000-0000000000b1' $$, 'update of org B building is filtered (no error)');
select lives_ok($$ delete from public.spaces where id = 'bb000000-0000-4000-8000-0000000005a1' $$, 'delete of org B space is filtered (no error)');
select lives_ok($$ update public.organizations set name = 'Org A renamed' where id = 'aa000000-0000-4000-8000-000000000000' $$, 'org A admin can rename own organization');
select throws_ok($$ insert into public.tenant_companies (organization_id, name) values ('bb000000-0000-4000-8000-000000000000', 'Injected') $$, '42501', null, 'org A admin cannot create tenant companies in org B');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select name from public.buildings where id = 'bb000000-0000-4000-8000-0000000000b1'), 'B1', 'org B building unchanged after cross-org update attempt');
select is((select count(*)::int from public.spaces where id = 'bb000000-0000-4000-8000-0000000005a1'), 1, 'org B space still exists after cross-org delete attempt');

-- >>> acting as a_bm
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq($$ select name::text from public.buildings order by 1 $$, array['A1']::text[], 'building manager sees only the assigned building');
select results_eq($$ select label::text from public.floors order by 1 $$, array['A1-G']::text[], 'building manager sees only floors of the assigned building');
select results_eq($$ select count(*)::int from public.spaces $$, array[4], 'building manager sees only spaces of the assigned building');
select results_eq($$ select count(*)::int from public.occupancies $$, array[1], 'building manager sees only occupancies of the assigned building');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[1], 'building manager sees only own membership');
select results_eq($$ select count(*)::int from public.tenant_companies $$, array[2], 'building manager sees org tenant companies (to manage occupancy)');
select lives_ok($$ insert into public.floors (organization_id, building_id, label) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'A1-L1') $$, 'building manager can add a floor to the assigned building');
select throws_ok($$ insert into public.floors (organization_id, building_id, label) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'A2-L1') $$, '42501', null, 'building manager cannot add a floor to an unassigned building');
select throws_ok($$ insert into public.buildings (organization_id, name) values ('aa000000-0000-4000-8000-000000000000', 'A3') $$, '42501', null, 'building manager cannot create buildings');
select throws_ok($$ insert into public.tenant_companies (organization_id, name) values ('aa000000-0000-4000-8000-000000000000', 'TA3') $$, '42501', null, 'building manager cannot create tenant companies');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000005b1', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2030-01-01') $$, '42501', null, 'building manager cannot add occupancy in an unassigned building');
select lives_ok($$ update public.spaces set name = 'Hacked' where id = 'aa000000-0000-4000-8000-0000000005b1' $$, 'update of unassigned-building space is filtered');
select lives_ok($$ update public.organization_memberships set role = 'org_admin' where id = 'aa000000-0000-4000-8000-00000000e002' $$, 'building manager self-promotion is filtered (not an admin)');
select throws_ok($$ insert into public.organization_memberships (organization_id, user_id, role) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'technician') $$, '42501', null, 'building manager cannot create memberships');
select throws_ok($$ insert into public.building_assignments (organization_id, membership_id, building_id) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-00000000e002', 'aa000000-0000-4000-8000-0000000000b2') $$, '42501', null, 'building manager cannot assign themselves another building');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select name from public.spaces where id = 'aa000000-0000-4000-8000-0000000005b1'), 'A2 Office', 'unassigned-building space unchanged');
select is((select role::text from public.organization_memberships where id = 'aa000000-0000-4000-8000-00000000e002'), 'building_manager', 'building manager role unchanged');

-- >>> acting as a_tech
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated"}';
select results_eq($$ select id::text from public.organizations order by 1 $$, array['aa000000-0000-4000-8000-000000000000']::text[], 'technician sees own organization metadata');
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'technician has no default access to buildings');
select results_eq($$ select count(*)::int from public.floors $$, array[0], 'technician has no default access to floors');
select results_eq($$ select count(*)::int from public.spaces $$, array[0], 'technician has no default access to spaces');
select results_eq($$ select count(*)::int from public.tenant_companies $$, array[0], 'technician has no default access to tenant_companies');
select results_eq($$ select count(*)::int from public.occupancies $$, array[0], 'technician has no default access to occupancies');
select results_eq($$ select count(*)::int from public.building_assignments $$, array[0], 'technician has no default access to building_assignments');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[1], 'technician sees only own membership');

-- >>> acting as a_rep
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000004","role":"authenticated"}';
select results_eq($$ select name::text from public.tenant_companies order by 1 $$, array['Tenant TA1']::text[], 'tenant rep sees only own tenant company');
select results_eq($$ select count(*)::int from public.occupancies $$, array[1], 'tenant rep sees only own company occupancies');
select results_eq($$ select count(*)::int from public.occupancies where tenant_company_id <> 'aa000000-0000-4000-8000-0000000007a1' $$, array[0], 'tenant rep cannot see other tenant occupancies');
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'tenant rep has no building management access');
select lives_ok($$ update public.tenant_companies set name = 'x' where id = 'aa000000-0000-4000-8000-0000000007a1' $$, 'tenant rep update of tenant company is filtered');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select name from public.tenant_companies where id = 'aa000000-0000-4000-8000-0000000007a1'), 'Tenant TA1', 'tenant company unchanged by tenant rep');

-- >>> acting as multi
set local role authenticated;
set local request.jwt.claims to '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq($$ select id::text from public.organizations order by 1 $$, array['aa000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-000000000000']::text[], 'multi-org user sees both organizations');
select results_eq($$ select name::text from public.buildings order by 1 $$, array['A2', 'B1', 'B2']::text[], 'multi-org user: all org B buildings (admin) and only A2 in org A (manager)');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[3], 'multi-org user sees all org B memberships plus own org A membership');
select throws_ok($$ insert into public.buildings (organization_id, name) values ('aa000000-0000-4000-8000-000000000000', 'A9') $$, '42501', null, 'admin role in org B grants nothing in org A');
select lives_ok($$ insert into public.floors (organization_id, building_id, label) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'A2-L1') $$, 'manager role in org A works for assigned building A2');
select throws_ok($$ insert into public.floors (organization_id, building_id, label) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'A1-X') $$, '42501', null, 'multi-org user cannot write to unassigned building A1');

-- >>> acting as staff_none
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-4000-8000-000000000004","role":"authenticated"}';
select results_eq($$ select count(*)::int from public.organizations where id in ('aa000000-0000-4000-8000-000000000000', 'bb000000-0000-4000-8000-000000000000') $$, array[2], 'platform staff can see organization metadata');
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'platform staff without a grant cannot read buildings');
select results_eq($$ select count(*)::int from public.tenant_companies $$, array[0], 'platform staff without a grant cannot read tenant_companies');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[0], 'platform staff without a grant cannot read organization_memberships');
select results_eq($$ select count(*)::int from public.occupancies $$, array[0], 'platform staff without a grant cannot read occupancies');
select results_eq($$ select count(*)::int from public.spaces $$, array[0], 'platform staff without a grant cannot read spaces');

-- >>> acting as staff_ok
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq($$ select name::text from public.buildings order by 1 $$, array['A1', 'A2']::text[], 'platform staff with a valid grant can read only the granting organization');
select results_eq($$ select count(*)::int from public.organization_memberships $$, array[6], 'valid grant: org A memberships readable');
select results_eq($$ select count(*)::int from public.buildings where organization_id = 'bb000000-0000-4000-8000-000000000000' $$, array[0], 'valid grant for org A gives nothing in org B');
select throws_ok($$ insert into public.buildings (organization_id, name) values ('aa000000-0000-4000-8000-000000000000', 'Support') $$, '42501', null, 'support grant is read-only (no insert)');
select lives_ok($$ update public.buildings set name = 'Support edit' where id = 'aa000000-0000-4000-8000-0000000000b1' $$, 'support update is filtered');
select throws_ok($$ insert into public.support_access_grants (organization_id, platform_user_id, reason, expires_at) values ('bb000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000001', 'self grant attempt', now() + interval '1 day') $$, '42501', null, 'platform staff cannot grant themselves access');

-- >>> acting as staff_exp
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'expired support grant gives no access');

-- >>> acting as staff_rev
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-4000-8000-000000000003","role":"authenticated"}';
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'revoked support grant gives no access');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select name from public.buildings where id = 'aa000000-0000-4000-8000-0000000000b1'), 'A1', 'building unchanged after support update attempt');

-- >>> acting as a_admin
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ insert into public.support_access_grants (organization_id, platform_user_id, reason, expires_at) values ('aa000000-0000-4000-8000-000000000000', 'e1000000-0000-4000-8000-000000000001', 'not staff', now() + interval '1 day') $$, '23514', null, 'support access can only be granted to platform staff');
select throws_ok($$ insert into public.support_access_grants (organization_id, platform_user_id, reason, expires_at) values ('bb000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000004', 'wrong org', now() + interval '1 day') $$, '42501', null, 'org A admin cannot grant access to org B');
select throws_ok($$ insert into public.support_access_grants (organization_id, platform_user_id, reason, expires_at) values ('aa000000-0000-4000-8000-000000000000', 'd1000000-0000-4000-8000-000000000004', 'too long', now() + interval '30 days') $$, '23514', null, 'support grants are limited to 7 days');
select lives_ok($$ update public.support_access_grants set revoked_at = now(), revoked_by = 'a1000000-0000-4000-8000-000000000001' where platform_user_id = 'd1000000-0000-4000-8000-000000000001' $$, 'org A admin can revoke a support grant');
select throws_ok($$ update public.support_access_grants set revoked_at = now(), revoked_by = 'a1000000-0000-4000-8000-000000000001' where platform_user_id = 'd1000000-0000-4000-8000-000000000001' $$, '23514', null, 'a revoked grant cannot be revoked again');

-- >>> acting as staff_ok
set local role authenticated;
set local request.jwt.claims to '{"sub":"d1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select results_eq($$ select count(*)::int from public.buildings $$, array[0], 'revocation takes effect immediately');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';

select * from finish();
rollback;
