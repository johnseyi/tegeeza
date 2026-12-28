-- M4 lifecycle and notifications (GEN-009 §6–§11): confirmation, rejection, reopening,
-- management closure, tracking expiry and revocation, tenant-representative actions, the
-- notification outbox and the worker interface. Runs as the real restricted roles.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- Test-only (rolled back): let the gateway roles resolve pgTAP's assertion functions, which live in
-- `extensions`. Their privileges on application tables and functions are unchanged; 00_privileges and
-- 50_intake prove the real grants without this.
grant usage on schema extensions to intake_gateway, notify_gateway;

-- ===== Synthetic fixture =====
insert into auth.users (id, email, aud, role, raw_user_meta_data) values
  ('81000000-0000-4000-8000-000000000001', 'm4.admin@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 Admin"}'),
  ('81000000-0000-4000-8000-000000000002', 'm4.bm1@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 Manager One"}'),
  ('81000000-0000-4000-8000-000000000003', 'm4.bm2@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 Manager Two"}'),
  ('81000000-0000-4000-8000-000000000004', 'm4.tech@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 Technician"}'),
  ('81000000-0000-4000-8000-000000000005', 'm4.rep@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 Rep"}'),
  ('81000000-0000-4000-8000-000000000006', 'm4.rep2@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 Other Rep"}'),
  ('82000000-0000-4000-8000-000000000001', 'm4.badmin@example.test', 'authenticated', 'authenticated', '{"display_name":"M4 B Admin"}');
