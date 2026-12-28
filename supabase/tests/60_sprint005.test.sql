-- Sprint 005: building-local dates, attribution, tracking projection, photos, session guard.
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

-- ===== Sprint 005 fixture (operator) =====
select private.install_default_categories('aa000000-0000-4000-8000-000000000000');
select private.install_default_categories('bb000000-0000-4000-8000-000000000000');
insert into public.location_tokens (organization_id, building_id, space_id, token_hash) values
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a1', extensions.digest('loc_s5_office', 'sha256')),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', extensions.digest('loc_s5_shared', 'sha256'));
-- A2 office: TA2's exclusive occupancy ends on 2026-12-11 (first unoccupied local day).
update public.occupancies set ends_on = date '2026-12-11' where space_id = 'aa000000-0000-4000-8000-0000000005b1';
-- Shared office: two companies share it.
insert into public.occupancies (organization_id, building_id, space_id, tenant_company_id, occupancy_type, starts_on) values
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a1', 'shared', date '2026-01-01'),
  ('aa000000-0000-4000-8000-000000000000', 'aa000000-0000-4000-8000-0000000000b1', 'aa000000-0000-4000-8000-0000000005a3', 'aa000000-0000-4000-8000-0000000007a2', 'shared', date '2026-01-01');
grant usage on schema extensions to intake_gateway; -- pgTAP access only; rolled back

-- ===================== Local calendar dates =====================
select is(private.local_date('UTC', '2026-12-10 23:59:59+00'), date '2026-12-10', 'UTC: one second before midnight is still the 10th');
select is(private.local_date('UTC', '2026-12-11 00:00:00+00'), date '2026-12-11', 'UTC: midnight starts the 11th');
select is(private.local_date('Africa/Kampala', '2026-12-10 20:59:59+00'), date '2026-12-10', 'Kampala (UTC+3): 23:59:59 local is still the 10th');
select is(private.local_date('Africa/Kampala', '2026-12-10 21:00:00+00'), date '2026-12-11', 'Kampala: local midnight (21:00 UTC) starts the 11th');
select is(private.local_date('America/New_York', '2026-03-08 04:59:59+00'), date '2026-03-07', 'New York, spring-forward day: 23:59:59 EST is still the 7th');
select is(private.local_date('America/New_York', '2026-03-08 05:00:00+00'), date '2026-03-08', 'New York: midnight EST starts the 8th');
select is(private.local_date('America/New_York', '2026-11-01 03:59:59+00'), date '2026-10-31', 'New York, fall-back day: 23:59:59 EDT is still the 31st');
select is(private.local_date('America/New_York', '2026-11-01 04:00:00+00'), date '2026-11-01', 'New York: midnight EDT starts 1 November');

-- ===================== Tenant attribution (building-local, exclusive only) =====================
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005b1', '2026-12-10 20:59:59+00'), 'aa000000-0000-4000-8000-0000000007a2'::uuid, 'Kampala building: last local second before ends_on → tenant still attributed');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005b1', '2026-12-10 21:00:00+00'), null, 'Kampala building: at local midnight of ends_on → no tenant (a UTC rule would still attribute)');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005a1', '2026-12-10 12:00:00+00'), 'aa000000-0000-4000-8000-0000000007a1'::uuid, 'single current exclusive occupant is attributed');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005a3', '2026-12-10 12:00:00+00'), null, 'shared space with two companies → no arbitrary attribution');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005a2', '2026-12-10 12:00:00+00'), null, 'common area → no tenant');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005a1', '2025-12-31 20:59:59+00'), null, 'before starts_on (Kampala local 2025-12-31) → vacant');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005a1', '2025-12-31 21:00:00+00'), 'aa000000-0000-4000-8000-0000000007a1'::uuid, 'starts_on is inclusive at Kampala local midnight');
-- Time zone change: stored dates are not rewritten; they are read in the new zone.
update public.buildings set timezone = 'America/New_York' where id = 'aa000000-0000-4000-8000-0000000000b2';
select is((select ends_on from public.occupancies where space_id = 'aa000000-0000-4000-8000-0000000005b1'), date '2026-12-11', 'changing the building time zone leaves stored dates untouched');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005b1', '2026-12-11 04:59:59+00'), 'aa000000-0000-4000-8000-0000000007a2'::uuid, 'after the change: New York 23:59:59 on the 10th → still attributed');
select is(private.attributed_tenant('aa000000-0000-4000-8000-0000000005b1', '2026-12-11 05:00:00+00'), null, 'after the change: New York midnight on the 11th → ended');
update public.buildings set timezone = 'Africa/Kampala' where id = 'aa000000-0000-4000-8000-0000000000b2';

-- ===================== Guest submission v2: photos, attribution, tracking =====================

