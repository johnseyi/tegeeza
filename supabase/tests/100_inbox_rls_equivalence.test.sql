-- GEN-014: permission equivalence for the planner-friendly row-security predicates
-- (migration 20261213120000). For every role in a self-contained fixture, the rows each user sees
-- through the NEW policies (as the real restricted `authenticated` role) must be exactly the rows
-- the ORIGINAL predicates allow (evaluated by the test owner, which bypasses RLS, with the same
-- user's claims, using the unchanged helpers can_access_building / is_org_member /
-- has_support_grant / my_assigned_ticket_ids / my_personnel_id).
-- Tables: tickets, buildings, floors, spaces, ticket_assignments, maintenance_personnel, and the
-- ticket_inbox view as a whole (its joined columns included).
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- ===== Fixture =====
-- Org A: buildings A1, A2, A3.  Org B: building B1.
-- Users: admin (A), bm1 (manager of A1 only), bm_susp (suspended manager of A2), multi (admin of B
-- AND manager of A3), tech (technician of A: active assignment on an A3 ticket, ended one on an
-- A1 ticket), rep (tenant rep of A), badmin (admin of B), outsider (no membership), staff (platform
-- staff with a valid support grant for A), staff_nogrant (platform staff, no grant).
insert into auth.users (id, email, aud, role) values
  ('ae100000-0000-4000-8000-000000000001', 'eq.admin@example.test', 'authenticated', 'authenticated'),
  ('ae100000-0000-4000-8000-000000000002', 'eq.bm1@example.test', 'authenticated', 'authenticated'),
  ('ae100000-0000-4000-8000-000000000003', 'eq.bmsusp@example.test', 'authenticated', 'authenticated'),
  ('ae100000-0000-4000-8000-000000000004', 'eq.multi@example.test', 'authenticated', 'authenticated'),
  ('ae100000-0000-4000-8000-000000000005', 'eq.tech@example.test', 'authenticated', 'authenticated'),
  ('ae100000-0000-4000-8000-000000000006', 'eq.rep@example.test', 'authenticated', 'authenticated'),
  ('be100000-0000-4000-8000-000000000001', 'eq.badmin@example.test', 'authenticated', 'authenticated'),
  ('ce100000-0000-4000-8000-000000000001', 'eq.outsider@example.test', 'authenticated', 'authenticated'),
  ('de100000-0000-4000-8000-000000000001', 'eq.staff@example.test', 'authenticated', 'authenticated'),
  ('de100000-0000-4000-8000-000000000002', 'eq.staffnogrant@example.test', 'authenticated', 'authenticated');
insert into private.platform_staff (user_id) values ('de100000-0000-4000-8000-000000000001'), ('de100000-0000-4000-8000-000000000002');
insert into public.organizations (id, slug, name) values
  ('ae000000-0000-4000-8000-000000000000', 'eq-org-a', 'EQ A (synthetic)'), ('be000000-0000-4000-8000-000000000000', 'eq-org-b', 'EQ B (synthetic)');