insert into public.organizations (id, slug, name) values ('8a000000-0000-4000-8000-000000000000', 'm4-org-a', 'M4 Org A (synthetic)'), ('8b000000-0000-4000-8000-000000000000', 'm4-org-b', 'M4 Org B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('8a000000-0000-4000-8000-0000000007a1', '8a000000-0000-4000-8000-000000000000', 'M4 Tenant (synthetic)'), ('8a000000-0000-4000-8000-0000000007a2', '8a000000-0000-4000-8000-000000000000', 'M4 Other Tenant (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('8a000000-0000-4000-8000-00000000e001', '8a000000-0000-4000-8000-000000000000', '81000000-0000-4000-8000-000000000001', 'org_admin', null),
  ('8a000000-0000-4000-8000-00000000e002', '8a000000-0000-4000-8000-000000000000', '81000000-0000-4000-8000-000000000002', 'building_manager', null),
  ('8a000000-0000-4000-8000-00000000e003', '8a000000-0000-4000-8000-000000000000', '81000000-0000-4000-8000-000000000003', 'building_manager', null),
  ('8a000000-0000-4000-8000-00000000e004', '8a000000-0000-4000-8000-000000000000', '81000000-0000-4000-8000-000000000004', 'technician', null),
  ('8a000000-0000-4000-8000-00000000e005', '8a000000-0000-4000-8000-000000000000', '81000000-0000-4000-8000-000000000005', 'tenant_rep', '8a000000-0000-4000-8000-0000000007a1'),
  ('8a000000-0000-4000-8000-00000000e006', '8a000000-0000-4000-8000-000000000000', '81000000-0000-4000-8000-000000000006', 'tenant_rep', '8a000000-0000-4000-8000-0000000007a2'),
  ('8b000000-0000-4000-8000-00000000e001', '8b000000-0000-4000-8000-000000000000', '82000000-0000-4000-8000-000000000001', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values ('8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-000000000000', 'M4 A1'), ('8a000000-0000-4000-8000-0000000000b2', '8a000000-0000-4000-8000-000000000000', 'M4 A2'), ('8b000000-0000-4000-8000-0000000000b1', '8b000000-0000-4000-8000-000000000000', 'M4 B1');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-00000000e002', '8a000000-0000-4000-8000-0000000000b1'), ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-00000000e003', '8a000000-0000-4000-8000-0000000000b2');
insert into public.floors (id, organization_id, building_id, label) values
  ('8a000000-0000-4000-8000-0000000000f1', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', 'M4 L1'), ('8a000000-0000-4000-8000-0000000000f2', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b2', 'M4 L2'),
  ('8b000000-0000-4000-8000-0000000000f1', '8b000000-0000-4000-8000-000000000000', '8b000000-0000-4000-8000-0000000000b1', 'M4 B L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000000f1', 'M4 Office 1', 'office'),
  ('8a000000-0000-4000-8000-0000000005b1', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b2', '8a000000-0000-4000-8000-0000000000f2', 'M4 Office 2', 'office'),
  ('8b000000-0000-4000-8000-0000000005a1', '8b000000-0000-4000-8000-000000000000', '8b000000-0000-4000-8000-0000000000b1', '8b000000-0000-4000-8000-0000000000f1', 'M4 Office B', 'office');
insert into public.issue_categories (id, organization_id, key, label) values ('8a000000-0000-4000-8000-0000000000c1', '8a000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning'), ('8b000000-0000-4000-8000-0000000000c1', '8b000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name, email) values
  ('8a000000-0000-4000-8000-0000000000d1', '8a000000-0000-4000-8000-000000000000', 'staff', '8a000000-0000-4000-8000-00000000e004', 'M4 Technician', null),
  ('8a000000-0000-4000-8000-0000000000d2', '8a000000-0000-4000-8000-000000000000', 'contractor', null, 'M4 Contractor (no email)', null);
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id) values ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000d1', '8a000000-0000-4000-8000-0000000000b1'), ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000d2', '8a000000-0000-4000-8000-0000000000b1');

-- Tickets in A1 (resolved unless noted); g* carry tracking tokens; 'rep' is attributed to TC.
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, reporter_email, tenant_company_id_at_report, resolved_at) values
  ('8a000000-0000-4000-8000-000000008101', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA1', 'staff', 'Private description g1 (synthetic)', 'resolved', 'reporter@example.test', null, now()),
  ('8a000000-0000-4000-8000-000000008102', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA2', 'staff', 'Private description g2 (synthetic)', 'resolved', 'reporter@example.test', null, now()),
  ('8a000000-0000-4000-8000-000000008103', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA3', 'staff', 'Private description g3 (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008104', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA4', 'staff', 'Private description g4 (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008105', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA5', 'staff', 'Private description g5 (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008106', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA6', 'staff', 'Private description g6 (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008107', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA7', 'staff', 'Private description rep (synthetic)', 'resolved', null, '8a000000-0000-4000-8000-0000000007a1', now()),
  ('8a000000-0000-4000-8000-000000008108', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA8', 'staff', 'Private description mgr (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008109', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAA9', 'staff', 'Private description cxl (synthetic)', 'cancelled', null, null, now()),
  ('8a000000-0000-4000-8000-000000008110', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAB1', 'staff', 'Private description exp (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008111', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAB2', 'staff', 'Private description rate (synthetic)', 'resolved', null, null, now()),
  ('8a000000-0000-4000-8000-000000008112', '8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-0000000000b1', '8a000000-0000-4000-8000-0000000005a1', '8a000000-0000-4000-8000-0000000000c1', 'R-M4AAB3', 'staff', 'Private description pub (synthetic)', 'in_progress', 'reporter@example.test', null, now());
insert into public.tracking_tokens (organization_id, ticket_id, token_hash) values
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008101', '\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008102', '\x80bb4dba756f438ba255a04ab1c84b12aa3c318e9cfd61af7d1c57bd064b20da'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008103', '\x25f6f876408149639639265cd8a64aadf71f68bffd95e65188133e1a0898ae79'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008104', '\xb53c2a5e6b0fd4b176f2f9cf5c66e376f0af99aeb2e2b4a6ca8887954d8d441b'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008105', '\x52e7dc7dcd9ee6170b455545578652710de4a1befd4ed7a061162ae2695af6ef'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008106', '\x0a1f951e91633196969e5dcb351d04fc085241ba8b4996562348df13112591b9'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008107', '\x9239c5b0bf1fc0f17884e00fe071a23f6ca2c2157459f9b85184cfa5b606dda3'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008108', '\x8b4621a6c632d880f3ea2ef87b8ad865a36ea7883e2b67346d3d5f0342e02936'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008109', '\xb3ae60b4b61f5eaaae1bb3b0ed191c48dde167d9120249cf087108548972bde7'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008110', '\x705ac4a0c799974c1c9e294b4f32883d7050e82405fe075d2d368819d428113a'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008111', '\x9cee6bf999ba7d0e569d2d764ba37612980b38144de1d411c809224306b312f8'::bytea),
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008112', '\x50d88b8cd9480161e768c4b07410f78915a03202589708b53edf45337339af76'::bytea);
insert into public.ticket_assignments (organization_id, ticket_id, personnel_id, assigned_by) values
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008102', '8a000000-0000-4000-8000-0000000000d1', '81000000-0000-4000-8000-000000000002'), ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008112', '8a000000-0000-4000-8000-0000000000d1', '81000000-0000-4000-8000-000000000002');
-- A tech event for actor-name attribution.
insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_user_id, actor_kind, data) values
  ('8a000000-0000-4000-8000-000000000000', '8a000000-0000-4000-8000-000000008101', 'ticket.note_added', 'internal', '81000000-0000-4000-8000-000000000004', 'staff', '{"body":"Synthetic internal note SECRET-NOTE"}');

-- ===== T7: guest confirmation (intake gateway role, tracking capability) =====
set local role intake_gateway;
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'confirm', 'resolved', null), 'done', 'the reporter confirms a resolved ticket');
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'confirm', 'resolved', null), 'stale', 'a duplicate confirmation is safe (no second closure)');
reset role;
set local request.jwt.claims to '';

select is((select status::text || '/' || closure_type::text || '/' || closed_by_kind from public.tickets where id = '8a000000-0000-4000-8000-000000008101'),
  'closed/tenant_confirmed/guest', 'closure records status, method and actor type');
select is((select count(*)::int from public.ticket_events where ticket_id = '8a000000-0000-4000-8000-000000008101' and event_type = 'ticket.closed'), 1, 'exactly one closure event');
select ok((select expires_at between now() + interval '29 days 23 hours' and now() + interval '30 days 1 hour'
           from public.tracking_tokens where ticket_id = '8a000000-0000-4000-8000-000000008101'), 'tracking expires 30 days after closure');

-- ===== T10a/T10c/T10b: reopen requests on a closed ticket =====
set local role intake_gateway;
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'request_reopen', 'closed', null), 'invalid', 'a reopen request needs a reason');
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'request_reopen', 'closed', 'Still blowing warm air'), 'done', 'the reporter requests reopening');
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'request_reopen', 'closed', 'Again'), 'stale', 'only one pending request at a time');
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'reject', 'resolved', 'x x x'), 'stale', 'a closed ticket cannot be rejected as if resolved');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.tickets where id = '8a000000-0000-4000-8000-000000008101'), 'closed', 'a request does not reopen by itself');
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.ticket_reopen('8a000000-0000-4000-8000-000000008101', 'tech reopen') $$, '42501', null, 'technicians cannot reopen');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.ticket_reopen('8a000000-0000-4000-8000-000000008101', 'other building') $$, '42501', null, 'a manager of another building cannot reopen');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_decline_reopen('8a000000-0000-4000-8000-000000008101', (select id from public.ticket_reopen_requests where ticket_id = '8a000000-0000-4000-8000-000000008101'), '') $$,
  'TK005', null, 'declining needs a reason');