set local role intake_gateway;
set local request.jwt.claims to '';
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_1', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000001', extensions.digest('src_s5', 'sha256'), 'air_conditioning', 'AC blowing warm air',
    p_photo_data => array[decode('ffd8ffe0aa','hex'), decode('89504e47bb','hex')], p_photo_types => array['image/jpeg','image/png'], p_photo_widths => array[640, 800], p_photo_heights => array[480, 600]) $$,
  array[false], 'report with two photos is accepted atomically');
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_1b', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000001', extensions.digest('src_s5', 'sha256'), 'air_conditioning', 'AC blowing warm air',
    p_photo_data => array[decode('ffd8ffe0aa','hex'), decode('89504e47bb','hex')], p_photo_types => array['image/jpeg','image/png'], p_photo_widths => array[640, 800], p_photo_heights => array[480, 600]) $$,
  array[true], 'identical retry (lost response) replays without a duplicate');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_1c', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000001', extensions.digest('src_s5', 'sha256'), 'air_conditioning', 'AC blowing warm air',
    p_photo_data => array[decode('ffd8ffe0cc','hex')], p_photo_types => array['image/jpeg'], p_photo_widths => array[640], p_photo_heights => array[480]) $$,
  'IN005', null, 'same key with different photos is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_2', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000002', extensions.digest('src_s5b', 'sha256'), 'plumbing', 'Four photos',
    p_photo_data => array[decode('aa','hex'), decode('bb','hex'), decode('cc','hex'), decode('dd','hex')], p_photo_types => array['image/jpeg','image/jpeg','image/jpeg','image/jpeg'], p_photo_widths => array[1,1,1,1], p_photo_heights => array[1,1,1,1]) $$,
  'IN006', null, 'more than three photos is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_2', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000002', extensions.digest('src_s5b', 'sha256'), 'plumbing', 'Bad type',
    p_photo_data => array[decode('25504446','hex')], p_photo_types => array['application/pdf'], p_photo_widths => array[1], p_photo_heights => array[1]) $$,
  'IN006', null, 'non-image type is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_2', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000002', extensions.digest('src_s5b', 'sha256'), 'plumbing', 'Misaligned arrays',
    p_photo_data => array[decode('aa','hex')], p_photo_types => array['image/jpeg','image/png'], p_photo_widths => array[1], p_photo_heights => array[1]) $$,
  'IN006', null, 'misaligned photo arrays are rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_2', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000002', extensions.digest('src_s5b', 'sha256'), 'plumbing', 'Oversized photo',
    p_photo_data => array[decode(repeat('00', 5242881), 'hex')], p_photo_types => array['image/jpeg'], p_photo_widths => array[1], p_photo_heights => array[1]) $$,
  'IN006', null, 'a photo over 5 MB is rejected');
select throws_ok($$ select * from intake.submit_report(extensions.digest('loc_s5_office', 'sha256'), extensions.digest('trk_s5_2', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000002', extensions.digest('src_s5b', 'sha256'), 'plumbing', 'Huge dimensions',
    p_photo_data => array[decode('aa','hex')], p_photo_types => array['image/jpeg'], p_photo_widths => array[9000], p_photo_heights => array[1]) $$,
  'IN006', null, 'implausible dimensions are rejected');
select results_eq($$ select replayed from intake.submit_report(extensions.digest('loc_s5_shared', 'sha256'), extensions.digest('trk_s5_3', 'sha256'), 'a5a5a5a5-0000-4000-8000-000000000003', extensions.digest('src_s5c', 'sha256'), 'cleaning', 'Shared office bin overflowing') $$,
  array[false], 'report from a shared space is accepted');

reset role;
set local request.jwt.claims to '';
select is((select count(*)::int from public.tickets where description = 'AC blowing warm air'), 1, 'exactly one ticket despite the retry');
select is((select count(*)::int from public.ticket_attachments a join public.tickets t on t.id = a.ticket_id where t.description = 'AC blowing warm air'), 2, 'both photos stored with the ticket');
select is((select count(*)::int from public.tickets where description in ('Four photos', 'Bad type', 'Misaligned arrays', 'Oversized photo', 'Huge dimensions')), 0, 'rejected submissions created nothing (atomic)');
select is((select tenant_company_id_at_report from public.tickets where description = 'Shared office bin overflowing'), null, 'shared-space report has no tenant attribution');
select is((select tenant_company_id_at_report from public.tickets where description = 'AC blowing warm air'), 'aa000000-0000-4000-8000-0000000007a1'::uuid, 'exclusive-space report attributes the occupant');

set local role intake_gateway;
set local request.jwt.claims to '';
select results_eq($$ select reference ~ '^R-', location_label, category_label, status, jsonb_array_length(events) from intake.track(extensions.digest('trk_s5_1', 'sha256')) $$,
  $$ values (true, 'A1-G · A1 Office'::text, 'Air conditioning and ventilation'::text, 'reported'::text, 1) $$, 'tracking shows reference, location, category, status and public events');
select results_eq($$ select reference from intake.track(extensions.digest('trk_s5_1b', 'sha256')) $$, $$ select reference from intake.track(extensions.digest('trk_s5_1', 'sha256')) $$, 'the replay''s tracking capability opens the same ticket');
select ok((select (events -> 0) ?& array['type','at'] and not (events -> 0) ? 'data' from intake.track(extensions.digest('trk_s5_1', 'sha256'))), 'tracking events expose only type and time');
select is((select count(*)::int from intake.track(extensions.digest('trk_unknown', 'sha256'))), 0, 'unknown tracking token returns nothing');
select is((select count(*)::int from intake.track('\x00'::bytea)), 0, 'malformed tracking hash returns nothing');
select throws_ok($$ select 1 from public.ticket_attachment_content $$, '42501', null, 'gateway cannot read photo contents');

reset role;
set local request.jwt.claims to '';
update public.tracking_tokens set revoked_at = now() where token_hash = extensions.digest('trk_s5_1b', 'sha256');

set local role intake_gateway;
set local request.jwt.claims to '';
select is((select count(*)::int from intake.track(extensions.digest('trk_s5_1b', 'sha256'))), 0, 'a revoked tracking token returns nothing');

reset role;
set local request.jwt.claims to '';

-- ===================== Photo visibility =====================

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.ticket_attachment_content), 2, 'org admin can read photo contents of the organisation''s tickets');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.ticket_attachment_content), 2, 'building manager of A1 can read A1 photo contents');

