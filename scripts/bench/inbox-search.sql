-- Inbox benchmark (GEN-010 §8, GEN-013C, GEN-014). LOCAL ONLY. Everything runs in ONE transaction
-- that is rolled back: 20,000 synthetic tickets in one organisation (5 buildings × 20 spaces), an
-- active assignment on every assigned/in-progress ticket (6,667, as in real use), and one user per
-- role. Queries run AS signed-in users so row-level security is part of every plan.
--   PGPASSWORD=postgres psql -X -h 127.0.0.1 -p 54322 -U postgres -d postgres -f scripts/bench/inbox-search.sql
--
-- Comparability (GEN-014):
--  * ANALYZE updates pg_class.reltuples/relpages IN PLACE, so it survives the rollback: a run's
--    plans depend on what earlier runs (or autovacuum) left behind. Every table the inbox reads is
--    therefore analyzed below (as autovacuum would in real use), so each run plans from the same
--    statistics. Right after `pnpm db:reset` only tickets had statistics in the old script, which
--    produced the ~0.6–0.9 s default page reported in GEN-013C.
--  * Rolled-back inserts leave dead rows until autovacuum; the tickets heap grows between runs.
--  * "run 1" of the default page is the first execution in the session (plan and catalogue caches
--    cold). The data pages were just written, so they are always in shared buffers: there is no
--    true cold-disk measurement on this machine.
--  * The last section restores the ORIGINAL row-security predicates inside this transaction and
--    repeats the key queries, for a before/after on identical data.
\set ON_ERROR_STOP on
\pset pager off
\timing on
begin;
insert into auth.users (id, email, aud, role) values
  ('a9000000-0000-4000-8000-000000000001', 'bench.admin@example.test', 'authenticated', 'authenticated'),
  ('a9000000-0000-4000-8000-000000000002', 'bench.bm@example.test', 'authenticated', 'authenticated'),
  ('a9000000-0000-4000-8000-000000000003', 'bench.tech@example.test', 'authenticated', 'authenticated'),
  ('a9000000-0000-4000-8000-000000000004', 'bench.rep@example.test', 'authenticated', 'authenticated'),
  ('a9000000-0000-4000-8000-000000000005', 'bench.other@example.test', 'authenticated', 'authenticated');
