-- Occupancy rules (DEC-021): exclusive overlap, shared occupancy, incompatible spaces, kind changes.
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


-- >>> acting as a_admin
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a2', 'exclusive', date '2026-06-01', null) $$, '23P01', null, 'overlapping exclusive occupancy is rejected');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2025-06-01', '2026-02-01'::date) $$, '23P01', null, 'exclusive occupancy overlapping an open-ended one is rejected');
select lives_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a2', 'exclusive', date '2025-01-01', '2026-01-01'::date) $$, 'adjacent (non-overlapping) exclusive occupancy is accepted');
select lives_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on, created_by) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a1', 'shared', date '2026-01-01', null, 'e1000000-0000-4000-8000-000000000001') $$, 'shared occupancy accepted');
select is((select created_by from public.occupancies where space_id = 'aa000000-0000-4000-8000-0000000005a3' and tenant_company_id = 'aa000000-0000-4000-8000-0000000007a1'), 'a1000000-0000-4000-8000-000000000001'::uuid, 'occupancy created_by is the acting user even when a different value is supplied (GEN-004)');
select lives_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a2', 'shared', date '2026-02-01', null) $$, 'a second tenant can share the same space at the same time');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a1', 'shared', date '2026-03-01', null) $$, '23P01', null, 'the same tenant cannot hold overlapping shared occupancies of one space');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2027-01-01', null) $$, '23514', null, 'exclusive occupancy is not permitted on a shared space');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a2', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2026-01-01', null) $$, '23514', null, 'a common area cannot be assigned exclusively');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a2', 'aa000000-0000-4000-8000-0000000007a1', 'shared', date '2026-01-01', null) $$, '23514', null, 'a common area cannot be occupied at all');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a4', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2026-01-01', null) $$, '23514', null, 'a restroom cannot be occupied');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a1', 'shared', date '2028-01-01', null) $$, '23514', null, 'shared occupancy is not permitted on an exclusive office');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'bb000000-0000-4000-8000-0000000007b1', 'exclusive', date '2020-01-01', '2021-01-01'::date) $$, '23503', null, 'tenant company from another organization is rejected');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005b1', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2020-01-01', '2021-01-01'::date) $$, '23503', null, 'space with a forged building id is rejected');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2030-01-01', '2029-01-01'::date) $$, '23514', null, 'end date must be after start date');
select results_eq($$ select count(*)::int from public.occupancies where space_id = 'aa000000-0000-4000-8000-0000000005a2' $$, array[0], 'a space with no occupancy records is vacant');
select throws_ok($$ update public.spaces set kind = 'common_area' where id = 'aa000000-0000-4000-8000-0000000005a1' $$, '23514', null, 'an occupied office cannot be reclassified as a common area');
select throws_ok($$ update public.spaces set kind = 'office' where id = 'aa000000-0000-4000-8000-0000000005a3' $$, '23514', null, 'a shared space with shared occupancies cannot become exclusive-only');
select lives_ok($$ update public.spaces set kind = 'office' where id = 'aa000000-0000-4000-8000-0000000005a2' $$, 'an unoccupied common area can be reclassified before leasing');
select lives_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a2', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', date '2026-01-01', null) $$, 'after reclassification the space can be leased exclusively');
select lives_ok($$ update public.occupancies set ends_on = date '2026-12-01' where space_id = 'aa000000-0000-4000-8000-0000000005a1' and starts_on = date '2026-01-01' $$, 'an occupancy can be ended (history preserved)');
select lives_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on, ends_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a2', 'exclusive', date '2026-12-01', null) $$, 'a new exclusive tenant can follow the ended occupancy');
select throws_ok($$ update public.occupancies set ends_on = null where space_id = 'aa000000-0000-4000-8000-0000000005a1' and starts_on = date '2026-01-01' $$, '23P01', null, 're-opening an ended occupancy cannot create an overlap');
select throws_ok($$ update public.occupancies set starts_on = date '2020-01-01' where space_id = 'aa000000-0000-4000-8000-0000000005a1' $$, '42501', null, 'occupancy start date is not updatable by users');
select throws_ok($$ update public.occupancies set tenant_company_id = 'aa000000-0000-4000-8000-0000000007a2' where space_id = 'aa000000-0000-4000-8000-0000000005a1' $$, '42501', null, 'occupancy tenant is not updatable by users');

-- >>> acting as a_bm
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ delete from public.occupancies where space_id = 'aa000000-0000-4000-8000-0000000005a1' $$, 'building manager delete of occupancy history is filtered');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select count(*)::int from public.occupancies where space_id = 'aa000000-0000-4000-8000-0000000005a1'), 3, 'occupancy history intact after building manager delete attempt');
select throws_ok($$ update public.occupancies set starts_on = date '2020-01-01' where space_id = 'aa000000-0000-4000-8000-0000000005a1' $$, '23514', null, 'occupancy start date is immutable even for privileged sessions');

select * from finish();
rollback;
