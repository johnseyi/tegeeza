-- M5 shared incidents (GEN-010 §9–§13): isolation, eligibility, ownership, linking history,
-- idempotent per-ticket propagation, tracking privacy, explicit resolution with skips,
-- independent occupant outcomes, reassessment and closure rules. Real restricted roles.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
grant usage on schema extensions to intake_gateway; -- test-only (rolled back): pgTAP assertions

insert into auth.users (id, email, aud, role) values
  ('a5100000-0000-4000-8000-000000000001', 'm5.admin@example.test', 'authenticated', 'authenticated'),
  ('a5100000-0000-4000-8000-000000000002', 'm5.bm1@example.test', 'authenticated', 'authenticated'),
  ('a5100000-0000-4000-8000-000000000003', 'm5.bm2@example.test', 'authenticated', 'authenticated'),
  ('a5100000-0000-4000-8000-000000000004', 'm5.tech@example.test', 'authenticated', 'authenticated'),
  ('a5100000-0000-4000-8000-000000000005', 'm5.rep@example.test', 'authenticated', 'authenticated'),
  ('b5100000-0000-4000-8000-000000000001', 'm5.badmin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values ('a5000000-0000-4000-8000-000000000000', 'm5-org-a', 'M5 A (synthetic)'), ('b5000000-0000-4000-8000-000000000000', 'm5-org-b', 'M5 B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('a5000000-0000-4000-8000-0000000007a1', 'a5000000-0000-4000-8000-000000000000', 'M5 Tenant SECRET-TENANT (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('a5000000-0000-4000-8000-00000000e001', 'a5000000-0000-4000-8000-000000000000', 'a5100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('a5000000-0000-4000-8000-00000000e002', 'a5000000-0000-4000-8000-000000000000', 'a5100000-0000-4000-8000-000000000002', 'building_manager', null),
  ('a5000000-0000-4000-8000-00000000e003', 'a5000000-0000-4000-8000-000000000000', 'a5100000-0000-4000-8000-000000000003', 'building_manager', null),
  ('a5000000-0000-4000-8000-00000000e004', 'a5000000-0000-4000-8000-000000000000', 'a5100000-0000-4000-8000-000000000004', 'technician', null),
  ('a5000000-0000-4000-8000-00000000e005', 'a5000000-0000-4000-8000-000000000000', 'a5100000-0000-4000-8000-000000000005', 'tenant_rep', 'a5000000-0000-4000-8000-0000000007a1'),
  ('b5000000-0000-4000-8000-00000000e001', 'b5000000-0000-4000-8000-000000000000', 'b5100000-0000-4000-8000-000000000001', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values ('a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-000000000000', 'M5 A1'), ('a5000000-0000-4000-8000-0000000000b2', 'a5000000-0000-4000-8000-000000000000', 'M5 A2'), ('b5000000-0000-4000-8000-0000000000b1', 'b5000000-0000-4000-8000-000000000000', 'M5 B1');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-00000000e002', 'a5000000-0000-4000-8000-0000000000b1'), ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-00000000e003', 'a5000000-0000-4000-8000-0000000000b2');
insert into public.floors (id, organization_id, building_id, label) values
  ('a5000000-0000-4000-8000-0000000000f1', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'M5 L2'), ('a5000000-0000-4000-8000-0000000000f2', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b2', 'M5 A2 L1'),
  ('b5000000-0000-4000-8000-0000000000f1', 'b5000000-0000-4000-8000-000000000000', 'b5000000-0000-4000-8000-0000000000b1', 'M5 B L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('a5000000-0000-4000-8000-0000000005a1', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000000f1', 'Office 201', 'office'),
  ('a5000000-0000-4000-8000-0000000005a2', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000000f1', 'Office 202', 'office'),
  ('a5000000-0000-4000-8000-0000000005b1', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b2', 'a5000000-0000-4000-8000-0000000000f2', 'A2 Office', 'office'),
  ('b5000000-0000-4000-8000-0000000005a1', 'b5000000-0000-4000-8000-000000000000', 'b5000000-0000-4000-8000-0000000000b1', 'b5000000-0000-4000-8000-0000000000f1', 'B Office', 'office');
insert into public.issue_categories (id, organization_id, key, label) values
  ('a5000000-0000-4000-8000-0000000000c1', 'a5000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning'), ('b5000000-0000-4000-8000-0000000000c1', 'b5000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name, is_active) values
  ('a5000000-0000-4000-8000-0000000000d1', 'a5000000-0000-4000-8000-000000000000', 'staff', 'a5000000-0000-4000-8000-00000000e004', 'M5 Tech', true),
  ('a5000000-0000-4000-8000-0000000000d2', 'a5000000-0000-4000-8000-000000000000', 'contractor', null, 'M5 Inactive', false);
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000d1', 'a5000000-0000-4000-8000-0000000000b1'), ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000d2', 'a5000000-0000-4000-8000-0000000000b1');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email, tenant_company_id_at_report) values
  ('a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000005a1', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA1', 'staff', 'PRIVATE-ONE warm air (synthetic)', 'assigned', 'one@example.test', 'a5000000-0000-4000-8000-0000000007a1'),
  ('a5000000-0000-4000-8000-000000009102', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000005a2', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA2', 'staff', 'PRIVATE-TWO no cooling (synthetic)', 'in_progress', 'two@example.test', null),
  ('a5000000-0000-4000-8000-000000009103', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000005a1', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA3', 'staff', 'PRIVATE-THREE grouped by mistake (synthetic)', 'reported', null, null),
  ('a5000000-0000-4000-8000-000000009104', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b2', 'a5000000-0000-4000-8000-0000000005b1', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA4', 'staff', 'Other building (synthetic)', 'reported', null, null),
  ('a5000000-0000-4000-8000-000000009105', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000005a1', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA5', 'staff', 'Closed one (synthetic)', 'cancelled', null, null),
  ('a5000000-0000-4000-8000-000000009106', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000005a2', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA6', 'staff', 'Linked later (synthetic)', 'acknowledged', 'six@example.test', null),
  ('a5000000-0000-4000-8000-000000009107', 'a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-0000000000b1', 'a5000000-0000-4000-8000-0000000005a2', 'a5000000-0000-4000-8000-0000000000c1', 'R-M5AAA7', 'staff', 'Still reported (synthetic)', 'reported', null, null),
  ('b5000000-0000-4000-8000-000000009101', 'b5000000-0000-4000-8000-000000000000', 'b5000000-0000-4000-8000-0000000000b1', 'b5000000-0000-4000-8000-0000000005a1', 'b5000000-0000-4000-8000-0000000000c1', 'R-M5BBB1', 'staff', 'Other org (synthetic)', 'reported', null, null);
insert into public.tracking_tokens (organization_id, ticket_id, token_hash) values
  ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-000000009101', '\xd46f95dc0ee9d282e901910521bbe0fe977e255f7c833409c3e7e9d5c9748fcc'::bytea), ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-000000009102', '\xaed1df0034d3c5c39f5fe1f53af7dce0c3f38ea3445ce5d5f5df7957ec3548b7'::bytea), ('a5000000-0000-4000-8000-000000000000', 'a5000000-0000-4000-8000-000000009106', '\x18b78ad3d0604832ef9393488cde28ec17b72ff77b79832ef1f9bf393910066b'::bytea);

-- ===== Creation, isolation and eligibility =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Tech incident', null, array['a5000000-0000-4000-8000-000000009101']::uuid[]) $$, '42501', null, 'technicians cannot create incidents');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Wrong building', null, array['a5000000-0000-4000-8000-000000009101']::uuid[]) $$, '42501', null, 'a manager of another building cannot create one here');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"b5100000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Other org', null, array['a5000000-0000-4000-8000-000000009101']::uuid[]) $$, '42501', null, 'another organisation cannot create one');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Cross building', null, array['a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000009104']::uuid[]) $$, 'TK003', null, 'a ticket from another building cannot be grouped');
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Cross org', null, array['b5000000-0000-4000-8000-000000009101']::uuid[]) $$, 'TK003', null, 'a ticket from another organisation cannot be grouped');
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Cancelled', null, array['a5000000-0000-4000-8000-000000009105']::uuid[]) $$, 'TK003', null, 'closed or cancelled tickets cannot be grouped');
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'x', null, array['a5000000-0000-4000-8000-000000009101']::uuid[]) $$, 'TK005', null, 'a meaningful title is required');
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'No tickets', null, array[]::uuid[]) $$, 'TK005', null, 'at least one ticket is required');
reset role;
set local request.jwt.claims to '';
select is((select count(*)::int from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 0, 'refused creations left nothing behind (atomic)');
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Level 2 cooling failure', 'Chiller tripped (internal)', array['a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000009102', 'a5000000-0000-4000-8000-000000009103']::uuid[]) $$,
  'the building manager groups three reports into one incident');