insert into public.organizations (id, slug, name) values
  ('a9000000-0000-4000-8000-000000000000', 'bench-org', 'Bench Org (synthetic)'),
  ('a9000000-0000-4000-8000-0000000000ff', 'bench-other', 'Bench Other Org (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('a9000000-0000-4000-8000-0000000000c1', 'a9000000-0000-4000-8000-000000000000', 'Bench Tenant (synthetic)');
-- Roles: org admin; building manager of building 1 only (of 5); technician; tenant rep; admin of another organisation.
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('a9000000-0000-4000-8000-0000000000e1', 'a9000000-0000-4000-8000-000000000000', 'a9000000-0000-4000-8000-000000000001', 'org_admin', null),
  ('a9000000-0000-4000-8000-0000000000e2', 'a9000000-0000-4000-8000-000000000000', 'a9000000-0000-4000-8000-000000000002', 'building_manager', null),
  ('a9000000-0000-4000-8000-0000000000e3', 'a9000000-0000-4000-8000-000000000000', 'a9000000-0000-4000-8000-000000000003', 'technician', null),
  ('a9000000-0000-4000-8000-0000000000e4', 'a9000000-0000-4000-8000-000000000000', 'a9000000-0000-4000-8000-000000000004', 'tenant_rep', 'a9000000-0000-4000-8000-0000000000c1'),
  ('a9000000-0000-4000-8000-0000000000e5', 'a9000000-0000-4000-8000-0000000000ff', 'a9000000-0000-4000-8000-000000000005', 'org_admin', null);
insert into public.buildings (id, organization_id, name) select ('a9000000-0000-4000-8000-0000000000b' || g)::uuid, 'a9000000-0000-4000-8000-000000000000', 'Bench Building ' || g from generate_series(1, 5) g;
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('a9000000-0000-4000-8000-000000000000', 'a9000000-0000-4000-8000-0000000000e2', 'a9000000-0000-4000-8000-0000000000b1');
insert into public.floors (organization_id, building_id, label) select 'a9000000-0000-4000-8000-000000000000', b.id, 'Level 1' from public.buildings b where b.organization_id = 'a9000000-0000-4000-8000-000000000000';
insert into public.spaces (organization_id, building_id, floor_id, name, kind) select f.organization_id, f.building_id, f.id, 'Room ' || g, 'office' from public.floors f, generate_series(1, 20) g where f.organization_id = 'a9000000-0000-4000-8000-000000000000';
insert into public.issue_categories (organization_id, key, label) values ('a9000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
alter table public.ticket_events disable trigger ticket_events_notify;
\echo === write cost: insert 20,000 tickets
insert into public.tickets (organization_id, building_id, space_id, category_id, reference, source, description, status, created_at, last_activity_at)
select s.organization_id, s.building_id, s.id, (select id from public.issue_categories where organization_id = s.organization_id and key = 'hvac'),
       'R-' || upper(lpad(to_hex(n), 6, '0')), 'staff', 'Synthetic fault number ' || n || case when n % 500 = 0 then ' water leak' else '' end,
       (array['reported','acknowledged','assigned','in_progress','resolved','closed']::public.ticket_status[])[1 + n % 6],
       now() - (n || ' minutes')::interval, now() - (n || ' minutes')::interval
from (select n, (select array_agg(id order by id) from public.spaces where organization_id = 'a9000000-0000-4000-8000-000000000000') sp from generate_series(1, 20000) n) x
cross join lateral (select * from public.spaces where id = x.sp[1 + n % 100]) s;
-- GEN-013C: varied priorities so the priority sort is exercised (after the timed insert).
update public.tickets set priority = (array['low','normal','high','urgent']::public.ticket_priority[])[1 + abs(hashtext(reference)) % 4]
 where organization_id = 'a9000000-0000-4000-8000-000000000000';
-- GEN-014: personnel and an active assignment on every assigned/in-progress ticket (1 in 100 to the technician).
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name) values
  ('a9000000-0000-4000-8000-0000000000d0', 'a9000000-0000-4000-8000-000000000000', 'staff', 'a9000000-0000-4000-8000-0000000000e3', 'Bench Technician');
insert into public.maintenance_personnel (id, organization_id, kind, display_name)
select ('a9000000-0000-4000-8000-0000000000d' || g)::uuid, 'a9000000-0000-4000-8000-000000000000', 'contractor', 'Bench Contractor ' || g from generate_series(1, 4) g;
insert into public.personnel_building_scopes (organization_id, personnel_id, building_id)
select p.organization_id, p.id, b.id from public.maintenance_personnel p join public.buildings b on b.organization_id = p.organization_id
 where p.organization_id = 'a9000000-0000-4000-8000-000000000000';
insert into public.ticket_assignments (organization_id, ticket_id, personnel_id, assigned_by)
select t.organization_id, t.id,
       case when row_number() over (order by t.id) % 100 = 0 then 'a9000000-0000-4000-8000-0000000000d0'::uuid
            else ('a9000000-0000-4000-8000-0000000000d' || (1 + (row_number() over (order by t.id)) % 4))::uuid end,
       'a9000000-0000-4000-8000-000000000001'
  from public.tickets t where t.organization_id = 'a9000000-0000-4000-8000-000000000000' and t.status in ('assigned', 'in_progress');
-- Guest intake fixture: default categories and one printed location code on building 1.
select private.install_default_categories('a9000000-0000-4000-8000-000000000000');
-- Two printed location codes on building 1 (intake rate-limits per location; one per batch below).
insert into public.location_tokens (organization_id, building_id, space_id, token_hash)
select organization_id, building_id, id, extensions.digest('loc_bench_room_' || row_number() over (order by id), 'sha256') from public.spaces
 where building_id = 'a9000000-0000-4000-8000-0000000000b1' order by id limit 2;
-- Representative statistics for every table the inbox reads (see the header).
analyze public.tickets; analyze public.ticket_assignments; analyze public.maintenance_personnel;
analyze public.buildings; analyze public.floors; analyze public.spaces; analyze public.issue_categories;
analyze public.organization_memberships; analyze public.building_assignments;
\echo === index sizes
select indexrelid::regclass as index, pg_size_pretty(pg_relation_size(indexrelid)) as size from pg_index where indrelid = 'public.tickets'::regclass order by 1;
\echo === planner statistics in use
select relname, relpages, reltuples from pg_class where relname in ('tickets', 'ticket_assignments', 'buildings', 'floors', 'spaces', 'maintenance_personnel') order by 1;

-- ===========================================================================
-- Default inbox (ticket_inbox view, no text search), per role.
-- D1 default page · D2 page 2 · D3 newest · D4 priority · D5 building + priority filter ·
-- D6 unassigned · D7 all statuses · C1 the home page's open count (cannot stop early).
-- ===========================================================================
\set O '''a9000000-0000-4000-8000-000000000000'''
\set OPEN 'status not in (''resolved'',''closed'',''cancelled'')'
\set COLS 'id, reference, status, priority, description, building_id, building_name, floor_label, space_name, category_key, category_label, assignee_name, created_at, last_activity_at'
\set E 'explain (analyze, buffers, costs off, summary on)'
set local role authenticated;

\echo ##### ORG ADMIN (all 5 buildings)
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000001","role":"authenticated"}';
\echo === ADMIN D1 default page, run 1 (first in session)
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === ADMIN D1 default page, run 2
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === ADMIN D1 default page, run 3
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === ADMIN D2 page 2
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc offset 26 limit 26;
\echo === ADMIN D3 sort newest
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by created_at desc, id desc limit 26;
\echo === ADMIN D4 sort priority
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by priority desc, last_activity_at desc, id desc limit 26;
\echo === ADMIN D5 filter building 2 + urgent
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN and building_id = 'a9000000-0000-4000-8000-0000000000b2' and priority = 'urgent' order by last_activity_at desc, id desc limit 26;
\echo === ADMIN D6 filter unassigned
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN and assignee_personnel_id is null order by last_activity_at desc, id desc limit 26;
\echo === ADMIN D7 all statuses
:E select :COLS from public.ticket_inbox where organization_id = :O order by last_activity_at desc, id desc limit 26;
\echo === ADMIN C1 home count (open)
:E select count(*) from public.ticket_inbox where organization_id = :O and :OPEN;

\echo ##### BUILDING MANAGER (building 1 of 5)
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}';
\echo === BM D1 default page, run 1
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === BM D1 default page, run 2
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === BM D2 page 2
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc offset 26 limit 26;
\echo === BM D3 sort newest
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by created_at desc, id desc limit 26;
\echo === BM D4 sort priority
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by priority desc, last_activity_at desc, id desc limit 26;
\echo === BM D6 filter unassigned
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN and assignee_personnel_id is null order by last_activity_at desc, id desc limit 26;
\echo === BM C1 home count (open)
:E select count(*) from public.ticket_inbox where organization_id = :O and :OPEN;
\echo === BM visibility check (must be building 1 only)
select count(*) as visible_open, count(*) filter (where building_id <> 'a9000000-0000-4000-8000-0000000000b1') as outside_building_1
  from public.ticket_inbox where organization_id = :O and :OPEN;

