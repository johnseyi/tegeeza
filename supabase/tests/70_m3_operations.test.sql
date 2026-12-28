-- M3 maintenance operations (GEN-008 §6–§15, §17): authorisation, transitions, assignment,
-- personnel eligibility, technician isolation, notes vs public updates, contact protection,
-- emergency guidance and audit integrity. Every check runs as the real `authenticated` role.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ===== Synthetic fixture (as the migration owner; rolled back at the end) =====
insert into auth.users (id, email, aud, role) values
  ('71000000-0000-4000-8000-000000000001', 'm3.admin@example.test', 'authenticated', 'authenticated'),
  ('71000000-0000-4000-8000-000000000002', 'm3.bm1@example.test', 'authenticated', 'authenticated'),
  ('71000000-0000-4000-8000-000000000003', 'm3.bm2@example.test', 'authenticated', 'authenticated'),
  ('71000000-0000-4000-8000-000000000004', 'm3.tech1@example.test', 'authenticated', 'authenticated'),
  ('71000000-0000-4000-8000-000000000005', 'm3.tech2@example.test', 'authenticated', 'authenticated'),
  ('71000000-0000-4000-8000-000000000006', 'm3.techx@example.test', 'authenticated', 'authenticated'),
  ('71000000-0000-4000-8000-000000000007', 'm3.rep@example.test', 'authenticated', 'authenticated'),
  ('72000000-0000-4000-8000-000000000001', 'm3.badmin@example.test', 'authenticated', 'authenticated'),
  ('72000000-0000-4000-8000-000000000002', 'm3.btech@example.test', 'authenticated', 'authenticated');

insert into public.organizations (id, slug, name) values
  ('7a000000-0000-4000-8000-000000000000', 'm3-org-a', 'M3 Org A (synthetic)'),
  ('7b000000-0000-4000-8000-000000000000', 'm3-org-b', 'M3 Org B (synthetic)');

insert into public.tenant_companies (id, organization_id, name) values
  ('7a000000-0000-4000-8000-0000000007a1', '7a000000-0000-4000-8000-000000000000', 'M3 Tenant (synthetic)');

insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('7a000000-0000-4000-8000-00000000e001', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000001', 'org_admin', null),
  ('7a000000-0000-4000-8000-00000000e002', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000002', 'building_manager', null),
  ('7a000000-0000-4000-8000-00000000e003', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000003', 'building_manager', null),
  ('7a000000-0000-4000-8000-00000000e004', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000004', 'technician', null),
  ('7a000000-0000-4000-8000-00000000e005', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000005', 'technician', null),
  ('7a000000-0000-4000-8000-00000000e006', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000006', 'technician', null),
  ('7a000000-0000-4000-8000-00000000e007', '7a000000-0000-4000-8000-000000000000', '71000000-0000-4000-8000-000000000007', 'tenant_rep', '7a000000-0000-4000-8000-0000000007a1'),
  ('7b000000-0000-4000-8000-00000000e001', '7b000000-0000-4000-8000-000000000000', '72000000-0000-4000-8000-000000000001', 'org_admin', null),
  ('7b000000-0000-4000-8000-00000000e002', '7b000000-0000-4000-8000-000000000000', '72000000-0000-4000-8000-000000000002', 'technician', null);

insert into public.buildings (id, organization_id, name) values
  ('7a000000-0000-4000-8000-0000000000b1', '7a000000-0000-4000-8000-000000000000', 'M3 A1'),
  ('7a000000-0000-4000-8000-0000000000b2', '7a000000-0000-4000-8000-000000000000', 'M3 A2'),
  ('7b000000-0000-4000-8000-0000000000b1', '7b000000-0000-4000-8000-000000000000', 'M3 B1');

insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-00000000e002', '7a000000-0000-4000-8000-0000000000b1'),
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-00000000e003', '7a000000-0000-4000-8000-0000000000b2');

insert into public.floors (id, organization_id, building_id, label) values
  ('7a000000-0000-4000-8000-0000000000f1', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b1', 'M3 A1 L1'),
  ('7a000000-0000-4000-8000-0000000000f2', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b2', 'M3 A2 L1'),
  ('7b000000-0000-4000-8000-0000000000f1', '7b000000-0000-4000-8000-000000000000', '7b000000-0000-4000-8000-0000000000b1', 'M3 B1 L1');

insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('7a000000-0000-4000-8000-0000000005a1', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b1', '7a000000-0000-4000-8000-0000000000f1', 'M3 Office 1', 'office'),
  ('7a000000-0000-4000-8000-0000000005b1', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b2', '7a000000-0000-4000-8000-0000000000f2', 'M3 Office 2', 'office'),
  ('7b000000-0000-4000-8000-0000000005a1', '7b000000-0000-4000-8000-000000000000', '7b000000-0000-4000-8000-0000000000b1', '7b000000-0000-4000-8000-0000000000f1', 'M3 Office B', 'office');

insert into public.issue_categories (id, organization_id, key, label) values
  ('7a000000-0000-4000-8000-0000000000c1', '7a000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning'),
  ('7b000000-0000-4000-8000-0000000000c1', '7b000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');

insert into public.location_tokens (id, organization_id, building_id, space_id, token_hash) values
  ('7a000000-0000-4000-8000-0000000001a1', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b1',
   '7a000000-0000-4000-8000-0000000005a1', extensions.digest('m3-location-a1', 'sha256'));

insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description,
                            reporter_name, reporter_email, tenant_company_id_at_report, location_token_id) values
  ('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b1',
   '7a000000-0000-4000-8000-0000000005a1', '7a000000-0000-4000-8000-0000000000c1', 'R-M3AAA1', 'guest_qr',
   'Air conditioner blowing warm air (synthetic)', 'Synthetic Guest', 'guest@example.test',
   '7a000000-0000-4000-8000-0000000007a1', '7a000000-0000-4000-8000-0000000001a1'),
  ('7a000000-0000-4000-8000-0000000071c2', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b1',
   '7a000000-0000-4000-8000-0000000005a1', '7a000000-0000-4000-8000-0000000000c1', 'R-M3AAA2', 'staff',
   'Duplicate report (synthetic)', null, null, null, null),
  ('7a000000-0000-4000-8000-0000000071c3', '7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000b2',
   '7a000000-0000-4000-8000-0000000005b1', '7a000000-0000-4000-8000-0000000000c1', 'R-M3AAA3', 'staff',
   'Leaking tap in A2 (synthetic)', null, null, null, null),
  ('7b000000-0000-4000-8000-0000000071c1', '7b000000-0000-4000-8000-000000000000', '7b000000-0000-4000-8000-0000000000b1',
   '7b000000-0000-4000-8000-0000000005a1', '7b000000-0000-4000-8000-0000000000c1', 'R-M3BBB1', 'staff',
   'Org B ticket (synthetic)', null, null, null, null);

insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_kind, data) values
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000071c1', 'ticket.reported', 'public', 'guest', '{}');

insert into public.tracking_tokens (organization_id, ticket_id, token_hash) values
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000071c1', extensions.digest('m3-tracking-t1', 'sha256'));

insert into public.ticket_attachments (organization_id, ticket_id, storage_path, content_type, byte_size, status) values
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000071c3', 'db/m3-attachment-a2', 'image/jpeg', 100, 'validated');

-- Personnel: P1 tech1 (A1), P2 tech2 (A1), PX techx inactive (A1), PC contractor (A1),
-- PA2 contractor (A2 only), PB btech (org B, B1).
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name, company_name, phone, is_active) values
  ('7a000000-0000-4000-8000-0000000000d1', '7a000000-0000-4000-8000-000000000000', 'staff', '7a000000-0000-4000-8000-00000000e004', 'Tech One', null, null, true),
  ('7a000000-0000-4000-8000-0000000000d2', '7a000000-0000-4000-8000-000000000000', 'staff', '7a000000-0000-4000-8000-00000000e005', 'Tech Two', null, null, true),
  ('7a000000-0000-4000-8000-0000000000d3', '7a000000-0000-4000-8000-000000000000', 'staff', '7a000000-0000-4000-8000-00000000e006', 'Tech Inactive', null, null, false),
  ('7a000000-0000-4000-8000-0000000000d4', '7a000000-0000-4000-8000-000000000000', 'contractor', null, 'Cool Air Contractors', 'Cool Air Ltd (synthetic)', '+256 700 000 001', true),
  ('7a000000-0000-4000-8000-0000000000d5', '7a000000-0000-4000-8000-000000000000', 'contractor', null, 'A2 Plumbing', 'A2 Plumbing (synthetic)', null, true),
  ('7b000000-0000-4000-8000-0000000000d1', '7b000000-0000-4000-8000-000000000000', 'staff', '7b000000-0000-4000-8000-00000000e002', 'B Tech', null, null, true);
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000d1', '7a000000-0000-4000-8000-0000000000b1'), ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000d2', '7a000000-0000-4000-8000-0000000000b1'), ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000d3', '7a000000-0000-4000-8000-0000000000b1'), ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000d4', '7a000000-0000-4000-8000-0000000000b1'),
  ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000d5', '7a000000-0000-4000-8000-0000000000b2'), ('7b000000-0000-4000-8000-000000000000', '7b000000-0000-4000-8000-0000000000d1', '7b000000-0000-4000-8000-0000000000b1');

-- ===== Personnel model =====
select throws_ok($$ insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
                    values ('7a000000-0000-4000-8000-000000000000', 'staff', '7a000000-0000-4000-8000-00000000e007', 'Tenant rep as staff') $$,
  'TK003', null, 'staff personnel must be a technician or building manager account (not a tenant rep)');
-- FIELD-001 G1: relationship (internal/external) is independent of having an account, but any
-- linked account must still be an active technician or building manager account.
select throws_ok($$ insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
                    values ('7a000000-0000-4000-8000-000000000000', 'contractor', '7a000000-0000-4000-8000-00000000e007', 'External with a tenant-rep account') $$,
  'TK003', null, 'an external record can never link an unsuitable account (tenant rep)');
select lives_ok($$ insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name, phone)
                   values ('7a000000-0000-4000-8000-000000000000', 'staff', null, 'Internal technician without an account', '+256 700 000 111') $$,
  'an internal person without an account is a valid record');
delete from public.maintenance_personnel where display_name = 'Internal technician without an account'; -- keep fixture counts
select throws_ok($$ insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
                    values ('7a000000-0000-4000-8000-000000000000', 'staff', '7b000000-0000-4000-8000-00000000e002', 'Cross-org staff') $$,
  'TK003', null, 'staff personnel cannot link a membership from another organisation (validator)');
alter table public.maintenance_personnel disable trigger maintenance_personnel_validate;
select throws_ok($$ insert into public.maintenance_personnel (organization_id, kind, membership_id, display_name)
                    values ('7a000000-0000-4000-8000-000000000000', 'staff', '7b000000-0000-4000-8000-00000000e002', 'Cross-org staff') $$,
  '23503', null, 'the composite foreign key also blocks a cross-organisation link (defence in depth)');
alter table public.maintenance_personnel enable trigger maintenance_personnel_validate;
select throws_ok($$ insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
                    values ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000000d1', '7b000000-0000-4000-8000-0000000000b1') $$,
  '23503', null, 'personnel cannot be scoped to another organisation''s building');

set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.maintenance_personnel), 1, 'a technician sees only their own personnel record');
select throws_ok($$ insert into public.maintenance_personnel (organization_id, kind, display_name) values ('7a000000-0000-4000-8000-000000000000', 'contractor', 'Self-made') $$,
  '42501', null, 'technicians cannot create personnel');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.maintenance_personnel), 5, 'a building manager sees the organisation''s personnel');