select lives_ok($$ select public.ticket_decline_reopen('8a000000-0000-4000-8000-000000008101', (select id from public.ticket_reopen_requests where ticket_id = '8a000000-0000-4000-8000-000000008101'), 'Checked on site: working') $$,
  'the manager declines the request');
reset role;
set local request.jwt.claims to '';

select is((select status from public.ticket_reopen_requests where ticket_id = '8a000000-0000-4000-8000-000000008101'), 'declined', 'the decision is recorded');
select is((select status::text from public.tickets where id = '8a000000-0000-4000-8000-000000008101'), 'closed', 'the original closure stands');
set local role intake_gateway;
select is(intake.tracking_action('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea, 'request_reopen', 'closed', 'It failed again tonight'), 'done', 'a new request after a decline');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_reopen('8a000000-0000-4000-8000-000000008101', 'Confirmed fault returned',
                    (select id from public.ticket_reopen_requests where ticket_id = '8a000000-0000-4000-8000-000000008101' and status = 'pending')) $$, 'the manager approves the request');
select throws_ok($$ select public.ticket_reopen('8a000000-0000-4000-8000-000000008101', 'twice', (select id from public.ticket_reopen_requests where ticket_id = '8a000000-0000-4000-8000-000000008101' and status = 'approved')) $$,
  'TK001', null, 'an already decided request cannot be approved again');
