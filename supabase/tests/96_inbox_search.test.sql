-- Inbox search function (GEN-010 §8): it bypasses RLS internally to use the trigram index, so
-- it must return EXACTLY what the row-security policy allows. Isolation and correctness checks.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email, aud, role) values
  ('c6100000-0000-4000-8000-000000000001', 's.adm@example.test', 'authenticated', 'authenticated'), ('c6100000-0000-4000-8000-000000000002', 's.bm1@example.test', 'authenticated', 'authenticated'),
  ('c6100000-0000-4000-8000-000000000003', 's.tech@example.test', 'authenticated', 'authenticated'), ('c6100000-0000-4000-8000-000000000004', 's.rep@example.test', 'authenticated', 'authenticated'),
  ('d6100000-0000-4000-8000-000000000001', 's.badm@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values ('c6000000-0000-4000-8000-000000000000', 'srch-a', 'Search A (synthetic)'), ('d6000000-0000-4000-8000-000000000000', 'srch-b', 'Search B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('c6000000-0000-4000-8000-0000000007a1', 'c6000000-0000-4000-8000-000000000000', 'Search Tenant');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('c6000000-0000-4000-8000-00000000e001', 'c6000000-0000-4000-8000-000000000000', 'c6100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('c6000000-0000-4000-8000-00000000e002', 'c6000000-0000-4000-8000-000000000000', 'c6100000-0000-4000-8000-000000000002', 'building_manager', null),
  ('c6000000-0000-4000-8000-00000000e003', 'c6000000-0000-4000-8000-000000000000', 'c6100000-0000-4000-8000-000000000003', 'technician', null),
  ('c6000000-0000-4000-8000-00000000e004', 'c6000000-0000-4000-8000-000000000000', 'c6100000-0000-4000-8000-000000000004', 'tenant_rep', 'c6000000-0000-4000-8000-0000000007a1'),
  ('d6000000-0000-4000-8000-00000000e001', 'd6000000-0000-4000-8000-000000000000', 'd6100000-0000-4000-8000-000000000001', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values ('c6000000-0000-4000-8000-0000000000b1', 'c6000000-0000-4000-8000-000000000000', 'North Tower'), ('c6000000-0000-4000-8000-0000000000b2', 'c6000000-0000-4000-8000-000000000000', 'South Tower'), ('d6000000-0000-4000-8000-0000000000b1', 'd6000000-0000-4000-8000-000000000000', 'North Tower');
insert into public.building_assignments (organization_id, membership_id, building_id) values ('c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-00000000e002', 'c6000000-0000-4000-8000-0000000000b1');
insert into public.floors (id, organization_id, building_id, label) values
  ('c6000000-0000-4000-8000-0000000000f1', 'c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b1', 'L1'), ('c6000000-0000-4000-8000-0000000000f2', 'c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b2', 'L1'), ('d6000000-0000-4000-8000-0000000000f1', 'd6000000-0000-4000-8000-000000000000', 'd6000000-0000-4000-8000-0000000000b1', 'L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('c6000000-0000-4000-8000-0000000005a1', 'c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b1', 'c6000000-0000-4000-8000-0000000000f1', 'Kitchen', 'kitchen'),
  ('c6000000-0000-4000-8000-0000000005a2', 'c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b2', 'c6000000-0000-4000-8000-0000000000f2', 'Kitchen', 'kitchen'),
  ('d6000000-0000-4000-8000-0000000005a1', 'd6000000-0000-4000-8000-000000000000', 'd6000000-0000-4000-8000-0000000000b1', 'd6000000-0000-4000-8000-0000000000f1', 'Kitchen', 'kitchen');
insert into public.issue_categories (id, organization_id, key, label) values ('c6000000-0000-4000-8000-0000000000c1', 'c6000000-0000-4000-8000-000000000000', 'plumb', 'Plumbing'), ('d6000000-0000-4000-8000-0000000000c1', 'd6000000-0000-4000-8000-000000000000', 'plumb', 'Plumbing');
insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description, status) values
  ('c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b1', 'c6000000-0000-4000-8000-0000000005a1', 'c6000000-0000-4000-8000-0000000000c1', 'R-SRCH01', 'staff', 'Leaking tap in kitchen', 'reported'),
  ('c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b1', 'c6000000-0000-4000-8000-0000000005a1', 'c6000000-0000-4000-8000-0000000000c1', 'R-SRCH02', 'staff', 'Leaking pipe, closed', 'closed'),
  ('c6000000-0000-4000-8000-000000000000', 'c6000000-0000-4000-8000-0000000000b2', 'c6000000-0000-4000-8000-0000000005a2', 'c6000000-0000-4000-8000-0000000000c1', 'R-SRCH03', 'staff', 'Leaking tap south', 'reported'),
  ('d6000000-0000-4000-8000-000000000000', 'd6000000-0000-4000-8000-0000000000b1', 'd6000000-0000-4000-8000-0000000005a1', 'd6000000-0000-4000-8000-0000000000c1', 'R-SRCH04', 'staff', 'Leaking tap other org', 'reported');

select is((select search_text from public.tickets where reference = 'R-SRCH01'), 'r-srch01 leaking tap in kitchen north tower l1 kitchen', 'search text is stored, lower-cased, with location');

set local role authenticated;
set local request.jwt.claims to '{"sub":"c6100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select string_agg(reference, ',' order by reference) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')), 'R-SRCH01,R-SRCH02,R-SRCH03', 'an org admin finds every building''s matches');
select is((select string_agg(reference, ',' order by reference) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'open')), 'R-SRCH01,R-SRCH03', 'the open filter excludes finished tickets');
select is((select string_agg(reference, ',' order by reference) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all', null, 'c6000000-0000-4000-8000-0000000000b2')), 'R-SRCH03', 'the building filter applies');
select is((select string_agg(reference, ',' order by reference) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'south tower', 'all')), 'R-SRCH03', 'location names are searchable');
select is((select count(*)::int from public.inbox_search('c6000000-0000-4000-8000-000000000000', '%', 'all')), 0, 'LIKE wildcards are neutralised');
select is((select count(*)::int from public.inbox_search('c6000000-0000-4000-8000-000000000000', '', 'all')), 0, 'an empty query returns nothing');
select is((select array_agg(id order by id) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')),
          (select array_agg(id order by id) from public.ticket_inbox where organization_id = 'c6000000-0000-4000-8000-000000000000' and search_text like '%leaking%'),
  'function results equal the RLS-protected view for the admin');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"c6100000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select string_agg(reference, ',' order by reference) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')), 'R-SRCH01,R-SRCH02', 'a building manager finds only their building''s tickets');
select is((select count(*)::int from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all', null, 'c6000000-0000-4000-8000-0000000000b2')), 0, 'asking for another building returns nothing');
select is((select array_agg(id order by id) from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')),
          (select array_agg(id order by id) from public.ticket_inbox where organization_id = 'c6000000-0000-4000-8000-000000000000' and search_text like '%leaking%'),
  'function results equal the RLS-protected view for the manager');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"c6100000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select count(*)::int from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')), 0, 'technicians get no search results');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"c6100000-0000-4000-8000-000000000004","role":"authenticated"}';
select is((select count(*)::int from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')), 0, 'tenant representatives get no search results');
reset role;
set local request.jwt.claims to '';
set local role authenticated;
set local request.jwt.claims to '{"sub":"d6100000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking', 'all')), 0, 'a forged organisation id returns nothing');
select is((select string_agg(reference, ',') from public.inbox_search('d6000000-0000-4000-8000-000000000000', 'leaking', 'all')), 'R-SRCH04', 'own organisation only');
reset role;
set local request.jwt.claims to '';
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select * from public.inbox_search('c6000000-0000-4000-8000-000000000000', 'leaking') $$, '42501', null, 'anonymous callers cannot search');
reset role;
set local request.jwt.claims to '';

update public.spaces set name = 'Pantry' where id = 'c6000000-0000-4000-8000-0000000005a1';
select ok((select search_text like '%pantry%' and search_text not like '%l1 kitchen%' from public.tickets where reference = 'R-SRCH01'), 'renaming a space refreshes search text');
update public.buildings set name = 'Main Tower' where id = 'c6000000-0000-4000-8000-0000000000b1';
select ok((select search_text like '%main tower%' from public.tickets where reference = 'R-SRCH01'), 'renaming a building refreshes search text');

select * from finish();
rollback;