reset role;
set local request.jwt.claims to '';

select is((select count(*)::int from public.incident_tickets where organization_id = 'a5000000-0000-4000-8000-000000000000' and unlinked_at is null), 3, 'three active links');
select is((select count(*)::int from public.ticket_events where organization_id = 'a5000000-0000-4000-8000-000000000000' and event_type = 'ticket.incident_linked' and visibility = 'internal'), 3, 'each ticket records the link internally');
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_create('a5000000-0000-4000-8000-0000000000b1', 'Second', null, array['a5000000-0000-4000-8000-000000009101']::uuid[]) $$, 'TK003', null, 'a ticket belongs to at most one active incident');
reset role;
set local request.jwt.claims to '';


-- ===== Visibility and direct writes =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 0, 'technicians cannot see incidents');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 0, 'tenant representatives cannot see incidents');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 0, 'managers of other buildings cannot see it');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"b5100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 0, 'other organisations cannot see it');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 1, 'the building manager sees it');
select throws_ok($$ update public.incidents set status = 'closed' $$, '42501', null, 'no direct status updates');
select throws_ok($$ insert into public.incident_tickets (organization_id, incident_id, ticket_id) select organization_id, id, 'a5000000-0000-4000-8000-000000009107' from public.incidents $$, '42501', null, 'no direct linking');
reset role;
set local request.jwt.claims to '';