reset role;
set local request.jwt.claims to '';

select is((select status::text || '/' || reopen_count from public.tickets where id = '8a000000-0000-4000-8000-000000008101'), 'reopened/1', 'reopened, count incremented');
select ok((select closure_type is null and closed_at is null from public.tickets where id = '8a000000-0000-4000-8000-000000008101'), 'closure fields cleared on the live row');
select is((select data ->> 'previous_closure' from public.ticket_events where ticket_id = '8a000000-0000-4000-8000-000000008101' and event_type = 'ticket.reopened'),
  'tenant_confirmed', 'the previous closure is preserved in history');
select ok((select expires_at is null from public.tracking_tokens where ticket_id = '8a000000-0000-4000-8000-000000008101'), 'reopening restores tracking (not yet expired)');

-- ===== T9: guest rejects a resolution =====
set local role intake_gateway;
select is(intake.tracking_action('\x80bb4dba756f438ba255a04ab1c84b12aa3c318e9cfd61af7d1c57bd064b20da'::bytea, 'reject', 'resolved', null), 'invalid', 'rejection needs a reason');
select is(intake.tracking_action('\x80bb4dba756f438ba255a04ab1c84b12aa3c318e9cfd61af7d1c57bd064b20da'::bytea, 'reject', 'resolved', 'Still leaking'), 'done', 'the reporter rejects the resolution');
reset role;
set local request.jwt.claims to '';

select is((select status::text || '/' || reopen_count from public.tickets where id = '8a000000-0000-4000-8000-000000008102'), 'reopened/1', 'rejection reopens and counts');
select is((select count(*)::int from public.ticket_assignments where ticket_id = '8a000000-0000-4000-8000-000000008102' and ended_at is null), 1, 'the assignment stays active (§4.3)');
select is((select data ->> 'reason' from public.ticket_events where ticket_id = '8a000000-0000-4000-8000-000000008102' and event_type = 'ticket.resolution_rejected'),
  'Still leaking', 'the rejection reason is recorded');
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000004","role":"authenticated"}';
select lives_ok($$ select public.ticket_start_work('8a000000-0000-4000-8000-000000008102') $$, 'the assignee can resume work from reopened (T5)');
reset role;
set local request.jwt.claims to '';


-- ===== Expected-status guard (conflicting concurrent actions) =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_close_reviewed('8a000000-0000-4000-8000-000000008103', 'Verified by building manager on site') $$, 'management closes a resolved ticket');
reset role;
set local request.jwt.claims to '';
set local role intake_gateway;
select is(intake.tracking_action('\x25f6f876408149639639265cd8a64aadf71f68bffd95e65188133e1a0898ae79'::bytea, 'confirm', 'resolved', null), 'stale', 'a confirmation racing a management closure is refused');
reset role;
set local request.jwt.claims to '';

select is((select closure_type::text || '/' || closed_by_kind from public.tickets where id = '8a000000-0000-4000-8000-000000008103'), 'management_reviewed/staff',
  'management closure is never recorded as tenant confirmation');
select is((select visibility::text from public.ticket_events where ticket_id = '8a000000-0000-4000-8000-000000008103' and event_type = 'ticket.closure_reason'), 'internal',
  'the closure reason is internal');
select ok((select events::text not like '%Verified by building manager%' and events::text like '%management_reviewed%'
           from intake.track('\x25f6f876408149639639265cd8a64aadf71f68bffd95e65188133e1a0898ae79'::bytea)), 'tracking shows the closure method but never the internal reason');

