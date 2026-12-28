-- GEN-013C (2): sorting within inbox search. Self-contained fixture with chosen priorities and
-- timestamps (including ties, so the id tie-break is exercised). Each sort with a search term,
-- with filters, stable pagination, the default unchanged, whitelisting, and role restrictions
-- identical to pgTAP 96 (managers of other buildings, technicians, tenant reps, other orgs, anon).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('c9100000-0000-4000-8000-000000000001', 'so.adm@example.test', 'authenticated', 'authenticated'), ('c9100000-0000-4000-8000-000000000002', 'so.bm1@example.test', 'authenticated', 'authenticated'),
  ('c9100000-0000-4000-8000-000000000003', 'so.tech@example.test', 'authenticated', 'authenticated'), ('c9100000-0000-4000-8000-000000000004', 'so.rep@example.test', 'authenticated', 'authenticated'),
  ('c9100000-0000-4000-8000-000000000005', 'so.bm2@example.test', 'authenticated', 'authenticated'), ('d9100000-0000-4000-8000-000000000001', 'so.badm@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values ('c9000000-0000-4000-8000-000000000000', 'sort-a', 'Sort A (synthetic)'), ('d9000000-0000-4000-8000-000000000000', 'sort-b', 'Sort B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('c9000000-0000-4000-8000-0000000007a1', 'c9000000-0000-4000-8000-000000000000', 'Sort Tenant');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('c9000000-0000-4000-8000-00000000e001', 'c9000000-0000-4000-8000-000000000000', 'c9100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('c9000000-0000-4000-8000-00000000e002', 'c9000000-0000-4000-8000-000000000000', 'c9100000-0000-4000-8000-000000000002', 'building_manager', null),
  ('c9000000-0000-4000-8000-00000000e003', 'c9000000-0000-4000-8000-000000000000', 'c9100000-0000-4000-8000-000000000003', 'technician', null),
  ('c9000000-0000-4000-8000-00000000e004', 'c9000000-0000-4000-8000-000000000000', 'c9100000-0000-4000-8000-000000000004', 'tenant_rep', 'c9000000-0000-4000-8000-0000000007a1'),
  ('c9000000-0000-4000-8000-00000000e005', 'c9000000-0000-4000-8000-000000000000', 'c9100000-0000-4000-8000-000000000005', 'building_manager', null),
  ('d9000000-0000-4000-8000-00000000e001', 'd9000000-0000-4000-8000-000000000000', 'd9100000-0000-4000-8000-000000000001', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values ('c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-000000000000', 'East Wing'), ('c9000000-0000-4000-8000-0000000000b2', 'c9000000-0000-4000-8000-000000000000', 'West Wing'), ('d9000000-0000-4000-8000-0000000000b1', 'd9000000-0000-4000-8000-000000000000', 'East Wing');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-00000000e002', 'c9000000-0000-4000-8000-0000000000b1'),
  ('c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-00000000e005', 'c9000000-0000-4000-8000-0000000000b2');
insert into public.floors (id, organization_id, building_id, label) values
  ('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'L1'), ('c9000000-0000-4000-8000-0000000000f2', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b2', 'L1'), ('d9000000-0000-4000-8000-0000000000f1', 'd9000000-0000-4000-8000-000000000000', 'd9000000-0000-4000-8000-0000000000b1', 'L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('c9000000-0000-4000-8000-0000000005a1', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-0000000000f1', 'Plant room', 'other'),
  ('c9000000-0000-4000-8000-0000000005a2', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b2', 'c9000000-0000-4000-8000-0000000000f2', 'Plant room', 'other'),
  ('d9000000-0000-4000-8000-0000000005a1', 'd9000000-0000-4000-8000-000000000000', 'd9000000-0000-4000-8000-0000000000b1', 'd9000000-0000-4000-8000-0000000000f1', 'Plant room', 'other');
insert into public.issue_categories (id, organization_id, key, label) values ('c9000000-0000-4000-8000-0000000000c1', 'c9000000-0000-4000-8000-000000000000', 'heat', 'Heating'), ('d9000000-0000-4000-8000-0000000000c1', 'd9000000-0000-4000-8000-000000000000', 'heat', 'Heating');
-- base = 2026-12-01 12:00 UTC. Ties: S2/S4 share priority and activity; S3/S5 share created_at.
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status, priority, created_at, last_activity_at) values
  ('c9000000-0000-4000-8000-000000009001', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-0000000005a1', 'c9000000-0000-4000-8000-0000000000c1', 'R-SRT001', 'staff', 'Boiler noise', 'reported', 'low', '2026-11-26 12:00+00', '2026-12-01 11:00+00'),
  ('c9000000-0000-4000-8000-000000009002', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-0000000005a1', 'c9000000-0000-4000-8000-0000000000c1', 'R-SRT002', 'staff', 'Boiler leak', 'reported', 'urgent', '2026-11-27 12:00+00', '2026-12-01 09:00+00'),
  ('c9000000-0000-4000-8000-000000009003', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-0000000005a1', 'c9000000-0000-4000-8000-0000000000c1', 'R-SRT003', 'staff', 'Boiler pressure low', 'in_progress', 'high', '2026-11-30 12:00+00', '2026-12-01 10:00+00'),
  ('c9000000-0000-4000-8000-000000009004', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-0000000005a1', 'c9000000-0000-4000-8000-0000000000c1', 'R-SRT004', 'staff', 'Boiler off', 'reported', 'urgent', '2026-11-28 12:00+00', '2026-12-01 09:00+00'),
  ('c9000000-0000-4000-8000-000000009005', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b1', 'c9000000-0000-4000-8000-0000000005a1', 'c9000000-0000-4000-8000-0000000000c1', 'R-SRT005', 'staff', 'Boiler serviced', 'closed', 'normal', '2026-11-30 12:00+00', '2026-12-01 07:00+00'),
  ('c9000000-0000-4000-8000-000000009006', 'c9000000-0000-4000-8000-000000000000', 'c9000000-0000-4000-8000-0000000000b2', 'c9000000-0000-4000-8000-0000000005a2', 'c9000000-0000-4000-8000-0000000000c1', 'R-SRT006', 'staff', 'Boiler west', 'reported', 'urgent', '2026-12-01 12:00+00', '2026-12-01 12:00+00'),
  ('d9000000-0000-4000-8000-000000009001', 'd9000000-0000-4000-8000-000000000000', 'd9000000-0000-4000-8000-0000000000b1', 'd9000000-0000-4000-8000-0000000005a1', 'd9000000-0000-4000-8000-0000000000c1', 'R-SRT007', 'staff', 'Boiler other org', 'reported', 'urgent', '2026-12-01 12:00+00', '2026-12-01 12:00+00');

-- ===== Org admin: each sort, with a search term =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"c9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all')) x),
  'R-SRT006,R-SRT001,R-SRT003,R-SRT004,R-SRT002,R-SRT005', 'default order is latest activity, then id (today''s behaviour)');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'activity')) x),
  'R-SRT006,R-SRT001,R-SRT003,R-SRT004,R-SRT002,R-SRT005', 'activity: last activity desc, id desc');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => null)) x),
  'R-SRT006,R-SRT001,R-SRT003,R-SRT004,R-SRT002,R-SRT005', 'a null sort means activity');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'newest')) x),
  'R-SRT006,R-SRT005,R-SRT003,R-SRT004,R-SRT002,R-SRT001', 'newest: created desc, id desc (tie broken by id)');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'priority')) x),
  'R-SRT006,R-SRT004,R-SRT002,R-SRT003,R-SRT005,R-SRT001', 'priority: urgent first, then last activity, then id');