\echo ##### TECHNICIAN (no building access; the view is empty for technicians, unchanged)
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}';
\echo === TECH D1 default page, run 1
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === TECH D1 default page, run 2
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === TECH C1 count (open)
:E select count(*) from public.ticket_inbox where organization_id = :O and :OPEN;

\echo ##### TENANT REP and OTHER-ORGANISATION ADMIN (must see nothing)
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000004","role":"authenticated"}';
\echo === REP D1 default page
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
select count(*) as rep_visible from public.ticket_inbox where organization_id = :O;
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000005","role":"authenticated"}';
\echo === OTHER D1 default page
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
select count(*) as other_org_visible from public.ticket_inbox where organization_id = :O;

-- ===========================================================================
-- Text search (org admin): the view path (Q, kept for history) and inbox_search (F, S).
-- ===========================================================================
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000001","role":"authenticated"}';
\echo === Q2 view: search "water leak" (all statuses)
:E select id from public.ticket_inbox where organization_id = :O and search_text like '%water leak%' order by last_activity_at desc, id desc limit 26;
\echo === Q3 view: search "number 1234" + open statuses
:E select id from public.ticket_inbox where organization_id = :O and :OPEN and search_text like '%number 1234%' order by last_activity_at desc, id desc limit 26;
\echo === Q4 view: search "room 7" in one building, page 2
:E select id from public.ticket_inbox where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b2' and search_text like '%room 7%' order by last_activity_at desc, id desc offset 25 limit 26;
\echo === Q5 view: search with no match
:E select id from public.ticket_inbox where organization_id = :O and search_text like '%zzqx no such thing%' order by last_activity_at desc, id desc limit 26;
\echo === F2 search "water leak" via inbox_search (index path)
:E select * from public.inbox_search(:O, 'water leak', 'all');
\echo === F3 search "number 1234" + open statuses via inbox_search
:E select * from public.inbox_search(:O, 'number 1234', 'open');
\echo === F4 search "room 7" in one building, page 2, via inbox_search
:E select * from public.inbox_search(:O, 'room 7', 'all', null, 'a9000000-0000-4000-8000-0000000000b2', null, null, 25, 26);
\echo === F5 search with no match via inbox_search
:E select * from public.inbox_search(:O, 'zzqx no such thing', 'all');
\echo === S1-S3 (GEN-013C) search "number 12" (~111 matches) per sort: activity, newest, priority
:E select * from public.inbox_search(:O, 'number 12', 'all', p_sort => 'activity');
:E select * from public.inbox_search(:O, 'number 12', 'all', p_sort => 'newest');
:E select * from public.inbox_search(:O, 'number 12', 'all', p_sort => 'priority');
\echo === S4-S6 broad search "synthetic" (all 20,000 match), page 2, per sort (worst case for the sort step)
:E select * from public.inbox_search(:O, 'synthetic', 'all', null, null, null, null, 25, 26, 'activity');
:E select * from public.inbox_search(:O, 'synthetic', 'all', null, null, null, null, 25, 26, 'newest');
:E select * from public.inbox_search(:O, 'synthetic', 'all', null, null, null, null, 25, 26, 'priority');
\echo === S7-S9 search "water leak" + open statuses per sort
:E select * from public.inbox_search(:O, 'water leak', 'open', p_sort => 'activity');
:E select * from public.inbox_search(:O, 'water leak', 'open', p_sort => 'newest');
:E select * from public.inbox_search(:O, 'water leak', 'open', p_sort => 'priority');
\echo === F6 search "number 12" + building 2 + urgent + unassigned via inbox_search (filters)
:E select * from public.inbox_search(:O, 'number 12', 'open', 'hvac', 'a9000000-0000-4000-8000-0000000000b2', 'urgent', 'none');

