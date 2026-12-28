-- Occupant-facing tracking times (GEN-012 §2): intake.track carries the building's IANA time
-- zone and nothing else new; access stays with the intake gateway only.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into public.organizations (id, slug, name) values ('9e000000-0000-4000-8000-000000000000', 'tz-org', 'TZ Org (synthetic)');
insert into public.buildings (id, organization_id, name, timezone) values
  ('9e000000-0000-4000-8000-0000000000b1', '9e000000-0000-4000-8000-000000000000', 'TZ Kampala', 'Africa/Kampala'),
  ('9e000000-0000-4000-8000-0000000000b2', '9e000000-0000-4000-8000-000000000000', 'TZ London', 'Europe/London');
insert into public.floors (id, organization_id, building_id, label) values
  ('9e000000-0000-4000-8000-0000000000f1', '9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-0000000000b1', 'L1'),
  ('9e000000-0000-4000-8000-0000000000f2', '9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-0000000000b2', 'L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('9e000000-0000-4000-8000-0000000005a1', '9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-0000000000b1', '9e000000-0000-4000-8000-0000000000f1', 'Office K', 'office'),
  ('9e000000-0000-4000-8000-0000000005a2', '9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-0000000000b2', '9e000000-0000-4000-8000-0000000000f2', 'Office L', 'office');
insert into public.issue_categories (id, organization_id, key, label) values ('9e000000-0000-4000-8000-0000000000c1', '9e000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, created_at) values
  ('9e000000-0000-4000-8000-000000009101', '9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-0000000000b1', '9e000000-0000-4000-8000-0000000005a1', '9e000000-0000-4000-8000-0000000000c1', 'R-TZKAM2', 'staff', 'Kampala ticket (synthetic)', 'reported', '2026-12-11 22:22:00+00'),
  ('9e000000-0000-4000-8000-000000009102', '9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-0000000000b2', '9e000000-0000-4000-8000-0000000005a2', '9e000000-0000-4000-8000-0000000000c1', 'R-TZ7N2X', 'staff', 'London ticket (synthetic)', 'reported', '2026-07-01 12:00:00+00');
insert into public.tracking_tokens (organization_id, ticket_id, token_hash) values
  ('9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-000000009101', extensions.digest('trk_tz_kampala', 'sha256')),
  ('9e000000-0000-4000-8000-000000000000', '9e000000-0000-4000-8000-000000009102', extensions.digest('trk_tz_london', 'sha256'));

-- pgTAP lives in `extensions`; usage is granted inside this rolled-back transaction only.
grant usage on schema extensions to intake_gateway, anon, authenticated;

set local role intake_gateway;
select is((select time_zone from intake.track('\xc9cfccb386c3b1c9bf56a772a26469bd99e7c8eccadbda298aac957b62781d38'::bytea)), 'Africa/Kampala', 'tracking carries the building''s time zone');
select is((select time_zone from intake.track('\x85b4305301dc33647f6d0a5215713fce17a9d3d848bceafb1d584e71885cc110'::bytea)), 'Europe/London', 'each ticket gets its own building''s zone');
select is((select reported_at from intake.track('\xc9cfccb386c3b1c9bf56a772a26469bd99e7c8eccadbda298aac957b62781d38'::bytea)), '2026-12-11 22:22:00+00'::timestamptz, 'timestamps are returned unchanged (UTC instants)');
select is((select (reported_at at time zone time_zone)::date from intake.track('\xc9cfccb386c3b1c9bf56a772a26469bd99e7c8eccadbda298aac957b62781d38'::bytea)), date '2026-12-12', 'converted with the returned zone, 22:22 UTC is already the next day in Kampala');
select is((select count(*)::int from intake.track('\xa1fe1bfce17beb75e977484d12a7ce18847926f0d1dd1694df773538eb540096'::bytea)), 0, 'an unknown capability still returns nothing');
reset role;

-- The projection exposes exactly the previous columns plus time_zone — no organisation, tenant
-- or building identifiers.
select is(
  (select string_agg(p.parameter_name::text collate "C", ',' order by p.ordinal_position) from information_schema.parameters p
     join information_schema.routines r on r.specific_name = p.specific_name
    where r.routine_schema = 'intake' and r.routine_name = 'track' and p.parameter_mode = 'OUT'),
  'reference,location_label,category_label,status,closure_type,reported_at,reopen_pending,events,time_zone',
  'tracking returns only the public fields plus the time zone');

-- A building moved to another zone: the same instant is now presented in the new zone.
update public.buildings set timezone = 'Africa/Lagos' where id = '9e000000-0000-4000-8000-0000000000b1';
set local role intake_gateway;
select is((select time_zone from intake.track('\xc9cfccb386c3b1c9bf56a772a26469bd99e7c8eccadbda298aac957b62781d38'::bytea)), 'Africa/Lagos', 'a time-zone change on the building is reflected immediately');
reset role;

-- Access restrictions are unchanged.
set local role anon;
select throws_ok($$ select * from intake.track('\xc9cfccb386c3b1c9bf56a772a26469bd99e7c8eccadbda298aac957b62781d38'::bytea) $$, '42501', null, 'anonymous callers cannot track');
reset role;
set local role authenticated;
select throws_ok($$ select * from intake.track('\xc9cfccb386c3b1c9bf56a772a26469bd99e7c8eccadbda298aac957b62781d38'::bytea) $$, '42501', null, 'signed-in staff cannot call the guest tracking function');
reset role;

select * from finish();
rollback;