set local role authenticated;
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.ticket_attachment_content), 0, 'another organisation cannot read the photos');
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select 1 from public.ticket_attachment_content $$, '42501', null, 'anon cannot read photos');

reset role;
set local request.jwt.claims to '';

-- ===================== Session guard (DEC-038) =====================
insert into auth.sessions (id, user_id, created_at, updated_at, refreshed_at, aal) values
  ('5e550000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000001', now() - interval '1 hour', now(), (now() - interval '5 minutes') at time zone 'UTC', 'aal1'),
  ('5e550000-0000-4000-8000-000000000002', 'a1000000-0000-4000-8000-000000000001', now() - interval '13 hours', now(), (now() - interval '5 minutes') at time zone 'UTC', 'aal1'),
  ('5e550000-0000-4000-8000-000000000003', 'a1000000-0000-4000-8000-000000000001', now() - interval '3 hours', now(), (now() - interval '2 hours') at time zone 'UTC', 'aal1');
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"5e550000-0000-4000-8000-000000000001"}';
select lives_ok($$ select guard.check_request() $$, 'active, recent session passes');
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"5e550000-0000-4000-8000-0000000000ff"}';
select throws_ok($$ select guard.check_request() $$, 'PT401', null, 'unknown/deleted session (signed out) is rejected');
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"5e550000-0000-4000-8000-000000000002"}';
select throws_ok($$ select guard.check_request() $$, 'PT401', null, 'session older than 12 hours is rejected');
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"5e550000-0000-4000-8000-000000000003"}';
select throws_ok($$ select guard.check_request() $$, 'PT401', null, 'session idle beyond 60 min (+ token lifetime) is rejected');
set local request.jwt.claims to '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"5e550000-0000-4000-8000-000000000001"}';
select throws_ok($$ select guard.check_request() $$, 'PT401', null, 'another user''s session id is rejected');
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select guard.check_request() $$, 'PT401', null, 'token without session_id is rejected');
set local request.jwt.claims to '{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated","session_id":"not-a-uuid"}';
select throws_ok($$ select guard.check_request() $$, 'PT401', null, 'malformed session_id is rejected');
set local request.jwt.claims to '{"role":"anon"}';
select lives_ok($$ select guard.check_request() $$, 'anonymous requests are not affected');
set local request.jwt.claims to '';
select ok(has_function_privilege('anon', 'guard.check_request()', 'EXECUTE') and has_function_privilege('authenticated', 'guard.check_request()', 'EXECUTE'), 'PostgREST roles can run the pre-request check');
select ok(not has_table_privilege('authenticated', 'guard.session_policy', 'SELECT') and not has_table_privilege('anon', 'guard.session_policy', 'SELECT'), 'session policy is not readable by API roles');
select ok((select rolconfig::text like '%pgrst.db_pre_request=guard.check_request%' from pg_roles where rolname = 'authenticator'), 'PostgREST is configured to run the check before every request');

select * from finish();
rollback;