insert into public.tenant_companies (id, organization_id, name) values ('ae000000-0000-4000-8000-0000000007a1', 'ae000000-0000-4000-8000-000000000000', 'EQ Tenant (synthetic)');
insert into public.organization_memberships (id, organization_id, user_id, role, tenant_company_id) values
  ('ae000000-0000-4000-8000-00000000e001', 'ae000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('ae000000-0000-4000-8000-00000000e002', 'ae000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000002', 'building_manager', null),
  ('ae000000-0000-4000-8000-00000000e003', 'ae000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000003', 'building_manager', null),
  ('ae000000-0000-4000-8000-00000000e004', 'ae000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000004', 'building_manager', null),
  ('ae000000-0000-4000-8000-00000000e005', 'ae000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000005', 'technician', null),
  ('ae000000-0000-4000-8000-00000000e006', 'ae000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000006', 'tenant_rep', 'ae000000-0000-4000-8000-0000000007a1'),
  ('be000000-0000-4000-8000-00000000e001', 'be000000-0000-4000-8000-000000000000', 'be100000-0000-4000-8000-000000000001', 'org_admin', null),
  ('be000000-0000-4000-8000-00000000e004', 'be000000-0000-4000-8000-000000000000', 'ae100000-0000-4000-8000-000000000004', 'org_admin', null);
insert into public.buildings (id, organization_id, name) values
  ('ae000000-0000-4000-8000-0000000000b1', 'ae000000-0000-4000-8000-000000000000', 'EQ A1'),
  ('ae000000-0000-4000-8000-0000000000b2', 'ae000000-0000-4000-8000-000000000000', 'EQ A2'),
  ('ae000000-0000-4000-8000-0000000000b3', 'ae000000-0000-4000-8000-000000000000', 'EQ A3'),
  ('be000000-0000-4000-8000-0000000000b1', 'be000000-0000-4000-8000-000000000000', 'EQ B1');
insert into public.building_assignments (organization_id, membership_id, building_id) values
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-00000000e002', 'ae000000-0000-4000-8000-0000000000b1'),
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-00000000e003', 'ae000000-0000-4000-8000-0000000000b2'),
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-00000000e004', 'ae000000-0000-4000-8000-0000000000b3');
update public.organization_memberships set status = 'suspended' where id = 'ae000000-0000-4000-8000-00000000e003';
insert into public.floors (id, organization_id, building_id, label)
select ('ae000000-0000-4000-8000-0000000000f' || g)::uuid, 'ae000000-0000-4000-8000-000000000000', ('ae000000-0000-4000-8000-0000000000b' || g)::uuid, 'EQ A' || g || ' L1' from generate_series(1, 3) g;
insert into public.floors (id, organization_id, building_id, label) values ('be000000-0000-4000-8000-0000000000f1', 'be000000-0000-4000-8000-000000000000', 'be000000-0000-4000-8000-0000000000b1', 'EQ B1 L1');
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind)
select ('ae000000-0000-4000-8000-0000000005a' || g)::uuid, 'ae000000-0000-4000-8000-000000000000', ('ae000000-0000-4000-8000-0000000000b' || g)::uuid, ('ae000000-0000-4000-8000-0000000000f' || g)::uuid, 'EQ A' || g || ' Room', 'office' from generate_series(1, 3) g;
insert into public.spaces (id, organization_id, building_id, floor_id, name, kind) values
  ('be000000-0000-4000-8000-0000000005b1', 'be000000-0000-4000-8000-000000000000', 'be000000-0000-4000-8000-0000000000b1', 'be000000-0000-4000-8000-0000000000f1', 'EQ B1 Room', 'office');
insert into public.issue_categories (id, organization_id, key, label) values
  ('ae000000-0000-4000-8000-0000000000c1', 'ae000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning'),
  ('be000000-0000-4000-8000-0000000000c1', 'be000000-0000-4000-8000-000000000000', 'hvac', 'Air conditioning');
-- Three tickets per org-A building (one finished), two in B1.
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status)
select ('ae000000-0000-4000-8000-0000000091' || g || n)::uuid, 'ae000000-0000-4000-8000-000000000000', ('ae000000-0000-4000-8000-0000000000b' || g)::uuid,
       ('ae000000-0000-4000-8000-0000000005a' || g)::uuid, 'ae000000-0000-4000-8000-0000000000c1', 'R-EQA' || g || 'N' || n, 'staff', 'EQ ticket (synthetic)',
       (array['reported', 'assigned', 'resolved']::public.ticket_status[])[n]
  from generate_series(1, 3) g, generate_series(1, 3) n;
