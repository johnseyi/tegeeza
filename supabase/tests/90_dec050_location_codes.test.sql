-- DEC-050 (GEN-009 §4): reprintable public location codes. Authorised reprinting, refusals,
-- revocation, rotation, multiple valid copies, cross-building restrictions, audit without codes,
-- unchanged guest lookups and rate limits, and tracking credentials untouched.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
grant usage on schema extensions to intake_gateway; -- test-only (rolled back): pgTAP assertions

insert into auth.users (id, email, aud, role) values
  ('91000000-0000-4000-8000-000000000001', 'd50.bm1@example.test', 'authenticated', 'authenticated'),
  ('91000000-0000-4000-8000-000000000002', 'd50.bm2@example.test', 'authenticated', 'authenticated'),
  ('91000000-0000-4000-8000-000000000003', 'd50.tech@example.test', 'authenticated', 'authenticated'),
  ('92000000-0000-4000-8000-000000000001', 'd50.badmin@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values ('9a000000-0000-4000-8000-000000000000', 'd50-org-a', 'D50 A (synthetic)'), ('9b000000-0000-4000-8000-000000000000', 'd50-org-b', 'D50 B (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role) values
  ('9a000000-0000-4000-8000-00000000e001', '9a000000-0000-4000-8000-000000000000', '91000000-0000-4000-8000-000000000001', 'building_manager'),
  ('9a000000-0000-4000-8000-00000000e002', '9a000000-0000-4000-8000-000000000000', '91000000-0000-4000-8000-000000000002', 'building_manager'),
  ('9a000000-0000-4000-8000-00000000e003', '9a000000-0000-4000-8000-000000000000', '91000000-0000-4000-8000-000000000003', 'technician'),
  ('9b000000-0000-4000-8000-00000000e001', '9b000000-0000-4000-8000-000000000000', '92000000-0000-4000-8000-000000000001', 'org_admin');
insert into public.buildings (id, organization_id, name) values ('9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-000000000000', 'D50 A1'), ('9a000000-0000-4000-8000-0000000000b2', '9a000000-0000-4000-8000-000000000000', 'D50 A2');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-00000000e001', '9a000000-0000-4000-8000-0000000000b1'), ('9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-00000000e002', '9a000000-0000-4000-8000-0000000000b2');
insert into public.floors (id, organization_id, building_id, label) values ('9a000000-0000-4000-8000-0000000000f1', '9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', 'D50 L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('9a000000-0000-4000-8000-0000000005a1', '9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000000f1', 'D50 Office', 'office'),
  ('9a000000-0000-4000-8000-0000000005a2', '9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000000f1', 'D50 Lobby', 'common_area');
insert into public.issue_categories (organization_id, key, label) values ('9a000000-0000-4000-8000-000000000000', 'other', 'Something else');
-- Fixed-id reprintable code for the checks below (owner insert: authenticated can't choose ids).
insert into public.location_tokens (id, organization_id, building_id, space_id, token_hash, public_code)
values ('9a000000-0000-4000-8000-0000000001a1', '9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000005a1', '\xc5c85e81c8db13a3c120f030089237d081244cc825c229156ac9c55a67f84613'::bytea, 'loc_AAAAAAAAAAAAAAAAAAAAbbbbbbbbbbbbbbbbbbbbbbb');

-- ===== Issuing =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
                    values ('9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000005a2', '\x3df0a9b97d462955bb763b69266aa7fbbe7bb4ca8637e8e68d1cf09f6c48817b'::bytea, 'loc_EEEEEEEEEEEEEEEEEEEEfffffffffffffffffffffff') $$, 'a manager issues a reprintable code');
select throws_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
                    values ('9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000005a2', '\xbfc815c49a8d40f65db380183b8f90b6ecce6f6eda5cfae68e2e6d8dc9406063'::bytea, 'loc_EEEEEEEEEEEEEEEEEEEEfffffffffffffffffffffff') $$, 'TK005', null, 'a code that does not match its hash is refused');
select throws_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
                    values ('9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000005a2', '\xf9b0078b5df596d2ea19010c001bbd009e651de2c57e8fb7e355f31eb9d3f739'::bytea, 'short') $$, '23514', null, 'a malformed or shortened code is refused');
select throws_ok($$ select public_code from public.location_tokens $$, '42501', null, 'codes cannot be read through the table');
select throws_ok($$ update public.location_tokens set public_code = 'loc_CCCCCCCCCCCCCCCCCCCCddddddddddddddddddddddd' where id = '9a000000-0000-4000-8000-0000000001a1' $$, '42501', null, 'codes cannot be changed');
reset role;
set local request.jwt.claims to '';

-- A legacy hash-only code (issued before DEC-050).
insert into public.location_tokens (id, organization_id, building_id, space_id, token_hash) values ('9a000000-0000-4000-8000-0000000001a2', '9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000005a2', '\x15abeaf7233ff553be22cd3d9b4cb171f05587d91454ce7c0910a2a821bcea0a'::bytea);

