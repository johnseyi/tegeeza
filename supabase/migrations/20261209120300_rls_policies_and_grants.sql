-- Row-level security and table grants (DEC-003).
--
-- * RLS is ENABLED and FORCED on every table in `public`.
-- * `anon` receives no privileges at all.
-- * `authenticated` receives only the commands each table needs; UPDATE is column-limited so
--   tenancy keys (organization_id, building_id, user_id, …) can never be rewritten.
-- * RLS does not restrict roles with BYPASSRLS (postgres, service_role, supabase_admin).
--   Those are operator/maintenance roles and must never serve user-facing requests.

-- ---------------------------------------------------------------------------
-- Enable + force RLS everywhere in public
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.organizations force row level security;
alter table public.profiles enable row level security;
alter table public.profiles force row level security;
alter table public.tenant_companies enable row level security;
alter table public.tenant_companies force row level security;
alter table public.organization_memberships enable row level security;
alter table public.organization_memberships force row level security;
alter table public.buildings enable row level security;
alter table public.buildings force row level security;
alter table public.floors enable row level security;
alter table public.floors force row level security;
alter table public.spaces enable row level security;
alter table public.spaces force row level security;
alter table public.building_assignments enable row level security;
alter table public.building_assignments force row level security;
alter table public.occupancies enable row level security;
alter table public.occupancies force row level security;
alter table public.support_access_grants enable row level security;
alter table public.support_access_grants force row level security;

-- Private internal table: RLS on with no policies (deny all) as defence in depth.
alter table private.platform_staff enable row level security;
alter table private.platform_staff force row level security;

-- ---------------------------------------------------------------------------
-- Grants: revoke everything, then grant the minimum.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

grant select on public.organizations to authenticated;
grant update (name, locale, timezone) on public.organizations to authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, locale) on public.profiles to authenticated;

grant select, insert on public.tenant_companies to authenticated;
grant update (name, status) on public.tenant_companies to authenticated;

grant select, insert, delete on public.organization_memberships to authenticated;
grant update (role, status, tenant_company_id) on public.organization_memberships to authenticated;

grant select, insert, delete on public.buildings to authenticated;
grant update (name, address, timezone) on public.buildings to authenticated;

grant select, insert, delete on public.floors to authenticated;
grant update (label, sort_order) on public.floors to authenticated;

grant select, insert, delete on public.spaces to authenticated;
grant update (name, kind, is_reportable) on public.spaces to authenticated;

grant select, insert, delete on public.building_assignments to authenticated;

grant select, insert, delete on public.occupancies to authenticated;
grant update (ends_on) on public.occupancies to authenticated;

grant select, insert on public.support_access_grants to authenticated;
grant update (revoked_at, revoked_by) on public.support_access_grants to authenticated;

-- ---------------------------------------------------------------------------
-- organizations
-- ---------------------------------------------------------------------------
-- No INSERT/DELETE policy: organisations are created only through the controlled
-- bootstrap procedure (private.bootstrap_organization) and never deleted by users.
create policy organizations_select_members on public.organizations
  for select to authenticated
  using ((select private.is_org_member(id)));

-- Platform staff may see organisation metadata (this table holds metadata only).
create policy organizations_select_platform_staff on public.organizations
  for select to authenticated
  using ((select private.is_platform_staff()));

create policy organizations_update_admins on public.organizations
  for update to authenticated
  using ((select private.is_org_admin(id)))
  with check ((select private.is_org_admin(id)));

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create policy profiles_select_visible on public.profiles
  for select to authenticated
  using ((select private.can_view_profile(user_id)));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- tenant_companies (organisation-wide records; managed by org admins)
-- ---------------------------------------------------------------------------
create policy tenant_companies_select on public.tenant_companies
  for select to authenticated
  using (
    (select private.is_org_member(
      organization_id, array['org_admin', 'building_manager']::public.membership_role[]))
    or (select private.is_tenant_rep_for(organization_id, id))
    or (select private.has_support_grant(organization_id))
  );

create policy tenant_companies_insert_admins on public.tenant_companies
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

create policy tenant_companies_update_admins on public.tenant_companies
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