insert into public.tickets (id, organization_id, building_id, space_id, category_id, reference, source, description, status) values
  ('be000000-0000-4000-8000-000000009111', 'be000000-0000-4000-8000-000000000000', 'be000000-0000-4000-8000-0000000000b1', 'be000000-0000-4000-8000-0000000005b1', 'be000000-0000-4000-8000-0000000000c1', 'R-EQB1N1', 'staff', 'EQ B ticket (synthetic)', 'reported'),
  ('be000000-0000-4000-8000-000000009112', 'be000000-0000-4000-8000-000000000000', 'be000000-0000-4000-8000-0000000000b1', 'be000000-0000-4000-8000-0000000005b1', 'be000000-0000-4000-8000-0000000000c1', 'R-EQB1N2', 'staff', 'EQ B ticket (synthetic)', 'assigned');
insert into public.maintenance_personnel (id, organization_id, kind, membership_id, display_name) values
  ('ae000000-0000-4000-8000-0000000000d1', 'ae000000-0000-4000-8000-000000000000', 'staff', 'ae000000-0000-4000-8000-00000000e005', 'EQ Tech'),
  ('ae000000-0000-4000-8000-0000000000d2', 'ae000000-0000-4000-8000-000000000000', 'staff', 'ae000000-0000-4000-8000-00000000e002', 'EQ Manager-Tech');
insert into public.maintenance_personnel (id, organization_id, kind, display_name) values
  ('ae000000-0000-4000-8000-0000000000d3', 'ae000000-0000-4000-8000-000000000000', 'contractor', 'EQ Contractor A'),
  ('be000000-0000-4000-8000-0000000000d1', 'be000000-0000-4000-8000-000000000000', 'contractor', 'EQ Contractor B');
-- Assignments: tech active on A3/N2, tech ENDED on A1/N2 (then the contractor), contractor on A2/N2, manager-tech on A1/N3, B contractor on B1.
insert into public.ticket_assignments (organization_id, ticket_id, personnel_id, assigned_by, ended_at, end_reason) values
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-000000009132', 'ae000000-0000-4000-8000-0000000000d1', 'ae100000-0000-4000-8000-000000000001', null, null),
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-000000009112', 'ae000000-0000-4000-8000-0000000000d1', 'ae100000-0000-4000-8000-000000000001', now(), 'reassigned'),
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-000000009112', 'ae000000-0000-4000-8000-0000000000d3', 'ae100000-0000-4000-8000-000000000001', null, null),
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-000000009122', 'ae000000-0000-4000-8000-0000000000d3', 'ae100000-0000-4000-8000-000000000001', null, null),
  ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-000000009113', 'ae000000-0000-4000-8000-0000000000d2', 'ae100000-0000-4000-8000-000000000001', null, null),
  ('be000000-0000-4000-8000-000000000000', 'be000000-0000-4000-8000-000000009112', 'be000000-0000-4000-8000-0000000000d1', 'be100000-0000-4000-8000-000000000001', null, null);
insert into public.support_access_grants (organization_id, platform_user_id, granted_by, reason, expires_at) values
  ('ae000000-0000-4000-8000-000000000000', 'de100000-0000-4000-8000-000000000001', 'ae100000-0000-4000-8000-000000000001', 'Synthetic valid grant', now() + interval '1 day');

-- ===== Capture: the NEW policies, as the restricted role =====
create temporary table eq_users (who text primary key, uid uuid) on commit drop;
insert into eq_users values
  ('admin', 'ae100000-0000-4000-8000-000000000001'), ('bm1', 'ae100000-0000-4000-8000-000000000002'),
  ('bm_susp', 'ae100000-0000-4000-8000-000000000003'), ('multi', 'ae100000-0000-4000-8000-000000000004'),
  ('tech', 'ae100000-0000-4000-8000-000000000005'), ('rep', 'ae100000-0000-4000-8000-000000000006'),
  ('badmin', 'be100000-0000-4000-8000-000000000001'), ('outsider', 'ce100000-0000-4000-8000-000000000001'),
  ('staff', 'de100000-0000-4000-8000-000000000001'), ('staff_nogrant', 'de100000-0000-4000-8000-000000000002');
