-- Organisation profile editing (audit, tz, locale) and former-tenant occupancy rules (GEN-006).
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

-- ===================== Organisation profile =====================

-- >>> acting as a1000000-0000-4000-8000-000000000001
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ update public.organizations set name = 'Org A Renamed', timezone = 'Africa/Nairobi', locale = 'en' where id = 'aa000000-0000-4000-8000-000000000000' $$, 'org admin can edit name, time zone and locale');
select is((select updated_by from public.organizations where id = 'aa000000-0000-4000-8000-000000000000'), 'a1000000-0000-4000-8000-000000000001'::uuid, 'profile change is attributed to the acting administrator');
select throws_ok($$ update public.organizations set timezone = 'Mars/Olympus' where id = 'aa000000-0000-4000-8000-000000000000' $$, '23514', 'unknown time zone', 'unknown IANA time zone is rejected by the database');
select throws_ok($$ update public.organizations set locale = 'fr' where id = 'aa000000-0000-4000-8000-000000000000' $$, '23514', null, 'unsupported locale is rejected by the database');
select throws_ok($$ update public.organizations set name = '' where id = 'aa000000-0000-4000-8000-000000000000' $$, '23514', null, 'empty organisation name is rejected');
select throws_ok($$ update public.organizations set slug = 'hijacked' where id = 'aa000000-0000-4000-8000-000000000000' $$, '42501', null, 'slug is not updatable by users');
select throws_ok($$ update public.organizations set id = gen_random_uuid() where id = 'aa000000-0000-4000-8000-000000000000' $$, '42501', null, 'organisation id is not updatable by users');
select throws_ok($$ update public.organizations set updated_by = 'b1000000-0000-4000-8000-000000000001' where id = 'aa000000-0000-4000-8000-000000000000' $$, '42501', null, 'updated_by cannot be written directly');
select lives_ok($$ update public.organizations set name = 'Hijacked' where id = 'bb000000-0000-4000-8000-000000000000' $$, 'org A admin update of org B is filtered');
select throws_ok($$ update public.buildings set timezone = 'Not/AZone' where id = 'aa000000-0000-4000-8000-0000000000b1' $$, '23514', 'unknown time zone', 'building time zones are validated too');

-- >>> acting as a1000000-0000-4000-8000-000000000002
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ update public.organizations set name = 'BM edit' where id = 'aa000000-0000-4000-8000-000000000000' $$, 'building manager org update is filtered');

-- >>> acting as a1000000-0000-4000-8000-000000000003
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$ update public.organizations set name = 'Tech edit' where id = 'aa000000-0000-4000-8000-000000000000' $$, 'technician org update is filtered');

-- >>> acting as a1000000-0000-4000-8000-000000000004
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$ update public.organizations set name = 'Rep edit' where id = 'aa000000-0000-4000-8000-000000000000' $$, 'tenant rep org update is filtered');

-- >>> acting as anon
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ update public.organizations set name = 'Anon edit' where id = 'aa000000-0000-4000-8000-000000000000' $$, '42501', null, 'anon cannot update organisations');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select name from public.organizations where id = 'aa000000-0000-4000-8000-000000000000'), 'Org A Renamed', 'only the administrator change took effect');
select is((select name from public.organizations where id = 'bb000000-0000-4000-8000-000000000000'), 'Org B (synthetic)', 'org B unchanged');
select is((select updated_by from public.organizations where id = 'aa000000-0000-4000-8000-000000000000'), 'a1000000-0000-4000-8000-000000000001'::uuid, 'attribution unchanged by filtered attempts');

-- ===================== Former-tenant occupancy rules =====================

-- >>> acting as a1000000-0000-4000-8000-000000000001
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
-- TA2 holds a current exclusive occupancy of the A2 office (fixture, open-ended).
select throws_ok($$ update public.tenant_companies set status = 'former' where id = 'aa000000-0000-4000-8000-0000000007a2' $$, '23514', 'tenant company has current or future occupancies', 'a tenant with a current occupancy cannot be marked former');
select lives_ok($$ update public.occupancies set ends_on = current_date where tenant_company_id = 'aa000000-0000-4000-8000-0000000007a2' and space_id = 'aa000000-0000-4000-8000-0000000005b1' $$, 'the current occupancy is ended explicitly');
select lives_ok($$ update public.tenant_companies set status = 'former' where id = 'aa000000-0000-4000-8000-0000000007a2' $$, 'after ending it, the tenant can be marked former');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000005b1', 'aa000000-0000-4000-8000-0000000007a2', 'exclusive', current_date + 30) $$, '23514', 'tenant company is not active', 'a former tenant cannot receive a new occupancy');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a2', 'shared', current_date) $$, '23514', 'tenant company is not active', 'a former tenant cannot receive a shared occupancy either');
select throws_ok($$ update public.occupancies set ends_on = null where tenant_company_id = 'aa000000-0000-4000-8000-0000000007a2' $$, '23514', 'tenant company is not active', 'a former tenant''s occupancy cannot be re-opened');
select throws_ok($$ update public.occupancies set ends_on = current_date + 365 where tenant_company_id = 'aa000000-0000-4000-8000-0000000007a2' $$, '23514', 'tenant company is not active', 'a former tenant''s occupancy cannot be extended');
select lives_ok($$ update public.occupancies set ends_on = current_date - 1 where tenant_company_id = 'aa000000-0000-4000-8000-0000000007a2' and ends_on is not null $$, 'a former tenant''s occupancy may still be shortened (correction)');
select is((select count(*)::int from public.occupancies where tenant_company_id = 'aa000000-0000-4000-8000-0000000007a2'), 1, 'historical occupancy is preserved');
select lives_ok($$ update public.tenant_companies set status = 'active' where id = 'aa000000-0000-4000-8000-0000000007a2' $$, 'a former tenant can be reactivated');
select lives_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b2', 'aa000000-0000-4000-8000-0000000005b1', 'aa000000-0000-4000-8000-0000000007a2', 'exclusive', current_date + 30) $$, 'after reactivation the tenant can receive occupancy again');
select throws_ok($$ update public.tenant_companies set status = 'former' where id = 'aa000000-0000-4000-8000-0000000007a2' $$, '23514', 'tenant company has current or future occupancies', 'a FUTURE occupancy also blocks marking former');

-- >>> acting as a1000000-0000-4000-8000-000000000002
set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ update public.tenant_companies set status = 'former' where id = 'aa000000-0000-4000-8000-0000000007a1' $$, 'building manager attempt to mark a tenant former is filtered (admins only)');

-- >>> back to migration owner
reset role;
set local request.jwt.claims to '';
select is((select status::text from public.tenant_companies where id = 'aa000000-0000-4000-8000-0000000007a1'), 'active', 'tenant status unchanged by building manager');
-- Operator sessions are bound by the same rules.
update public.occupancies set ends_on = current_date where tenant_company_id = 'aa000000-0000-4000-8000-0000000007a1' and ends_on is null;
select lives_ok($$ update public.tenant_companies set status = 'former' where id = 'aa000000-0000-4000-8000-0000000007a1' $$, 'operator can mark a tenant former once its occupancies are ended');
select throws_ok($$ insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', 'aa000000-0000-4000-8000-0000000007a1', 'exclusive', current_date + 400) $$, '23514', 'tenant company is not active', 'even privileged operator sessions cannot occupy with a former tenant');

select * from finish();
rollback;