-- ===========================================================================
-- Write paths (GEN-014 §5): operations as the building manager, intake as the gateway.
-- Each W statement performs the operation for the stated number of tickets.
-- ===========================================================================
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}';
\echo === W1 acknowledge 50 reported tickets (building 1)
:E select count(*) from (select public.ticket_acknowledge(id) from (select id from public.tickets where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b1' and status = 'reported' order by id limit 50) x) y;
\echo === W2 assign 50 acknowledged tickets (building 1)
:E select count(*) from (select public.ticket_assign(id, 'a9000000-0000-4000-8000-0000000000d1') from (select id from public.tickets where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b1' and status = 'acknowledged' order by id limit 50) x) y;
\echo === W3 incident: create with 20 reported tickets, publish an update, acknowledge the linked reports
create temporary table bench_incident (id uuid) on commit drop;
grant select, insert on bench_incident to authenticated;
:E insert into bench_incident select public.incident_create('a9000000-0000-4000-8000-0000000000b1', 'Bench cooling outage', null,
  array(select id from public.tickets where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b1' and status = 'reported' order by id limit 20));
:E select public.incident_publish_update((select id from bench_incident), 'Engineers are on site (synthetic).', 'a9000000-0000-4000-8000-00000000aa01');
:E select count(*) from public.incident_acknowledge((select id from bench_incident),
  array(select ticket_id from public.incident_tickets where incident_id = (select id from bench_incident)), 'a9000000-0000-4000-8000-00000000aa02');
reset role;
\echo === W4 guest intake: 20 submissions through the intake gateway (no photos)
-- Hashes are computed by the owner first (the gateway has no access to the extensions schema;
-- the web server hashes tokens before calling intake).
create temporary table bench_intake on commit drop as
select g, extensions.digest('loc_bench_room_' || case when g <= 20 then 1 else 2 end, 'sha256') as loc, extensions.digest('trk_bench_' || g, 'sha256') as trk,
       ('a9000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid as idem, extensions.digest('src_bench_' || g, 'sha256') as src
  from generate_series(1, 40) g;
grant select on bench_intake to intake_gateway;
set local role intake_gateway;
:E select count(*) from (select intake.submit_report(loc, trk, idem, src, 'air_conditioning', 'Bench guest report ' || g) from bench_intake where g <= 20) x;
reset role;

-- ===========================================================================
-- BEFORE (for comparison): the ORIGINAL row-security predicates, restored inside this
-- transaction only (migration 20261213120000 is undone by the rollback below).
-- ===========================================================================
alter policy tickets_select on public.tickets using (private.can_access_building(organization_id, building_id));
alter policy buildings_select on public.buildings using (private.can_access_building(organization_id, id) or (select private.has_support_grant(organization_id)));
alter policy floors_select on public.floors using (private.can_access_building(organization_id, building_id) or (select private.has_support_grant(organization_id)));
alter policy spaces_select on public.spaces using (private.can_access_building(organization_id, building_id) or (select private.has_support_grant(organization_id)));
alter policy assignments_select on public.ticket_assignments using (
  exists (select 1 from public.tickets t where t.id = ticket_id and t.organization_id = ticket_assignments.organization_id
          and private.can_access_building(t.organization_id, t.building_id))
  or personnel_id = (select private.my_personnel_id(organization_id)));
alter policy personnel_select on public.maintenance_personnel using (
  (select private.is_org_member(organization_id, array['org_admin', 'building_manager']::public.membership_role[]))
  or id = (select private.my_personnel_id(organization_id)));
set local role authenticated;
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000001","role":"authenticated"}';
\echo === BEFORE ADMIN D1 default page
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === BEFORE ADMIN D3 sort newest
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by created_at desc, id desc limit 26;
\echo === BEFORE ADMIN D6 filter unassigned
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN and assignee_personnel_id is null order by last_activity_at desc, id desc limit 26;
\echo === BEFORE ADMIN C1 home count (open)
:E select count(*) from public.ticket_inbox where organization_id = :O and :OPEN;
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}';
\echo === BEFORE BM D1 default page
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
\echo === BEFORE BM C1 home count (open)
:E select count(*) from public.ticket_inbox where organization_id = :O and :OPEN;
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000003","role":"authenticated"}';
\echo === BEFORE TECH D1 default page
:E select :COLS from public.ticket_inbox where organization_id = :O and :OPEN order by last_activity_at desc, id desc limit 26;
set local request.jwt.claims to '{"sub":"a9000000-0000-4000-8000-000000000002","role":"authenticated"}';
\echo === BEFORE W1 acknowledge 50 reported tickets (building 1)
:E select count(*) from (select public.ticket_acknowledge(id) from (select id from public.tickets where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b1' and status = 'reported' order by id limit 50) x) y;
\echo === BEFORE W2 assign 50 acknowledged tickets (building 1)
:E select count(*) from (select public.ticket_assign(id, 'a9000000-0000-4000-8000-0000000000d1') from (select id from public.tickets where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b1' and status = 'acknowledged' order by id limit 50) x) y;
\echo === BEFORE W3 incident: create with 20, publish, acknowledge
delete from bench_incident;
:E insert into bench_incident select public.incident_create('a9000000-0000-4000-8000-0000000000b1', 'Bench cooling outage 2', null,
  array(select id from public.tickets where organization_id = :O and building_id = 'a9000000-0000-4000-8000-0000000000b1' and status = 'reported'
          and not exists (select 1 from public.incident_tickets l where l.ticket_id = tickets.id) order by id limit 20));
:E select public.incident_publish_update((select id from bench_incident), 'Engineers are on site (synthetic).', 'a9000000-0000-4000-8000-00000000ab01');
:E select count(*) from public.incident_acknowledge((select id from bench_incident),
  array(select ticket_id from public.incident_tickets where incident_id = (select id from bench_incident)), 'a9000000-0000-4000-8000-00000000ab02');
reset role;
\echo === BEFORE W4 guest intake: 20 submissions
set local role intake_gateway;
:E select count(*) from (select intake.submit_report(loc, trk, idem, src, 'air_conditioning', 'Bench guest report ' || g) from bench_intake where g > 20) x;
reset role;

\echo === F-sql: the statement inside inbox_search (as owner), to show the index plan
:E select t.id from public.tickets t where t.organization_id = :O and t.search_text like '%water leak%' order by t.last_activity_at desc limit 26;
rollback;