select throws_ok($$ insert into public.maintenance_personnel (organization_id, kind, display_name) values ('7a000000-0000-4000-8000-000000000000', 'contractor', 'BM-made') $$,
  '42501', null, 'building managers cannot create personnel (admins only)');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.maintenance_personnel where organization_id = '7a000000-0000-4000-8000-000000000000'), 0, 'another organisation''s admin sees none of org A''s personnel');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ insert into public.maintenance_personnel (organization_id, kind, display_name, phone)
                    values ('7a000000-0000-4000-8000-000000000000', 'contractor', 'Spare Contractor', '+256 700 000 002') $$, 'an organisation admin can add a contractor contact');
reset role;
set local request.jwt.claims to '';

-- ===== Visibility before assignment =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 0, 'a technician sees no tickets before assignment');
select is((select count(*)::int from public.ticket_inbox), 0, 'a technician has no inbox rows');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 0, 'a manager of another building cannot read the ticket');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.ticket_inbox where organization_id = '7a000000-0000-4000-8000-000000000000'), 0, 'another organisation sees none of org A''s inbox');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.ticket_inbox), 2, 'a building manager''s inbox holds exactly their building''s tickets');
select is((select count(*)::int from public.ticket_inbox where search_text like '%warm air%'), 1, 'inbox search matches the description');
reset role;
set local request.jwt.claims to '';

