-- GEN-014: default inbox performance. Planner-friendly row-security predicates on the tables the
-- `ticket_inbox` view reads, with IDENTICAL authorisation semantics. No view, grant, index or
-- other policy changes; RLS stays enabled and forced everywhere.
--
-- Problem (measured, docs/PERFORMANCE.md "GEN-014"): the policies on tickets, buildings, floors
-- and spaces call private.can_access_building(organization_id, building_id) once PER ROW (the
-- arguments come from the row, so PostgreSQL cannot evaluate it once). ticket_assignments did
-- the same inside an EXISTS, and maintenance_personnel called is_org_member(organization_id, …)
-- per row. Each call is ~0.04–0.06 ms. Whenever the plan cannot stop after 26 rows (counts on
-- the home page, newest/priority sorts, filters, technicians, a manager of a small building,
-- or a plan chosen from incomplete statistics), the cost is ~4 calls × every open ticket:
-- 0.8–2.1 s at 20,000 tickets.
--
-- Fix: the SAME questions are asked once per statement instead of once per row. Two helpers
-- return the caller's sets (they depend only on auth.uid(), never on the row), and the policies
-- test membership with an uncorrelated sub-select (a hashed sub-plan or init-plan, evaluated once).
-- This is the pattern tickets_select_assignee already uses (id in (select my_assigned_ticket_ids())).
--
-- Why the semantics are identical:
--   * can_access_building(o, b) = is_org_admin(o)  [an active org_admin membership in o]
--       OR an active building_manager membership in o with a building_assignment
--          (assignment organisation = membership organisation) for b.
--   * The policies now say:  o in my_org_ids('{org_admin}')  OR  b in my_managed_building_ids().
--     - my_org_ids(roles) returns exactly the organisations where is_org_member(o, roles) is true
--       (same membership filters), so the first arm is is_org_admin(o).
--     - my_managed_building_ids() returns exactly the buildings assigned to the caller's active
--       building_manager memberships (assignment organisation = membership organisation). The
--       original also requires that membership to be in o: an assignment's (organization_id,
--       building_id) references buildings(organization_id, id), and every row's (organization_id,
--       building_id) names a building of that organisation (composite foreign keys
--       tickets→spaces→floors→buildings). Building ids are globally unique primary keys. So the
--       assigned building b is in o, and so is the membership.
--   * Neither helper reads the table being filtered, so a row inserted by the same statement
--     (INSERT … RETURNING, e.g. creating a building) is judged exactly as before.
--   * ticket_assignments: the EXISTS keeps its ticket and organisation correlation; only the
--     building test changes form (same predicate).
--   * maintenance_personnel: o in my_org_ids('{org_admin,building_manager}') ⇔
--     is_org_member(o, '{org_admin,building_manager}').
--   * The other policy arms (support grants, my_personnel_id) are unchanged.
-- Permission-equivalence tests: supabase/tests/100_inbox_rls_equivalence.test.sql compare every
-- role's visible rows with the original predicates (and same-statement INSERT … RETURNING).
--
-- Helpers follow DEC-003: private schema, SECURITY DEFINER only because memberships are behind
-- RLS (as is_org_member), search_path = '', schema-qualified, answer only about the calling user,
-- EXECUTE revoked from PUBLIC/anon and granted to authenticated only (policies run as the caller).

create function private.my_org_ids(p_roles public.membership_role[] default null)
returns setof uuid
language sql
stable
security definer
set search_path = ''
rows 5
as $$
  select m.organization_id
  from public.organization_memberships m
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and (p_roles is null or m.role = any (p_roles));
$$;

create function private.my_managed_building_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
rows 10
as $$
  select ba.building_id
  from public.organization_memberships m
  join public.building_assignments ba
    on ba.membership_id = m.id and ba.organization_id = m.organization_id
  where m.user_id = (select auth.uid())
    and m.status = 'active'
    and m.role = 'building_manager';
$$;

revoke execute on function private.my_org_ids(public.membership_role[]) from public, anon;
revoke execute on function private.my_managed_building_ids() from public, anon;
grant execute on function private.my_org_ids(public.membership_role[]) to authenticated;
grant execute on function private.my_managed_building_ids() to authenticated;

-- Was: private.can_access_building(organization_id, building_id)
alter policy tickets_select on public.tickets
  using (organization_id in (select private.my_org_ids(array['org_admin']::public.membership_role[]))
         or building_id in (select private.my_managed_building_ids()));

-- Was: private.can_access_building(organization_id, id) or (select private.has_support_grant(organization_id))
alter policy buildings_select on public.buildings
  using (organization_id in (select private.my_org_ids(array['org_admin']::public.membership_role[]))
         or id in (select private.my_managed_building_ids())
         or (select private.has_support_grant(organization_id)));

-- Was: private.can_access_building(organization_id, building_id) or (select private.has_support_grant(organization_id))
alter policy floors_select on public.floors
  using (organization_id in (select private.my_org_ids(array['org_admin']::public.membership_role[]))
         or building_id in (select private.my_managed_building_ids())
         or (select private.has_support_grant(organization_id)));
alter policy spaces_select on public.spaces
  using (organization_id in (select private.my_org_ids(array['org_admin']::public.membership_role[]))
         or building_id in (select private.my_managed_building_ids())
         or (select private.has_support_grant(organization_id)));

-- Was: exists (… t.id = ticket_id and t.organization_id = ticket_assignments.organization_id
--              and private.can_access_building(t.organization_id, t.building_id))
--      or personnel_id = (select private.my_personnel_id(organization_id))
-- The array form keeps the sets init-plans (an IN here would be pulled up into a per-row join).
alter policy assignments_select on public.ticket_assignments
  using (
    exists (select 1 from public.tickets t
             where t.id = ticket_id and t.organization_id = ticket_assignments.organization_id
               and (t.organization_id = any (array(select private.my_org_ids(array['org_admin']::public.membership_role[])))
                    or t.building_id = any (array(select private.my_managed_building_ids()))))
    or personnel_id = (select private.my_personnel_id(organization_id))
  );

-- Was: (select private.is_org_member(organization_id, array['org_admin','building_manager']))
--      or id = (select private.my_personnel_id(organization_id))
alter policy personnel_select on public.maintenance_personnel
  using (
    organization_id in (select private.my_org_ids(array['org_admin', 'building_manager']::public.membership_role[]))
    or id = (select private.my_personnel_id(organization_id))
  );