-- ---------------------------------------------------------------------------
-- organization_memberships
-- ---------------------------------------------------------------------------
create policy memberships_select on public.organization_memberships
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select private.is_org_admin(organization_id))
    or (select private.has_support_grant(organization_id))
  );

create policy memberships_insert_admins on public.organization_memberships
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

create policy memberships_update_admins on public.organization_memberships
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

create policy memberships_delete_admins on public.organization_memberships
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- ---------------------------------------------------------------------------
-- building_assignments (managed by org admins)
-- ---------------------------------------------------------------------------
create policy building_assignments_select on public.building_assignments
  for select to authenticated
  using (
    (select private.is_org_admin(organization_id))
    or exists (
      select 1 from public.organization_memberships m
      where m.id = membership_id and m.user_id = (select auth.uid())
    )
    or (select private.has_support_grant(organization_id))
  );

create policy building_assignments_insert_admins on public.building_assignments
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

create policy building_assignments_delete_admins on public.building_assignments
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- ---------------------------------------------------------------------------
-- buildings (created/deleted by org admins; visible per building access)
-- ---------------------------------------------------------------------------
create policy buildings_select on public.buildings
  for select to authenticated
  using (
    private.can_access_building(organization_id, id)
    or (select private.has_support_grant(organization_id))
  );

create policy buildings_insert_admins on public.buildings
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

create policy buildings_update_admins on public.buildings
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

create policy buildings_delete_admins on public.buildings
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- ---------------------------------------------------------------------------
-- floors and spaces (org admins and assigned building managers)
-- ---------------------------------------------------------------------------
create policy floors_select on public.floors
  for select to authenticated
  using (
    private.can_access_building(organization_id, building_id)
    or (select private.has_support_grant(organization_id))
  );

create policy floors_insert on public.floors
  for insert to authenticated
  with check (private.can_access_building(organization_id, building_id));

create policy floors_update on public.floors
  for update to authenticated
  using (private.can_access_building(organization_id, building_id))
  with check (private.can_access_building(organization_id, building_id));

create policy floors_delete on public.floors
  for delete to authenticated
  using (private.can_access_building(organization_id, building_id));

create policy spaces_select on public.spaces
  for select to authenticated
  using (
    private.can_access_building(organization_id, building_id)
    or (select private.has_support_grant(organization_id))
  );

create policy spaces_insert on public.spaces
  for insert to authenticated
  with check (private.can_access_building(organization_id, building_id));

create policy spaces_update on public.spaces
  for update to authenticated
  using (private.can_access_building(organization_id, building_id))
  with check (private.can_access_building(organization_id, building_id));

create policy spaces_delete on public.spaces
  for delete to authenticated
  using (private.can_access_building(organization_id, building_id));

-- ---------------------------------------------------------------------------
-- occupancies (org admins and assigned building managers manage; tenant reps read own)
-- ---------------------------------------------------------------------------
create policy occupancies_select on public.occupancies
  for select to authenticated
  using (
    private.can_access_building(organization_id, building_id)
    or private.is_tenant_rep_for(organization_id, tenant_company_id)
    or (select private.has_support_grant(organization_id))
  );

create policy occupancies_insert on public.occupancies
  for insert to authenticated
  with check (private.can_access_building(organization_id, building_id));

create policy occupancies_update on public.occupancies
  for update to authenticated
  using (private.can_access_building(organization_id, building_id))
  with check (private.can_access_building(organization_id, building_id));

-- Deleting history is limited to org admins (correcting data-entry mistakes).
create policy occupancies_delete_admins on public.occupancies
  for delete to authenticated
  using ((select private.is_org_admin(organization_id)));

-- ---------------------------------------------------------------------------
-- support_access_grants (created and revoked by org admins; visible to the grantee)
-- ---------------------------------------------------------------------------
create policy support_grants_select on public.support_access_grants
  for select to authenticated
  using (
    (select private.is_org_admin(organization_id))
    or platform_user_id = (select auth.uid())
  );

create policy support_grants_insert_admins on public.support_access_grants
  for insert to authenticated
  with check ((select private.is_org_admin(organization_id)));

create policy support_grants_update_admins on public.support_access_grants
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));