-- ===== T8: management closure rules =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.ticket_close_reviewed('8a000000-0000-4000-8000-000000008104', 'tech closes') $$, '42501', null, 'technicians cannot close');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.ticket_close_reviewed('8a000000-0000-4000-8000-000000008104', 'wrong building') $$, '42501', null, 'another building''s manager cannot close');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_close_reviewed('8a000000-0000-4000-8000-000000008104', '') $$, 'TK005', null, 'closure needs a reason');
select throws_ok($$ select public.ticket_close_reviewed('8a000000-0000-4000-8000-000000008112', 'not resolved') $$, 'TK001', null, 'only resolved tickets can be closed');
select lives_ok($$ select public.ticket_reject_resolution('8a000000-0000-4000-8000-000000008104', 'Photo shows it is not fixed') $$, 'a manager may reject a resolution (T9)');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"82000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.ticket_close_reviewed('8a000000-0000-4000-8000-000000008105', 'other org') $$, '42501', null, 'another organisation cannot close');
reset role;
set local request.jwt.claims to '';


-- ===== Cancelled tickets stay cancelled =====
set local role intake_gateway;
select is(intake.tracking_action('\xb3ae60b4b61f5eaaae1bb3b0ed191c48dde167d9120249cf087108548972bde7'::bytea, 'request_reopen', 'cancelled', 'Please reopen'), 'stale', 'cancelled tickets cannot be reopened by request');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.ticket_reopen('8a000000-0000-4000-8000-000000008109', 'reopen cancelled') $$, 'TK001', null, 'cancelled tickets have no reopen transition');
reset role;
set local request.jwt.claims to '';


-- ===== Tracking expiry and revocation =====
update public.tracking_tokens set expires_at = now() - interval '1 second' where ticket_id = '8a000000-0000-4000-8000-000000008110';
set local role intake_gateway;
select is((select count(*)::int from intake.track('\x705ac4a0c799974c1c9e294b4f32883d7050e82405fe075d2d368819d428113a'::bytea)), 0, 'an expired capability shows nothing');
select is(intake.tracking_action('\x705ac4a0c799974c1c9e294b4f32883d7050e82405fe075d2d368819d428113a'::bytea, 'confirm', 'resolved', null), 'unavailable', 'an expired capability cannot act');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.ticket_revoke_tracking('8a000000-0000-4000-8000-000000008105') $$, '42501', null, 'technicians cannot revoke tracking');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select public.ticket_revoke_tracking('8a000000-0000-4000-8000-000000008105')), 1, 'a manager revokes the tracking capability');
reset role;
set local request.jwt.claims to '';
set local role intake_gateway;
select is((select count(*)::int from intake.track('\x52e7dc7dcd9ee6170b455545578652710de4a1befd4ed7a061162ae2695af6ef'::bytea)), 0, 'a revoked capability shows nothing (existing sessions end)');
select is(intake.tracking_action('\x52e7dc7dcd9ee6170b455545578652710de4a1befd4ed7a061162ae2695af6ef'::bytea, 'confirm', 'resolved', null), 'unavailable', 'a revoked capability cannot act');
select is(intake.tracking_action('\x0e3c2e61c5c7d7bb47a36559c640194dbf8b897bea0cac5412329c55fc9331dc'::bytea, 'confirm', 'resolved', null), 'unavailable', 'an unknown capability cannot act');
select is((select intake.tracking_action(null, 'confirm', 'resolved')), 'unavailable', 'a missing capability cannot act');
select is((select intake.tracking_action('\x0a1f951e91633196969e5dcb351d04fc085241ba8b4996562348df13112591b9'::bytea, 'delete', 'resolved')), 'invalid', 'unknown actions are refused');
reset role;
set local request.jwt.claims to '';


-- ===== Rate limit per capability =====
set local role intake_gateway;
select is((select count(*)::int from generate_series(1, 10) g where intake.tracking_action('\x9cee6bf999ba7d0e569d2d764ba37612980b38144de1d411c809224306b312f8'::bytea, 'reject', 'closed', 'spam spam') = 'stale'), 10,
  'ten actions are allowed per hour per capability');
select is(intake.tracking_action('\x9cee6bf999ba7d0e569d2d764ba37612980b38144de1d411c809224306b312f8'::bytea, 'confirm', 'resolved', null), 'rate_limited', 'the eleventh is rate limited, whatever its state');
reset role;
set local request.jwt.claims to '';

select is((select status::text from public.tickets where id = '8a000000-0000-4000-8000-000000008111'), 'resolved', 'rate-limited attempts changed nothing');