create temporary table eq_new (who text, tbl text, row_key text) on commit drop;
create temporary table eq_old (who text, tbl text, row_key text) on commit drop;
grant insert, select on eq_new to authenticated;
grant select on eq_users to authenticated;

-- Only fixture rows are compared (seed data may exist in the database).
create temporary table eq_orgs (id uuid) on commit drop;
insert into eq_orgs values ('ae000000-0000-4000-8000-000000000000'), ('be000000-0000-4000-8000-000000000000');
grant select on eq_orgs to authenticated;

-- The reference (original-predicate) queries must run with RLS bypassed to be an independent oracle.
select ok((select rolbypassrls or rolsuper from pg_catalog.pg_roles where rolname = current_user), 'the reference queries bypass RLS (independent oracle)');
do $$
declare u record;
begin
  for u in select * from eq_users loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.uid, 'role', 'authenticated')::text, true);
    set local role authenticated;
    insert into eq_new select u.who, 'tickets', id::text from public.tickets where organization_id in (select id from eq_orgs);
    insert into eq_new select u.who, 'buildings', id::text from public.buildings where organization_id in (select id from eq_orgs);
    insert into eq_new select u.who, 'floors', id::text from public.floors where organization_id in (select id from eq_orgs);
    insert into eq_new select u.who, 'spaces', id::text from public.spaces where organization_id in (select id from eq_orgs);
    insert into eq_new select u.who, 'ticket_assignments', id::text from public.ticket_assignments where organization_id in (select id from eq_orgs);
    insert into eq_new select u.who, 'maintenance_personnel', id::text from public.maintenance_personnel where organization_id in (select id from eq_orgs);
    insert into eq_new select u.who, 'ticket_inbox', concat_ws('|', id, building_name, floor_label, space_name, category_key, assignee_personnel_id, assignee_name)
      from public.ticket_inbox where organization_id in (select id from eq_orgs);
    reset role;
  end loop;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ===== Reference: the ORIGINAL predicates, evaluated by the owner with each user's claims =====
