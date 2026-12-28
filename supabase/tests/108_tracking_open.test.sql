-- TRACKING-001: intake.open_tracking validates fragment-link credentials posted to /t/open.
-- Valid credentials always open; failed attempts are counted per source and limited.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
-- Test-only (rolled back): let the gateway resolve pgTAP's functions in `extensions`.
grant usage on schema extensions to intake_gateway;

-- ===== Synthetic fixture =====
insert into public.organizations (id, slug, name) values
  ('10800000-0000-4000-8000-000000000000', 'tr001-org', 'TRACKING-001 Org (synthetic)');
insert into public.buildings (id, organization_id, name) values
  ('10800000-0000-4000-8000-0000000000b1', '10800000-0000-4000-8000-000000000000', 'TR B1');
insert into public.floors (id, organization_id, building_id, label) values
  ('10800000-0000-4000-8000-0000000000f1', '10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-0000000000b1', 'TR L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('10800000-0000-4000-8000-0000000005a1', '10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-0000000000b1', '10800000-0000-4000-8000-0000000000f1', 'TR Office', 'office');
insert into public.issue_categories (id, organization_id, key, label) values
  ('10800000-0000-4000-8000-0000000000c1', '10800000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status) values
  ('10800000-0000-4000-8000-000000000101', '10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-0000000000b1', '10800000-0000-4000-8000-0000000005a1', '10800000-0000-4000-8000-0000000000c1', 'R-TR0001', 'staff', 'Valid (synthetic)', 'reported'),
  ('10800000-0000-4000-8000-000000000102', '10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-0000000000b1', '10800000-0000-4000-8000-0000000005a1', '10800000-0000-4000-8000-0000000000c1', 'R-TR0002', 'staff', 'Revoked (synthetic)', 'reported'),
  ('10800000-0000-4000-8000-000000000103', '10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-0000000000b1', '10800000-0000-4000-8000-0000000005a1', '10800000-0000-4000-8000-0000000000c1', 'R-TR0003', 'staff', 'Expired (synthetic)', 'closed');
insert into public.tracking_tokens (organization_id, ticket_id, token_hash, revoked_at, expires_at) values
  ('10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-000000000101', extensions.digest('trk_tr001_valid', 'sha256'), null, null),
  ('10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-000000000102', extensions.digest('trk_tr001_revoked', 'sha256'), now(), null),
  ('10800000-0000-4000-8000-000000000000', '10800000-0000-4000-8000-000000000103', extensions.digest('trk_tr001_expired', 'sha256'), null, now() - interval '1 second');

-- ===== Privileges =====
select ok(has_function_privilege('intake_gateway', 'intake.open_tracking(bytea,bytea)', 'EXECUTE'), 'intake_gateway may execute open_tracking');
select ok(not has_function_privilege('anon', 'intake.open_tracking(bytea,bytea)', 'EXECUTE'), 'anon may not execute open_tracking');
select ok(not has_function_privilege('authenticated', 'intake.open_tracking(bytea,bytea)', 'EXECUTE'), 'authenticated may not execute open_tracking');
select is((select max_hits from intake.rate_limit_policies where scope = 'tracking_open'), 20, 'tracking_open allows 20 failed attempts per source per hour');

-- ===== Behaviour, as the real gateway role =====
set local role intake_gateway;
select is(intake.open_tracking(extensions.digest('trk_tr001_valid', 'sha256'), extensions.digest('source-a', 'sha256')), 'ok', 'a valid credential opens');
select is(intake.open_tracking(extensions.digest('trk_tr001_revoked', 'sha256'), extensions.digest('source-a', 'sha256')), 'invalid', 'a revoked credential does not open');
select is(intake.open_tracking(extensions.digest('trk_tr001_expired', 'sha256'), extensions.digest('source-a', 'sha256')), 'invalid', 'an expired credential does not open');
select is(intake.open_tracking(extensions.digest('trk_tr001_unknown', 'sha256'), extensions.digest('source-a', 'sha256')), 'invalid', 'an unknown credential does not open');
select is(intake.open_tracking('\x00'::bytea, extensions.digest('source-a', 'sha256')), 'invalid', 'a malformed hash does not open');
select throws_ok($$ select intake.open_tracking(extensions.digest('trk_tr001_valid', 'sha256'), '\x01'::bytea) $$, '22023', NULL, 'an invalid source hash is rejected');
select is(intake.open_tracking(extensions.digest('trk_tr001_valid', 'sha256'), extensions.digest('source-a', 'sha256')), 'ok', 'opening the same credential again (replay) still works');

-- Source B: 20 failures are answered "invalid", the 21st "rate_limited"; a valid credential still opens.
select results_eq(
  $$ select intake.open_tracking(extensions.digest('trk_tr001_wrong_' || g, 'sha256'), extensions.digest('source-b', 'sha256')) from generate_series(1, 20) g $$,
  $$ select 'invalid'::text from generate_series(1, 20) $$,
  'the first 20 failed attempts from one source are answered invalid'
);
select is(intake.open_tracking(extensions.digest('trk_tr001_wrong_21', 'sha256'), extensions.digest('source-b', 'sha256')), 'rate_limited', 'the 21st failed attempt from that source is rate limited');
select is(intake.open_tracking(extensions.digest('trk_tr001_valid', 'sha256'), extensions.digest('source-b', 'sha256')), 'ok', 'a valid credential still opens from a limited source (shared connections never lock occupants out)');
select is(intake.open_tracking(extensions.digest('trk_tr001_wrong_x', 'sha256'), extensions.digest('source-c', 'sha256')), 'invalid', 'other sources are not affected');
reset role;

select is((select count(*)::int from intake.rate_limit_buckets
            where bucket_key in (select 'tracking_open:' || encode(extensions.digest(x, 'sha256'), 'hex') from unnest(array['source-a', 'source-b', 'source-c']) x)),
          3, 'failures are counted per source: one bucket for each of the three test sources');
select ok(not exists (select 1 from intake.rate_limit_buckets where bucket_key like '%trk\_%' escape '\'), 'rate-limit keys never contain a tracking credential');

select * from finish();
rollback;