select throws_ok($$ select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'reference; drop table x') $$, 'TK005', null, 'a sort outside the whitelist is refused');
select throws_ok($$ select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'created_at') $$, 'TK005', null, 'column names are not sorts');

-- With filters.
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', null, null, 'urgent', p_sort => 'newest')) x),
  'R-SRT006,R-SRT004,R-SRT002', 'newest with a priority filter');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'open', null, 'c9000000-0000-4000-8000-0000000000b1', p_sort => 'priority')) x),
  'R-SRT004,R-SRT002,R-SRT003,R-SRT001', 'priority with open-status and building filters');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', 'heat', null, null, 'none', p_sort => 'newest')) x),
  'R-SRT006,R-SRT005,R-SRT003,R-SRT004,R-SRT002,R-SRT001', 'newest with category and unassigned filters');

-- Pagination: pages of 2 concatenate to the full order, for every sort.
select is((select string_agg(r, ',' order by o, n) from (
            select o, r, n from (values (0), (2), (4)) p(o),
              lateral (select reference r, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_offset => o, p_limit => 2, p_sort => 'activity')) s) x),
  'R-SRT006,R-SRT001,R-SRT003,R-SRT004,R-SRT002,R-SRT005', 'activity pages are stable and complete');
select is((select string_agg(r, ',' order by o, n) from (
            select o, r, n from (values (0), (2), (4)) p(o),
              lateral (select reference r, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_offset => o, p_limit => 2, p_sort => 'newest')) s) x),
  'R-SRT006,R-SRT005,R-SRT003,R-SRT004,R-SRT002,R-SRT001', 'newest pages are stable and complete');