-- ===== Tenant representatives =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select count(*)::int from public.company_tickets('8a000000-0000-4000-8000-000000000000')), 1, 'a tenant rep sees only their company''s tickets');
select ok((select events::text not like '%Private description%' from public.company_ticket('8a000000-0000-4000-8000-000000008107')), 'the rep sees the public projection only');
select is((select count(*)::int from public.tickets where id = '8a000000-0000-4000-8000-000000008107'), 0, 'reps cannot read ticket rows directly (RLS: no rows)');
select is((select public.company_ticket_action('8a000000-0000-4000-8000-000000008107', 'confirm', 'resolved')), 'done', 'the rep confirms the resolution');
reset role;
set local request.jwt.claims to '';

select is((select closure_type::text || '/' || closed_by_kind || '/' || closed_by_user::text from public.tickets where id = '8a000000-0000-4000-8000-000000008107'),
  'tenant_confirmed/tenant_rep/81000000-0000-4000-8000-000000000005', 'tenant-rep confirmation records who confirmed');
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000006","role":"authenticated"}';
select is((select count(*)::int from public.company_tickets('8a000000-0000-4000-8000-000000000000')), 0, 'another company''s rep sees nothing');
select is((select count(*)::int from public.company_ticket('8a000000-0000-4000-8000-000000008107')), 0, 'another company''s rep gets no projection');
select throws_ok($$ select public.company_ticket_action('8a000000-0000-4000-8000-000000008107', 'request_reopen', 'closed', 'not mine') $$, '42501', null, 'another company''s rep cannot act');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000004","role":"authenticated"}';
select throws_ok($$ select public.company_ticket_action('8a000000-0000-4000-8000-000000008106', 'confirm', 'resolved') $$, '42501', null,
  'a technician cannot confirm a repair on the occupant''s behalf');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.company_ticket_action('8a000000-0000-4000-8000-000000008106', 'confirm', 'resolved') $$, '42501', null,
  'managers cannot record tenant confirmation either');
reset role;
set local request.jwt.claims to '';


-- ===== Notification outbox =====
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008102' and event_type = 'resolution_rejected' and recipient_kind = 'manager'
           and recipient_user_id = '81000000-0000-4000-8000-000000000002'), 1, 'rejection notifies the building''s manager');
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008102' and event_type = 'resolution_rejected' and recipient_kind = 'assignee'
           and recipient_user_id = '81000000-0000-4000-8000-000000000004'), 1, 'rejection notifies the assignee');
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008103' and event_type = 'management_closure'), 0,
  'no occupant notification without a contact email');
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008101' and event_type = 'reopen_requested' and recipient_kind = 'manager'), 2,
  'each reopen request notifies managers');
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008101' and event_type in ('reopen_declined', 'reopen_approved') and recipient_kind = 'reporter'), 2,
  'the reporter (with email) hears the decline and the approval');
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008107' and recipient_kind = 'tenant_rep'), 0,
  'confirmation does not notify anyone (no confirmation notification in scope)');
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select lives_ok($$ select public.ticket_publish_update('8a000000-0000-4000-8000-000000008112', 'Parts arrive Monday.') $$, 'publishing an update');
select lives_ok($$ select public.ticket_assign('8a000000-0000-4000-8000-000000008112', '8a000000-0000-4000-8000-0000000000d2', '8a000000-0000-4000-8000-0000000000d1') $$, 'reassigning to a contractor without an email');
reset role;
set local request.jwt.claims to '';

select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008112' and event_type = 'public_update' and recipient_kind = 'reporter'), 1,
  'a published update notifies the reporter who left an email');
select is((select count(*)::int from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008112' and event_type = 'assignment_created'), 0,
  'no notification to a contractor without a contact email');
select is((select count(*)::int from notify.outbox o where o.ticket_id = '8a000000-0000-4000-8000-000000008112' and o.idempotency_key is null), 0, 'every row has an idempotency key');
select throws_ok($$ insert into notify.outbox (organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind, idempotency_key)
                    select organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind, idempotency_key from notify.outbox limit 1 $$,
  '23505', null, 'the idempotency key prevents duplicate rows');
select ok(not exists (select 1 from information_schema.columns where table_schema = 'notify' and table_name = 'outbox'
                      and column_name ~ 'email|phone|name|body'), 'the outbox stores no contact details or content');
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select count(*) from notify.outbox $$, '42501', null, 'staff cannot read the outbox table');
select ok((select count(*) from public.ticket_notifications('8a000000-0000-4000-8000-000000008112')) >= 1, 'managers see notification status for their tickets');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.ticket_notifications('8a000000-0000-4000-8000-000000008112')), 0, 'technicians do not see notification status');
reset role;
set local request.jwt.claims to '';