-- ===== Forged IDs and unauthorised operations =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_acknowledge('7b000000-0000-4000-8000-0000000071c1') $$, '42501', null, 'a forged ticket id from another organisation is refused');
select throws_ok($$ select public.ticket_acknowledge('7a000000-0000-4000-8000-0000000071c3') $$, '42501', null, 'a ticket in an unassigned building is refused');
select throws_ok($$ update public.tickets set status = 'resolved' where id = '7a000000-0000-4000-8000-0000000071c1' $$, '42501', null, 'tickets cannot be updated directly (operations only)');
select throws_ok($$ insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_kind) values ('7a000000-0000-4000-8000-000000000000', '7a000000-0000-4000-8000-0000000071c1', 'ticket.forged', 'public', 'staff') $$,
  '42501', null, 'audit events cannot be inserted directly');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.ticket_acknowledge('7a000000-0000-4000-8000-0000000071c1') $$, '42501', null, 'technicians cannot acknowledge');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7b000000-0000-4000-8000-0000000000d1') $$, '42501', null, 'another organisation''s admin cannot assign');
reset role;
set local request.jwt.claims to '';
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select public.ticket_acknowledge('7a000000-0000-4000-8000-0000000071c1') $$, '42501', null, 'anon cannot call ticket operations');
reset role;
set local request.jwt.claims to '';

-- ===== T2 acknowledge =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_acknowledge('7a000000-0000-4000-8000-0000000071c1') $$, 'the building manager acknowledges');
select is((select status::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 'acknowledged', 'status is acknowledged');
select throws_ok($$ select public.ticket_acknowledge('7a000000-0000-4000-8000-0000000071c1') $$, 'TK001', null, 'acknowledging twice is an invalid transition');
select throws_ok($$ select public.ticket_start_work('7a000000-0000-4000-8000-0000000071c1') $$, 'TK001', null, 'work cannot start without an assignment');
select throws_ok($$ select public.ticket_resolve('7a000000-0000-4000-8000-0000000071c1', 'Fixed it') $$, 'TK001', null, 'an unassigned ticket cannot be resolved');
reset role;
set local request.jwt.claims to '';

-- ===== T3 assignment eligibility =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d3') $$, 'TK003', null, 'inactive personnel cannot be assigned');
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d5') $$, 'TK003', null, 'personnel not scoped to the building cannot be assigned');
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7b000000-0000-4000-8000-0000000000d1') $$, 'TK003', null, 'another organisation''s personnel cannot be assigned');
select lives_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d1', null) $$, 'an eligible technician is assigned');
select is((select status::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 'assigned', 'status is assigned');
select is((select count(*)::int from public.ticket_assignments where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and ended_at is null), 1, 'exactly one active assignment');
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d2', null) $$, 'TK004', null, 'a stale assignment view (someone assigned meanwhile) is refused');
select is((select personnel_id from public.ticket_assignments where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and ended_at is null), '7a000000-0000-4000-8000-0000000000d1'::uuid, 'the stale attempt changed nothing');
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d1', '7a000000-0000-4000-8000-0000000000d1') $$, 'TK001', null, 'reassigning to the same person is refused');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ update public.maintenance_personnel set is_active = false where id = '7a000000-0000-4000-8000-0000000000d1' $$, 'TK006', null,
  'personnel with active work cannot be deactivated until it is reassigned');
reset role;
set local request.jwt.claims to '';

-- ===== Technician isolation and contact protection =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 1, 'the assignee sees only the assigned ticket');
select throws_ok($$ select reporter_email from public.tickets $$, '42501', null, 'technicians cannot read reporter contact columns');
select is((select count(*)::int from public.ticket_reporter_contact('7a000000-0000-4000-8000-0000000071c1')), 0, 'the contact function returns nothing to a technician');
select is((select count(*)::int from public.tenant_companies), 0, 'a technician cannot resolve tenant names');
select is((select building_name from public.ticket_header('7a000000-0000-4000-8000-0000000071c1')), 'M3 A1', 'the assignee can see the job location');
select is((select count(*)::int from public.my_assignments('7a000000-0000-4000-8000-000000000000')), 1, 'the assignment appears in the technician''s list');
select is((select count(*)::int from public.ticket_attachments), 0, 'a technician cannot see photos of unrelated tickets');
select throws_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d2', '7a000000-0000-4000-8000-0000000000d1') $$, '42501', null, 'technicians cannot reassign');
select throws_ok($$ select public.ticket_set_priority('7a000000-0000-4000-8000-0000000071c1', 'urgent') $$, '42501', null, 'technicians cannot change priority');
select throws_ok($$ select public.ticket_publish_update('7a000000-0000-4000-8000-0000000071c1', 'Published by tech') $$, '42501', null, 'technicians cannot publish public updates');
select throws_ok($$ select public.ticket_cancel('7a000000-0000-4000-8000-0000000071c1', 'invalid') $$, '42501', null, 'technicians cannot cancel');
select throws_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', 'Tech message', null) $$, '42501', null, 'technicians cannot set emergency guidance');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.tickets), 0, 'another technician cannot see the ticket');
select is((select count(*)::int from public.ticket_header('7a000000-0000-4000-8000-0000000071c1')), 0, 'another technician gets no location');
select throws_ok($$ select public.ticket_start_work('7a000000-0000-4000-8000-0000000071c1') $$, '42501', null, 'another technician cannot start the work');
select throws_ok($$ select public.ticket_add_note('7a000000-0000-4000-8000-0000000071c1', 'Not mine') $$, '42501', null, 'another technician cannot add notes');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select reporter_email from public.ticket_reporter_contact('7a000000-0000-4000-8000-0000000071c1')), 'guest@example.test', 'the building manager can read reporter contact');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.ticket_reporter_contact('7a000000-0000-4000-8000-0000000071c1')), 0, 'a manager of another building cannot read contact');
reset role;
set local request.jwt.claims to '';