do $$
declare u record;
begin
  for u in select * from eq_users loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.uid, 'role', 'authenticated')::text, true);
    -- tickets_select (original) OR tickets_select_assignee (unchanged)
    insert into eq_old select u.who, 'tickets', t.id::text from public.tickets t
     where t.organization_id in (select id from eq_orgs)
       and (private.can_access_building(t.organization_id, t.building_id) or t.id in (select private.my_assigned_ticket_ids()));
    insert into eq_old select u.who, 'buildings', b.id::text from public.buildings b
     where b.organization_id in (select id from eq_orgs)
       and (private.can_access_building(b.organization_id, b.id) or private.has_support_grant(b.organization_id));
    insert into eq_old select u.who, 'floors', f.id::text from public.floors f
     where f.organization_id in (select id from eq_orgs)
       and (private.can_access_building(f.organization_id, f.building_id) or private.has_support_grant(f.organization_id));
    insert into eq_old select u.who, 'spaces', s.id::text from public.spaces s
     where s.organization_id in (select id from eq_orgs)
       and (private.can_access_building(s.organization_id, s.building_id) or private.has_support_grant(s.organization_id));
    insert into eq_old select u.who, 'ticket_assignments', a.id::text from public.ticket_assignments a
     where a.organization_id in (select id from eq_orgs)
       and (exists (select 1 from public.tickets t where t.id = a.ticket_id and t.organization_id = a.organization_id
                      and private.can_access_building(t.organization_id, t.building_id))
            or a.personnel_id = private.my_personnel_id(a.organization_id));
    insert into eq_old select u.who, 'maintenance_personnel', p.id::text from public.maintenance_personnel p
     where p.organization_id in (select id from eq_orgs)
       and (private.is_org_member(p.organization_id, array['org_admin', 'building_manager']::public.membership_role[])
            or p.id = private.my_personnel_id(p.organization_id));
    -- The view, rebuilt with the original predicate on every table it reads
    -- (issue_categories' policy is unchanged: is_org_member(organization_id)).
    insert into eq_old select u.who, 'ticket_inbox', concat_ws('|', t.id, b.name, f.label, s.name, c.key, ap.personnel_id, ap.display_name)
      from public.tickets t
      join public.buildings b on b.id = t.building_id
        and (private.can_access_building(b.organization_id, b.id) or private.has_support_grant(b.organization_id))
      join public.spaces s on s.id = t.space_id
        and (private.can_access_building(s.organization_id, s.building_id) or private.has_support_grant(s.organization_id))
      join public.floors f on f.id = s.floor_id
        and (private.can_access_building(f.organization_id, f.building_id) or private.has_support_grant(f.organization_id))
      join public.issue_categories c on c.id = t.category_id and private.is_org_member(c.organization_id)
      left join (
        select a.ticket_id, a.personnel_id, p.display_name
          from public.ticket_assignments a
          left join public.maintenance_personnel p on p.id = a.personnel_id
            and (private.is_org_member(p.organization_id, array['org_admin', 'building_manager']::public.membership_role[])
                 or p.id = private.my_personnel_id(p.organization_id))
         where a.ended_at is null
           and (exists (select 1 from public.tickets t2 where t2.id = a.ticket_id and t2.organization_id = a.organization_id
                          and private.can_access_building(t2.organization_id, t2.building_id))
                or a.personnel_id = private.my_personnel_id(a.organization_id))
      ) ap on ap.ticket_id = t.id
     where t.organization_id in (select id from eq_orgs)
       and (private.can_access_building(t.organization_id, t.building_id) or t.id in (select private.my_assigned_ticket_ids()));
  end loop;
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ===== Equivalence: per user and table, identical row sets =====
select set_eq(
  $$ select who, tbl, row_key from eq_new $$,
  $$ select who, tbl, row_key from eq_old $$,
  'every user sees exactly the rows the original predicates allow, on every table and the inbox view');
select is_empty(
  $$ (select who, tbl, row_key from eq_new except all select who, tbl, row_key from eq_old)
     union all
     (select who, tbl, row_key from eq_old except all select who, tbl, row_key from eq_new) $$,
  'no row differs in either direction (including duplicates)');

-- ===== The fixture is not vacuous: expected visibility per role =====
select is((select count(*)::int from eq_new where who = 'admin' and tbl = 'tickets'), 9, 'org admin: every org-A ticket');
select is((select count(*)::int from eq_new where who = 'admin' and tbl = 'ticket_inbox'), 9, 'org admin: every org-A ticket in the inbox');
select is((select count(*)::int from eq_new where who = 'admin' and tbl = 'ticket_inbox' and row_key like '%EQ Contractor A%'), 2, 'org admin: assignee names are visible');
select is((select count(*)::int from eq_new where who = 'admin' and tbl = 'maintenance_personnel'), 3, 'org admin: every org-A person');
select set_eq($$ select row_key from eq_new where who = 'bm1' and tbl = 'tickets' $$,
  $$ values ('ae000000-0000-4000-8000-000000009111'), ('ae000000-0000-4000-8000-000000009112'), ('ae000000-0000-4000-8000-000000009113') $$,
  'manager of A1 only: exactly the A1 tickets');
select set_eq($$ select row_key from eq_new where who = 'bm1' and tbl = 'buildings' $$, $$ values ('ae000000-0000-4000-8000-0000000000b1') $$, 'manager of A1 only: building A1 only');
select is((select count(*)::int from eq_new where who = 'bm1' and tbl = 'ticket_assignments'), 3, 'manager of A1: the A1 assignments (ended one included)');
select is((select count(*)::int from eq_new where who = 'bm_susp'), 0, 'a suspended manager sees nothing');
select set_eq($$ select row_key from eq_new where who = 'multi' and tbl = 'buildings' $$,
  $$ values ('ae000000-0000-4000-8000-0000000000b3'), ('be000000-0000-4000-8000-0000000000b1') $$,
  'admin of B and manager of A3: B1 and A3 only');
select is((select count(*)::int from eq_new where who = 'multi' and tbl = 'tickets'), 5, 'admin of B and manager of A3: the A3 and B1 tickets');
select set_eq($$ select row_key from eq_new where who = 'tech' and tbl = 'tickets' $$,
  $$ values ('ae000000-0000-4000-8000-000000009132'), ('ae000000-0000-4000-8000-000000009112') $$,
  'technician: tickets assigned now or before, nothing else');
select is((select count(*)::int from eq_new where who = 'tech' and tbl in ('buildings', 'floors', 'spaces', 'ticket_inbox')), 0, 'technician: no locations and an empty inbox (unchanged)');
select set_eq($$ select row_key from eq_new where who = 'tech' and tbl = 'maintenance_personnel' $$, $$ values ('ae000000-0000-4000-8000-0000000000d1') $$, 'technician: only themself in personnel');
select is((select count(*)::int from eq_new where who = 'rep'), 0, 'tenant representative: nothing through these tables');
select is((select count(*)::int from eq_new where who = 'badmin' and row_key like 'ae%'), 0, 'other organisation: no org-A row');
select is((select count(*)::int from eq_new where who = 'badmin' and tbl = 'ticket_inbox'), 2, 'other organisation admin: their own two tickets');
select is((select count(*)::int from eq_new where who = 'outsider'), 0, 'no membership: nothing');
select is((select count(*)::int from eq_new where who = 'staff' and tbl in ('buildings', 'floors', 'spaces')), 9, 'support grant: org-A locations (unchanged arm)');
select is((select count(*)::int from eq_new where who = 'staff' and tbl in ('tickets', 'ticket_inbox')), 0, 'support grant: no tickets (unchanged)');
select is((select count(*)::int from eq_new where who = 'staff_nogrant'), 0, 'platform staff without a grant: nothing');

-- ===== The helpers answer exactly the original questions, for the caller only =====
create temporary table eq_helper_diff (n int) on commit drop;
do $$
declare u record; v_bad int := 0;
begin
  for u in select * from eq_users loop
    perform set_config('request.jwt.claims', json_build_object('sub', u.uid, 'role', 'authenticated')::text, true);
    v_bad := v_bad + (select count(*) from (
      -- every building in the database: new form = can_access_building
      (select b.id from public.buildings b
        where (b.organization_id in (select private.my_org_ids(array['org_admin']::public.membership_role[]))
               or b.id in (select private.my_managed_building_ids()))
              is distinct from private.can_access_building(b.organization_id, b.id))
      union all
      -- managed buildings are exactly the caller's active manager assignments
      (select id from private.my_managed_building_ids() id
        except select b.id from public.buildings b
                where exists (select 1 from public.organization_memberships m where m.user_id = (select auth.uid())
                                and m.organization_id = b.organization_id and m.role = 'building_manager' and m.status = 'active')
                  and private.can_access_building(b.organization_id, b.id))
      union all
      (select o from private.my_org_ids(array['org_admin', 'building_manager']::public.membership_role[]) o
        except select o.id from public.organizations o where private.is_org_member(o.id, array['org_admin', 'building_manager']::public.membership_role[]))
      union all
      (select o.id from public.organizations o where private.is_org_member(o.id, array['org_admin', 'building_manager']::public.membership_role[])
        except select o from private.my_org_ids(array['org_admin', 'building_manager']::public.membership_role[]) o)
      union all
      (select o from private.my_org_ids() o except select o.id from public.organizations o where private.is_org_member(o.id))
      union all
      (select o.id from public.organizations o where private.is_org_member(o.id) except select o from private.my_org_ids() o)
    ) d);
  end loop;
  perform set_config('request.jwt.claims', '', true);
  insert into eq_helper_diff values (v_bad);
end $$;
select is((select n from eq_helper_diff), 0, 'the new building test = can_access_building and my_org_ids = is_org_member, for every user (all buildings and organisations)');

-- ===== Same-statement visibility (INSERT … RETURNING), as before =====
-- The helpers never read the filtered table, so a row created by the statement itself is judged
-- like any other (the app creates a building with insert … select).
set local role authenticated;
set local request.jwt.claims to '{"sub":"ae100000-0000-4000-8000-000000000001","role":"authenticated"}';
with x as (insert into public.buildings (organization_id, name) values ('ae000000-0000-4000-8000-000000000000', 'EQ New Building') returning id)
select is(count(*)::int, 1, 'org admin: a new building is returned by its own insert') from x;
with x as (insert into public.floors (organization_id, building_id, label)
           select organization_id, id, 'EQ New Floor' from public.buildings where name = 'EQ New Building' returning id)
select is(count(*)::int, 1, 'org admin: a floor of the new building is returned by its own insert') from x;
set local request.jwt.claims to '{"sub":"ae100000-0000-4000-8000-000000000002","role":"authenticated"}';
with x as (insert into public.floors (organization_id, building_id, label)
           values ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-0000000000b1', 'EQ BM Floor') returning id)
select is(count(*)::int, 1, 'manager of A1: a new A1 floor is returned by its own insert') from x;
select throws_ok($$ insert into public.floors (organization_id, building_id, label)
                    values ('ae000000-0000-4000-8000-000000000000', 'ae000000-0000-4000-8000-0000000000b2', 'EQ BM Floor 2') $$,
  '42501', null, 'manager of A1: still cannot add a floor to A2');
reset role;
set local request.jwt.claims to '';

-- ===== Helper hardening =====
select ok(not has_function_privilege('anon', 'private.my_managed_building_ids()', 'EXECUTE')
          and not has_function_privilege('anon', 'private.my_org_ids(public.membership_role[])', 'EXECUTE'), 'anon cannot execute the helpers');
select ok(not has_function_privilege('public', 'private.my_managed_building_ids()', 'EXECUTE')
          and not has_function_privilege('public', 'private.my_org_ids(public.membership_role[])', 'EXECUTE'), 'PUBLIC cannot execute the helpers');
select ok(has_function_privilege('authenticated', 'private.my_managed_building_ids()', 'EXECUTE')
          and has_function_privilege('authenticated', 'private.my_org_ids(public.membership_role[])', 'EXECUTE'), 'authenticated can (policies run as the caller)');
select is((select count(*)::int from pg_proc p where p.oid in ('private.my_managed_building_ids()'::regprocedure, 'private.my_org_ids(public.membership_role[])'::regprocedure)
            and p.prosecdef and p.provolatile = 's' and p.proconfig @> array['search_path=""']), 2, 'helpers: SECURITY DEFINER, STABLE, empty search_path');
select is((select count(*)::int from pg_class c where c.relname in ('tickets', 'buildings', 'floors', 'spaces', 'ticket_assignments', 'maintenance_personnel')
            and c.relnamespace = 'public'::regnamespace and c.relrowsecurity and c.relforcerowsecurity), 6, 'RLS still enabled and forced on every changed table');

-- An unauthenticated caller sees nothing (no claims) and anon still has no table access.
set local role authenticated;
select is((select count(*)::int from public.ticket_inbox where organization_id in (select id from eq_orgs)), 0, 'authenticated without a user id sees no inbox rows');
reset role;
set local role anon;
select throws_ok($$ select 1 from public.tickets limit 1 $$, '42501', null, 'anon cannot read tickets');
select throws_ok($$ select 1 from public.ticket_inbox limit 1 $$, '42501', null, 'anon cannot read the inbox');
reset role;

select * from finish();
rollback;