-- ===== Worker interface (notify_gateway) =====
select id as pub_row from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008112' and recipient_kind = 'reporter' \gset
update notify.outbox set status = 'sent' where ticket_id <> '8a000000-0000-4000-8000-000000008112';  -- isolate one row for these checks
set local role notify_gateway;
select is((select count(*)::int from notify.claim(10, 60)), 1, 'the worker claims due work');
select is((select recipient_email from notify.render(:'pub_row'::uuid, 1)),
  'reporter@example.test', 'the reporter address is read at delivery time');
select is((select public_body from notify.render(:'pub_row'::uuid, 1)),
  'Parts arrive Monday.', 'occupant notifications carry only the published text');
select is((select count(*)::int from notify.claim(10, 60)), 0, 'a claimed row is not claimed twice while leased');
reset role;
set local request.jwt.claims to '';

update notify.outbox set locked_until = now() - interval '1 second' where ticket_id = '8a000000-0000-4000-8000-000000008112';
set local role notify_gateway;
select is((select count(*)::int from notify.claim(10, 60)), 1, 'an expired lease (worker stopped) is reclaimed');
select is((select notify.mark_failed(:'pub_row'::uuid, 2, 'synthetic failure')), 'retry', 'a failure schedules a retry');
reset role;
set local request.jwt.claims to '';

select ok((select next_attempt_at > now() + interval '1 minute' from notify.outbox where ticket_id = '8a000000-0000-4000-8000-000000008112'), 'retries back off (attempt 2 → 2 minutes)');
update notify.outbox set attempts = 8, status = 'sending' where ticket_id = '8a000000-0000-4000-8000-000000008112'; -- max_attempts is 8 (READINESS-001 amendment)
set local role notify_gateway;
select is((select notify.mark_failed(:'pub_row'::uuid, 8, 'synthetic failure')), 'failed', 'bounded: after max attempts it fails');
select is((select notify.mark_sent(:'pub_row'::uuid, 8)), null, 'a failed row cannot be marked sent');
select throws_ok($$ select count(*) from notify.outbox $$, '42501', null, 'the worker role cannot read the outbox table directly');
select throws_ok($$ select count(*) from public.tickets $$, '42501', null, 'the worker role cannot read tickets');
reset role;
set local request.jwt.claims to '';


-- ===== Actor names for management history =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select display_name from public.ticket_actor_names('8a000000-0000-4000-8000-000000008101') where user_id = '81000000-0000-4000-8000-000000000004'), 'M4 Technician',
  'managers see the technician''s display name in history');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.ticket_actor_names('8a000000-0000-4000-8000-000000008101')), 0, 'other buildings'' managers see no names');
reset role;
set local request.jwt.claims to '';

update public.organization_memberships set status = 'suspended' where id = '8a000000-0000-4000-8000-00000000e004';
set local role authenticated;
set local request.jwt.claims to '{"sub":"81000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select display_name from public.ticket_actor_names('8a000000-0000-4000-8000-000000008101') where user_id = '81000000-0000-4000-8000-000000000004'), 'M4 Technician',
  'attribution survives the account becoming inactive');
reset role;
set local request.jwt.claims to '';


-- ===== Public projection never leaks =====
select ok((select events::text not like '%SECRET-NOTE%' and events::text not like '%Still leaking%' and events::text not like '%Checked on site%'
           and events::text not like '%Confirmed fault%' from intake.track('\x147bef6f3da200066230d402943262b56e5c0bec88ae91fb92a25a4b408bdfd5'::bytea)),
  'tracking never shows notes, rejection reasons or management decisions'' reasons');
select ok((select events::text not like '%Still leaking%' from intake.track('\x80bb4dba756f438ba255a04ab1c84b12aa3c318e9cfd61af7d1c57bd064b20da'::bytea)), 'the reporter''s own reason is not echoed publicly');

select * from finish();
rollback;