-- ===== T5 start, T12 notes and public updates =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$ select public.ticket_start_work('7a000000-0000-4000-8000-0000000071c1') $$, 'the assignee starts work');
select is((select status::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 'in_progress', 'status is in progress');
select lives_ok($$ select public.ticket_add_note('7a000000-0000-4000-8000-0000000071c1', 'Compressor capacitor failed; INTERNAL-ONLY detail') $$, 'the assignee adds an internal note');
select lives_ok($$ select public.ticket_propose_update('7a000000-0000-4000-8000-0000000071c1', 'Proposed: part ordered') $$, 'the assignee proposes a public update');
select throws_ok($$ select public.ticket_resolve('7a000000-0000-4000-8000-0000000071c1', '  ') $$, 'TK005', null, 'a resolution note is required');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_publish_update('7a000000-0000-4000-8000-0000000071c1', 'A replacement part has been ordered.',
                    (select id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_proposed')) $$,
  'the manager publishes the proposed update');
reset role;
set local request.jwt.claims to '';

select is((select visibility::text from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.note_added'), 'internal', 'notes are internal');
select is((select visibility::text from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_proposed'), 'internal', 'proposals are internal');
select is((select actor_user_id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_published'),
  '71000000-0000-4000-8000-000000000002'::uuid, 'publication records the publishing manager');
select ok((select events::text from intake.track(extensions.digest('m3-tracking-t1', 'sha256'))) like '%replacement part has been ordered%',
  'tracking shows the published update');
select ok((select events::text not like '%INTERNAL-ONLY%' and events::text not like '%Proposed:%' and events::text not like '%note_added%'
           and events::text not like '%assignment%' and events::text not like '%Tech One%'
           from intake.track(extensions.digest('m3-tracking-t1', 'sha256'))),
  'tracking never shows internal notes, proposals, assignment events or personnel names');
select ok((select events::text like '%in_progress%' from intake.track(extensions.digest('m3-tracking-t1', 'sha256'))), 'tracking shows public status changes');

-- ===== Correction mechanism (retraction, never editing) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.ticket_retract_event('7a000000-0000-4000-8000-0000000071c1', (select id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.note_added'), 'mistake') $$,
  '42501', null, 'technicians cannot retract events');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_retract_event('7a000000-0000-4000-8000-0000000071c1', (select id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_published'), '') $$,
  'TK005', null, 'a retraction needs a reason');
select lives_ok($$ select public.ticket_retract_event('7a000000-0000-4000-8000-0000000071c1', (select id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_published'), 'Wrong part named') $$,
  'the manager retracts the public update');
select throws_ok($$ select public.ticket_retract_event('7a000000-0000-4000-8000-0000000071c1', (select id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_published'), 'Again') $$,
  'TK001', null, 'an event cannot be retracted twice');
select throws_ok($$ select public.ticket_retract_event('7a000000-0000-4000-8000-0000000071c1', (select id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.status_changed' limit 1), 'Status') $$,
  'TK005', null, 'status changes cannot be retracted');
reset role;
set local request.jwt.claims to '';

select ok((select events::text not like '%replacement part%' from intake.track(extensions.digest('m3-tracking-t1', 'sha256'))), 'a retracted update disappears from tracking');
select is((select count(*)::int from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.public_update_published'), 1,
  'the original published event is kept in the audit trail');
select throws_ok($$ update public.ticket_events set data = '{}' where ticket_id = '7a000000-0000-4000-8000-0000000071c1' $$, null, null, 'audit events cannot be updated, even by the owner');
select throws_ok($$ delete from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' $$, null, null, 'audit events cannot be deleted, even by the owner');

-- ===== T4 reassignment during work =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c1', '7a000000-0000-4000-8000-0000000000d2', '7a000000-0000-4000-8000-0000000000d1') $$, 'the manager reassigns in-progress work');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 'in_progress', 'reassignment keeps in-progress status (DEC-047)');
select is((select end_reason from public.ticket_assignments where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and personnel_id = '7a000000-0000-4000-8000-0000000000d1'), 'reassigned', 'the previous assignment is ended, not deleted');
select is((select count(*)::int from public.ticket_assignments where ticket_id = '7a000000-0000-4000-8000-0000000071c1'), 2, 'assignment history is preserved');
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.ticket_add_note('7a000000-0000-4000-8000-0000000071c1', 'Still here') $$, 'TK001', null, 'the former assignee can no longer add notes (told the request changed)');
select throws_ok($$ select public.ticket_resolve('7a000000-0000-4000-8000-0000000071c1', 'Fixed after all') $$, 'TK001', null, 'the former assignee cannot resolve (told the request changed)');
select is((select count(*)::int from public.my_assignments('7a000000-0000-4000-8000-000000000000')), 0, 'the former assignee has no active assignments');
select is((select count(*)::int from public.my_assignments('7a000000-0000-4000-8000-000000000000', true)), 1, 'the former assignee keeps it in their history');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ update public.maintenance_personnel set is_active = false where id = '7a000000-0000-4000-8000-0000000000d1' $$, 'personnel without active work can be deactivated');
reset role;
set local request.jwt.claims to '';

-- ===== T6 resolve (resolution is not closure) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000005","role":"authenticated"}';
select lives_ok($$ select public.ticket_resolve('7a000000-0000-4000-8000-0000000071c1', 'Replaced the capacitor; cooling restored.') $$, 'the new assignee records a resolution');
select throws_ok($$ select public.ticket_resolve('7a000000-0000-4000-8000-0000000071c1', 'Again') $$, 'TK001', null, 'resolving twice is invalid');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 'resolved', 'status is resolved (not closed)');
select ok((select resolved_at is not null from public.tickets where id = '7a000000-0000-4000-8000-0000000071c1'), 'resolved_at is recorded');
select is((select data ->> 'note' from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.resolved'),
  'Replaced the capacitor; cooling restored.', 'the resolution note is recorded');
select is((select count(*)::int from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c1' and event_type = 'ticket.closed'), 0, 'nothing closes the ticket automatically');
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_cancel('7a000000-0000-4000-8000-0000000071c1', 'invalid') $$, 'TK001', null, 'a resolved ticket cannot be cancelled');
select throws_ok($$ select public.ticket_set_priority('7a000000-0000-4000-8000-0000000071c1', 'low') $$, 'TK001', null, 'priority cannot change once the ticket is resolved');
reset role;
set local request.jwt.claims to '';

-- ===== Priority (management only, attributed) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_set_priority('7a000000-0000-4000-8000-0000000071c2', 'urgent') $$, 'the manager sets priority');
reset role;
set local request.jwt.claims to '';

select is((select priority::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c2'), 'urgent', 'priority is stored');
select is((select data ->> 'from' || '>' || (data ->> 'to') from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c2' and event_type = 'ticket.priority_changed'),
  'normal>urgent', 'the change records from and to');
select is((select actor_user_id from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c2' and event_type = 'ticket.priority_changed'), '71000000-0000-4000-8000-000000000002'::uuid,
  'the change records the responsible manager');
select is((select visibility::text from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c2' and event_type = 'ticket.priority_changed'), 'internal',
  'priority changes are internal');

-- ===== T11 cancellation =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c2', '7a000000-0000-4000-8000-0000000000d4', null) $$, 'a contractor contact can be assigned');
select throws_ok($$ select public.ticket_cancel('7a000000-0000-4000-8000-0000000071c2', null) $$, 'TK005', null, 'cancellation needs a reason');
select throws_ok($$ select public.ticket_cancel('7a000000-0000-4000-8000-0000000071c2', 'other', '') $$, 'TK005', null, '"other" needs a note');
select lives_ok($$ select public.ticket_cancel('7a000000-0000-4000-8000-0000000071c2', 'duplicate') $$, 'the manager cancels with a reason');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.tickets where id = '7a000000-0000-4000-8000-0000000071c2'), 'cancelled', 'status is cancelled');
select is((select end_reason from public.ticket_assignments where ticket_id = '7a000000-0000-4000-8000-0000000071c2'), 'cancelled', 'the active assignment is explicitly ended');
select is((select count(*)::int from public.ticket_events where ticket_id = '7a000000-0000-4000-8000-0000000071c2' and event_type = 'ticket.assignment_ended'), 1, 'ending the assignment is audited');

-- ===== Contractor work started by a manager (T5 for contractors without accounts) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000003","role":"authenticated"}';
select lives_ok($$ select public.ticket_assign('7a000000-0000-4000-8000-0000000071c3', '7a000000-0000-4000-8000-0000000000d5', null) $$, 'the A2 manager assigns the A2 contractor');
select lives_ok($$ select public.ticket_start_work('7a000000-0000-4000-8000-0000000071c3') $$, 'a manager starts work for a contractor without an account');
reset role;
set local request.jwt.claims to '';

select ok((select acknowledged_at is not null from public.tickets where id = '7a000000-0000-4000-8000-0000000071c3'), 'assigning from reported also records acknowledgement');

-- ===== Building emergency guidance =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', 'Wrong building', null) $$, '42501', null, 'a manager of another building cannot set guidance');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"72000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', 'Other org', null) $$, '42501', null, 'another organisation cannot set guidance');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000007","role":"authenticated"}';
select throws_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', 'Tenant', null) $$, '42501', null, 'tenant representatives cannot set guidance');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', 'Call us', 'call-me-maybe') $$, '23514', null, 'an invalid phone number is rejected');
select lives_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', 'Fire or injury: call reception first.', '+256 700 000 100') $$, 'the manager sets guidance');
reset role;
set local request.jwt.claims to '';

select is((select emergency_updated_by from public.buildings where id = '7a000000-0000-4000-8000-0000000000b1'), '71000000-0000-4000-8000-000000000002'::uuid, 'the change is attributed');
select is((select emergency_message || ' | ' || emergency_phone from intake.resolve_location(extensions.digest('m3-location-a1', 'sha256'))),
  'Fire or injury: call reception first. | +256 700 000 100', 'guests see the configured guidance');
set local role authenticated;
set local request.jwt.claims to '{"sub":"71000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.building_set_emergency('7a000000-0000-4000-8000-0000000000b1', '  ', '') $$, 'guidance can be cleared');
reset role;
set local request.jwt.claims to '';

select ok((select emergency_message is null and emergency_phone is null from intake.resolve_location(extensions.digest('m3-location-a1', 'sha256'))),
  'unconfigured buildings return no guidance (the page shows the neutral notice)');

-- ===== Audit integrity across the run =====
select is((select count(*)::int from public.ticket_events where actor_kind = 'staff' and actor_user_id is null), 0, 'every staff event names its actor');
select ok((select bool_and(e.organization_id = t.organization_id) from public.ticket_events e join public.tickets t on t.id = e.ticket_id), 'every event belongs to its ticket''s organisation');

select * from finish();
rollback;