-- ===== Authorised reprinting and multiple valid copies =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1')), 'loc_AAAAAAAAAAAAAAAAAAAAbbbbbbbbbbbbbbbbbbbbbbb', 'the building manager retrieves the code to reprint');
select is((select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1')), 'loc_AAAAAAAAAAAAAAAAAAAAbbbbbbbbbbbbbbbbbbbbbbb', 'a second copy is the same code (all copies stay valid)');
select is((select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a2')), null, 'a legacy hash-only code cannot be recovered');
reset role;
set local request.jwt.claims to '';

set local role intake_gateway;
select is((select availability from intake.resolve_location('\xc5c85e81c8db13a3c120f030089237d081244cc825c229156ac9c55a67f84613'::bytea)), 'available', 'printed copies keep working for guests (hash lookup unchanged)');
reset role;
select is((select count(*)::int from public.location_code_events where location_token_id = '9a000000-0000-4000-8000-0000000001a1' and event_type = 'reprinted'), 2, 'each retrieval is recorded');
select is((select actor_user_id from public.location_code_events where location_token_id = '9a000000-0000-4000-8000-0000000001a1' and event_type = 'reprinted' limit 1),
  '91000000-0000-4000-8000-000000000001'::uuid, 'retrievals are attributed');
select is((select count(*)::int from public.location_code_events where data::text ~ 'loc_|\\x'), 0, 'audit events never contain codes or hashes');

-- ===== Unauthorised retrieval =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1') $$, '42501', null, 'a manager of another building cannot retrieve it');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000003","role":"authenticated"}';
select throws_ok($$ select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1') $$, '42501', null, 'technicians cannot retrieve codes');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"92000000-0000-4000-8000-000000000001","role":"authenticated"}';
select throws_ok($$ select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1') $$, '42501', null, 'another organisation cannot retrieve it');
select throws_ok($$ select public.location_code_for_print('9a000000-0000-4000-8000-0000000009ff') $$, '42501', null, 'unknown ids reveal nothing');
reset role;
set local request.jwt.claims to '';
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1') $$, '42501', null, 'anonymous callers cannot retrieve codes');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.location_code_events where location_token_id = '9a000000-0000-4000-8000-0000000001a1'), 0, 'other buildings cannot read the code audit');
reset role;
set local request.jwt.claims to '';


-- ===== Rotation and revocation =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ insert into public.location_tokens (organization_id, building_id, space_id, token_hash, public_code)
                    values ('9a000000-0000-4000-8000-000000000000', '9a000000-0000-4000-8000-0000000000b1', '9a000000-0000-4000-8000-0000000005a1', '\xbfc815c49a8d40f65db380183b8f90b6ecce6f6eda5cfae68e2e6d8dc9406063'::bytea, 'loc_CCCCCCCCCCCCCCCCCCCCddddddddddddddddddddddd') $$, 'deliberate rotation issues a new code');
select is((select public.location_code_for_print('9a000000-0000-4000-8000-0000000001a1')), null, 'the rotated code can no longer be printed');
reset role;
set local request.jwt.claims to '';

select is((select status::text || '/' || coalesce(public_code, 'erased') from public.location_tokens where id = '9a000000-0000-4000-8000-0000000001a1'), 'revoked/erased', 'rotation revokes and erases the old code');
select is((select event_type from public.location_code_events where location_token_id = '9a000000-0000-4000-8000-0000000001a1' order by id desc limit 1), 'rotated', 'rotation is recorded as such');
set local role intake_gateway;
select is((select availability from intake.resolve_location('\xc5c85e81c8db13a3c120f030089237d081244cc825c229156ac9c55a67f84613'::bytea)), 'unavailable', 'old printed copies stop working after rotation');
select is((select availability from intake.resolve_location('\xbfc815c49a8d40f65db380183b8f90b6ecce6f6eda5cfae68e2e6d8dc9406063'::bytea)), 'available', 'the new code works');
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated"}';
select lives_ok($$ update public.location_tokens set status = 'revoked' where space_id = '9a000000-0000-4000-8000-0000000005a1' and status = 'active' $$, 'a manager revokes the code');
reset role;
set local request.jwt.claims to '';

select is((select event_type from public.location_code_events e join public.location_tokens t on t.id = e.location_token_id
           where t.token_hash = '\xbfc815c49a8d40f65db380183b8f90b6ecce6f6eda5cfae68e2e6d8dc9406063'::bytea order by e.id desc limit 1), 'revoked', 'manual revocation is recorded as such');
select is((select count(*)::int from public.location_tokens where public_code is not null and status = 'revoked'), 0, 'no revoked code is retained');
select throws_ok($$ delete from public.location_code_events $$, null, null, 'the code audit is append-only');

-- ===== Tracking credentials keep the private model =====
select is((select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'tracking_tokens'
           and column_name not in ('id', 'organization_id', 'ticket_id', 'token_hash', 'created_at', 'expires_at', 'revoked_at')), 0,
  'tracking tokens have no retrievable form (hash only)');

select * from finish();
rollback;