-- ===== Ownership and status =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_set_owner((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'a5000000-0000-4000-8000-0000000000d2') $$, 'TK003', null, 'inactive personnel cannot own an incident');
select lives_ok($$ select public.incident_set_owner((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'a5000000-0000-4000-8000-0000000000d1') $$, 'an eligible person owns the incident');
select lives_ok($$ select public.incident_transition((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'start') $$, 'work starts on the incident');
select throws_ok($$ select public.incident_transition((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'start') $$, 'TK001', null, 'starting twice is invalid');
select throws_ok($$ select public.incident_transition((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'close') $$, 'TK001', null, 'an unresolved incident cannot close');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.incident_add_note((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000' limit 1), 'tech note') $$, '42501', null, 'technicians cannot write incident notes');
reset role;
set local request.jwt.claims to '';


-- ===== Unlink (history kept) and link later =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_unlink((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'a5000000-0000-4000-8000-000000009103', '') $$, 'TK005', null, 'unlinking needs a reason');
select lives_ok($$ select public.incident_unlink((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'a5000000-0000-4000-8000-000000009103', 'Different fault: lights, not cooling') $$, 'an incorrectly grouped ticket is unlinked');
select throws_ok($$ select public.incident_unlink((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'a5000000-0000-4000-8000-000000009103', 'again') $$, 'TK001', null, 'unlinking twice is invalid');
reset role;
set local request.jwt.claims to '';

select is((select count(*)::int from public.incident_tickets where organization_id = 'a5000000-0000-4000-8000-000000000000' and ticket_id = 'a5000000-0000-4000-8000-000000009103'), 1, 'the unlinked membership is kept in history');
select is((select status::text from public.tickets where id = 'a5000000-0000-4000-8000-000000009103'), 'reported', 'unlinking leaves the ticket''s status unchanged');

-- ===== Publication: per ticket, idempotent, private =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.incident_publish_update('a5000000-0000-4000-8000-00000000f001', 'x x x', 'a5000000-0000-4000-8000-00000000aa01') $$, '42501', null, 'unknown or foreign incidents reveal nothing');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select public.incident_publish_update((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'Cooling should return by 3 pm.', 'a5000000-0000-4000-8000-00000000aa01')), 2,
  'the update reaches the two active linked tickets');
select is((select public.incident_publish_update((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'Cooling should return by 3 pm.', 'a5000000-0000-4000-8000-00000000aa01')), 2,
  'repeating the same request is a no-op returning the same count');
reset role;
set local request.jwt.claims to '';

select is((select count(*)::int from public.ticket_events where organization_id = 'a5000000-0000-4000-8000-000000000000' and event_type = 'ticket.public_update_published' and data ->> 'body' = 'Cooling should return by 3 pm.'), 2,
  'exactly one public update per linked ticket, even after a repeat');
select is((select count(*)::int from public.ticket_events where ticket_id = 'a5000000-0000-4000-8000-000000009103' and event_type = 'ticket.public_update_published'), 0,
  'a ticket unlinked before publication does not receive it');
select is((select count(*)::int from notify.outbox where organization_id = 'a5000000-0000-4000-8000-000000000000' and event_type = 'public_update' and recipient_kind = 'reporter'), 2, 'one reporter notification per linked ticket with an email');
select is((select count(*)::int from notify.outbox where organization_id = 'a5000000-0000-4000-8000-000000000000' and event_type = 'public_update' and recipient_kind = 'tenant_rep'), 1, 'the attributed tenant rep is notified once');
set local role intake_gateway;
select ok((select events::text like '%Cooling should return by 3 pm.%' from intake.track('\xd46f95dc0ee9d282e901910521bbe0fe977e255f7c833409c3e7e9d5c9748fcc'::bytea)), 'each tracking page shows the update');
select ok((select events::text !~ 'Level 2 cooling|Chiller|R-M5AAA2|PRIVATE-TWO|SECRET-TENANT|incident' and location_label <> 'M5 L2 · Office 202'
           from intake.track('\xd46f95dc0ee9d282e901910521bbe0fe977e255f7c833409c3e7e9d5c9748fcc'::bytea)), 'tracking never shows the incident, other tickets, other descriptions or tenants');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.incident_link((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'a5000000-0000-4000-8000-000000009106') $$, 'a ticket is linked after the publication');
reset role;
set local request.jwt.claims to '';

select is((select count(*)::int from public.ticket_events where ticket_id = 'a5000000-0000-4000-8000-000000009106' and event_type = 'ticket.public_update_published'), 0,
  'a ticket linked after publication does not receive past updates');

-- ===== Explicit resolution with preview and skips =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select string_agg(reference || ':' || eligible::text, ',' order by reference) from public.incident_resolution_preview((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'))),
  'R-M5AAA1:true,R-M5AAA2:true,R-M5AAA6:false', 'the preview shows which reports can be resolved');
select throws_ok($$ select * from public.incident_resolve((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), '', array['a5000000-0000-4000-8000-000000009101']::uuid[]) $$, 'TK005', null, 'a resolution note is required');
select is((select string_agg(reference || '=' || outcome, ',' order by reference) from public.incident_resolve((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'),
           'Chiller compressor replaced; cooling verified.', array['a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000009102', 'a5000000-0000-4000-8000-000000009106', 'a5000000-0000-4000-8000-000000009103', 'b5000000-0000-4000-8000-000000009101']::uuid[])),
  'R-M5AAA1=resolved,R-M5AAA2=resolved,R-M5AAA3=skipped: not linked to this incident,R-M5AAA6=skipped: status is acknowledged',
  'eligible selected tickets are resolved; ineligible and unlinked ones are skipped and reported');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'resolved', 'the incident is resolved');
select is((select jsonb_array_length(data -> 'results') from public.incident_events where organization_id = 'a5000000-0000-4000-8000-000000000000' and event_type = 'incident.resolved'), 5,
  'the outcome for every selected report (resolved or skipped) is part of the audit record');
-- Security review (GEN-011 §2): another organisation's ticket id was skipped WITHOUT its reference
-- (the result string above would contain R-M5BBB1 otherwise), and the audit record doesn't hold it.
select ok((select data::text !~ 'R-M5BBB1|Other org' from public.incident_events where organization_id = 'a5000000-0000-4000-8000-000000000000' and event_type = 'incident.resolved'),
  'another organisation''s ticket reference is never written to this incident''s audit record');
select ok((select count(*) = 1 from public.incident_events e, jsonb_array_elements(e.data -> 'results') r
           where e.organization_id = 'a5000000-0000-4000-8000-000000000000' and e.event_type = 'incident.resolved' and r ->> 'reference' is null and r ->> 'outcome' = 'skipped: not linked to this incident'),
  'the foreign ticket is reported only as an anonymous skip');
select is((select pg_get_constraintdef(oid) from pg_constraint where conname = 'incident_events_key_per_incident'),
  'UNIQUE (incident_id, idempotency_key)', 'idempotency keys are scoped to their incident');
select is((select string_agg(status::text, ',' order by reference) from public.tickets where id in ('a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000009102')), 'resolved,resolved',
  'linked tickets are resolved, NOT closed');
select is((select data ->> 'incident_id' from public.ticket_events where ticket_id = 'a5000000-0000-4000-8000-000000009101' and event_type = 'ticket.resolved'),
  (select id::text from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'each ticket''s own history records the incident resolution');
select is((select count(*)::int from public.ticket_assignments where ticket_id in ('a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000009102')), 0, 'assignments are untouched (none existed)');

-- ===== Independent occupant outcomes =====
set local role intake_gateway;
select is((select intake.tracking_action('\xd46f95dc0ee9d282e901910521bbe0fe977e255f7c833409c3e7e9d5c9748fcc'::bytea, 'confirm', 'resolved')), 'done', 'one occupant confirms');
select is((select intake.tracking_action('\xaed1df0034d3c5c39f5fe1f53af7dce0c3f38ea3445ce5d5f5df7957ec3548b7'::bytea, 'reject', 'resolved', 'Still warm in Office 202')), 'done', 'another occupant rejects');
reset role;
select is((select string_agg(reference || '=' || status::text, ',' order by reference) from public.tickets where id in ('a5000000-0000-4000-8000-000000009101', 'a5000000-0000-4000-8000-000000009102')),
  'R-M5AAA1=closed,R-M5AAA2=reopened', 'the rejection reopens only that ticket');
select is((select status::text from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'resolved', 'the incident itself is not reopened automatically');
set local role authenticated;
set local request.jwt.claims to '{"sub":"a5100000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.incident_transition((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'close') $$, 'TK001', null, 'the incident cannot close while a linked report is open');
select throws_ok($$ select public.incident_transition((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'reassess') $$, 'TK005', null, 'reassessment needs a reason');
select lives_ok($$ select public.incident_transition((select id from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'reassess', 'Office 202 still warm after repair') $$, 'management reassesses');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.incidents where organization_id = 'a5000000-0000-4000-8000-000000000000'), 'in_progress', 'the incident is back in progress');

-- ===== Audit =====
select is((select string_agg(distinct event_type, ',' order by event_type) from public.incident_events where organization_id = 'a5000000-0000-4000-8000-000000000000'),
  'incident.created,incident.owner_set,incident.reassessed,incident.resolved,incident.started,incident.ticket_linked,incident.ticket_resolved,incident.ticket_unlinked,incident.update_published',
  'every incident action is audited');
select is((select count(*)::int from public.incident_events where organization_id = 'a5000000-0000-4000-8000-000000000000' and actor_user_id is null), 0, 'every incident event names its actor');
select throws_ok($$ delete from public.incident_events $$, null, null, 'incident events are append-only');

select * from finish();
rollback;