select is((select string_agg(r, ',' order by o, n) from (
            select o, r, n from (values (0), (2), (4)) p(o),
              lateral (select reference r, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_offset => o, p_limit => 2, p_sort => 'priority')) s) x),
  'R-SRT006,R-SRT004,R-SRT002,R-SRT003,R-SRT005,R-SRT001', 'priority pages are stable and complete');
select is((select count(*)::int from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_offset => 6, p_limit => 2, p_sort => 'priority')), 0, 'past the end is empty');
reset role;
set local request.jwt.claims to '';

-- ===== Building manager: same sorts, own building only =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"c9100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'activity')) x),
  'R-SRT001,R-SRT003,R-SRT004,R-SRT002,R-SRT005', 'manager, activity: own building only');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'newest')) x),
  'R-SRT005,R-SRT003,R-SRT004,R-SRT002,R-SRT001', 'manager, newest: own building only');
select is((select string_agg(reference, ',' order by n) from (select reference, row_number() over () n from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'priority')) x),
  'R-SRT004,R-SRT002,R-SRT003,R-SRT005,R-SRT001', 'manager, priority: own building only');
select is((select count(*)::int from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', null, 'c9000000-0000-4000-8000-0000000000b2', p_sort => 'priority')), 0, 'asking for another building returns nothing whatever the sort');
select is((select array_agg(id order by id) from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'priority')),
          (select array_agg(id order by id) from public.ticket_inbox where organization_id = 'c9000000-0000-4000-8000-000000000000' and search_text like '%boiler%'),
  'sorted results equal the RLS-protected view for the manager');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"c9100000-0000-4000-8000-000000000005","role":"authenticated"}';
select is((select string_agg(reference, ',') from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'newest')), 'R-SRT006', 'the other building''s manager sees only their own building');
reset role;
set local request.jwt.claims to '';

-- ===== Roles without inbox access: nothing, for every sort =====
set local role authenticated;
set local request.jwt.claims to '{"sub":"c9100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from (select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'activity')
                                      union all select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'newest')
                                      union all select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'priority')) x), 0, 'technicians get no results with any sort');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"c9100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from (select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'activity')
                                      union all select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'newest')
                                      union all select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'priority')) x), 0, 'tenant representatives get no results with any sort');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"d9100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'priority')), 0, 'a forged organisation id returns nothing');
select is((select string_agg(reference, ',') from public.inbox_search('d9000000-0000-4000-8000-000000000000', 'boiler', 'all', p_sort => 'newest')), 'R-SRT007', 'own organisation only');
reset role;
set local request.jwt.claims to '';
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select * from public.inbox_search('c9000000-0000-4000-8000-000000000000', 'boiler', p_sort => 'newest') $$, '42501', null, 'anonymous callers cannot search');
reset role;
set local request.jwt.claims to '';

-- ===== Grants and hardening of the recreated functions =====
select ok(has_function_privilege('authenticated', 'public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text)', 'EXECUTE')
          and has_function_privilege('authenticated', 'private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text)', 'EXECUTE'), 'authenticated keeps EXECUTE');
select ok(not has_function_privilege('anon', 'public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text)', 'EXECUTE')
          and not has_function_privilege('anon', 'private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text)', 'EXECUTE'), 'anon has no EXECUTE');
select is((select count(*)::int from pg_proc where proname = 'inbox_search'), 2, 'no stale overload of inbox_search remains');
select ok((select not prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname = 'inbox_search')
          and (select prosecdef from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and proname = 'inbox_search'),
  'public wrapper is SECURITY INVOKER; the private function is the definer');

select * from finish();
rollback;
