-- Access helper predicates and integrity guards.
--
-- Helpers are SECURITY DEFINER because RLS policies on organization_memberships would
-- otherwise recurse into themselves. Mitigations (DEC-003):
--   * they live in the non-exposed `private` schema;
--   * `search_path` is pinned to '' and every object is schema-qualified;
--   * they only answer questions about the *calling* user (auth.uid());
--   * EXECUTE is revoked from PUBLIC/anon and granted to `authenticated` only.

-- ---------------------------------------------------------------------------
-- Access predicates
-- ---------------------------------------------------------------------------
create function private.is_org_member(
  p_organization_id uuid,
  p_roles public.membership_role[] default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and (p_roles is null or m.role = any (p_roles))
  );
$$;

create function private.is_org_admin(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_org_member(p_organization_id, array['org_admin']::public.membership_role[]);
$$;

-- Org admins: every building in their organisation.
-- Building managers: only buildings explicitly assigned to their active membership.
create function private.can_access_building(p_organization_id uuid, p_building_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_org_admin(p_organization_id)
    or exists (
      select 1
      from public.organization_memberships m
      join public.building_assignments ba
        on ba.membership_id = m.id and ba.organization_id = m.organization_id
      where m.organization_id = p_organization_id
        and m.user_id = (select auth.uid())
        and m.status = 'active'
        and m.role = 'building_manager'
        and ba.building_id = p_building_id
    );
$$;

-- Tenant company of the caller's active tenant-representative membership, if any.
create function private.is_tenant_rep_for(p_organization_id uuid, p_tenant_company_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.organization_memberships m
    where m.organization_id = p_organization_id
      and m.user_id = (select auth.uid())
      and m.status = 'active'
      and m.role = 'tenant_rep'
      and m.tenant_company_id = p_tenant_company_id
  );
$$;

create function private.is_platform_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.platform_staff p
    where p.user_id = (select auth.uid()) and p.active
  );
$$;

-- Platform staff may read customer data only under an active, unexpired, unrevoked grant.
create function private.has_support_grant(p_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_platform_staff()
    and exists (
      select 1 from public.support_access_grants g
      where g.organization_id = p_organization_id
        and g.platform_user_id = (select auth.uid())
        and g.revoked_at is null
        and g.expires_at > pg_catalog.now()
    );
$$;

-- A profile is visible to its owner and to org admins of any organisation the profile's
-- user belongs to.
create function private.can_view_profile(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id = (select auth.uid())
    or exists (
      select 1
      from public.organization_memberships target
      where target.user_id = p_user_id
        and private.is_org_admin(target.organization_id)
    );
$$;

-- Occupancy type permitted by each space kind (DEC-021).
create function private.occupancy_type_allowed(
  p_kind public.space_kind,
  p_type public.occupancy_type
)
returns boolean
language sql
immutable
security invoker
set search_path = ''
as $$
  select case
    when p_kind in ('office', 'storage', 'parking') then p_type = 'exclusive'
    when p_kind in ('shared_office', 'meeting_room') then p_type = 'shared'
    else false
  end;
$$;

-- ---------------------------------------------------------------------------
-- Integrity guards (trigger functions; cannot be called directly)
-- ---------------------------------------------------------------------------

-- Membership changes: no self-change of role/status, and an organisation must always keep
-- at least one active administrator. Updating the organisation row first serialises
-- concurrent demotions/removals of administrators of the same organisation (under READ
-- COMMITTED the second transaction waits and then sees the first one's committed change;
-- under REPEATABLE READ/SERIALIZABLE it fails with a serialization error).
create function private.organization_memberships_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_remaining integer;
begin
  if tg_op = 'UPDATE'
     and v_actor is not null
     and old.user_id = v_actor
     and (new.role is distinct from old.role
          or new.status is distinct from old.status
          or new.tenant_company_id is distinct from old.tenant_company_id) then
    raise exception 'members cannot change their own role, status or tenant company'
      using errcode = '42501';
  end if;

  if old.role = 'org_admin'
     and old.status = 'active'
     and (tg_op = 'DELETE' or new.role <> 'org_admin' or new.status <> 'active') then
    update public.organizations o
      set updated_at = pg_catalog.now()
      where o.id = old.organization_id;

    select pg_catalog.count(*) into v_remaining
    from public.organization_memberships m
    where m.organization_id = old.organization_id
      and m.role = 'org_admin'
      and m.status = 'active'
      and m.id <> old.id;

    if v_remaining = 0 then
      raise exception 'an organization must keep at least one active administrator'
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger organization_memberships_guard
  before update or delete on public.organization_memberships
  for each row execute function private.organization_memberships_guard();

-- When a building manager changes role, their building assignments are removed.
create function private.organization_memberships_cleanup_assignments()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'building_manager' and new.role <> 'building_manager' then
    delete from public.building_assignments ba where ba.membership_id = new.id;
  end if;
  return new;
end;
$$;

create trigger organization_memberships_cleanup_assignments
  after update of role on public.organization_memberships
  for each row execute function private.organization_memberships_cleanup_assignments();

-- Building assignments are only valid for active building-manager memberships.
-- The membership row is locked so a concurrent role change cannot interleave.
create function private.building_assignments_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.membership_role;
  v_status public.membership_status;
begin
  -- Callers without access are rejected by RLS; validating first would disclose data.
  if (select auth.uid()) is not null and not private.is_org_admin(new.organization_id) then
    return new;
  end if;

  select m.role, m.status into v_role, v_status
  from public.organization_memberships m
  where m.id = new.membership_id and m.organization_id = new.organization_id
  for share;

  if not found then
    return new; -- the composite foreign key reports the error
  end if;
  if v_role <> 'building_manager' or v_status <> 'active' then
    raise exception 'building assignments require an active building_manager membership'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger building_assignments_validate
  before insert on public.building_assignments
  for each row execute function private.building_assignments_validate();

-- Occupancy type must be permitted by the space kind. The space row is locked (FOR SHARE)
-- so a concurrent kind change (which takes a conflicting row lock) cannot interleave.
create function private.occupancies_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind public.space_kind;
begin
  -- Callers without access are rejected by RLS; validating first would disclose data.
  if (select auth.uid()) is not null
     and not private.can_access_building(new.organization_id, new.building_id) then
    return new;
  end if;

  select s.kind into v_kind
  from public.spaces s
  where s.id = new.space_id
    and s.organization_id = new.organization_id
    and s.building_id = new.building_id
  for share;

  if not found then
    return new; -- the composite foreign key reports the error
  end if;
  if not private.occupancy_type_allowed(v_kind, new.occupancy_type) then
    raise exception 'a % occupancy is not permitted on a space of kind %',
      new.occupancy_type, v_kind
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger occupancies_validate
  before insert on public.occupancies
  for each row execute function private.occupancies_validate();

-- A space's kind cannot change in a way that invalidates current or future occupancies
-- (e.g. a common area must be reclassified before it can be leased, and a leased office
-- cannot be turned into a common area while occupied).
create function private.spaces_guard_kind_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind and exists (
    select 1
    from public.occupancies o
    where o.space_id = new.id
      and (o.ends_on is null or o.ends_on > current_date)
      and not private.occupancy_type_allowed(new.kind, o.occupancy_type)
  ) then
    raise exception 'space kind % is incompatible with its current or future occupancies', new.kind
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger spaces_guard_kind_change
  before update of kind on public.spaces
  for each row execute function private.spaces_guard_kind_change();

-- Support grants: the grantee must be active platform staff; revocation is one-way and
-- recorded against the revoking user.
create function private.support_access_grants_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Callers who are not admins of the organisation are rejected by RLS; validating first
  -- would disclose who is platform staff.
  if (select auth.uid()) is not null and not private.is_org_admin(new.organization_id) then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if not exists (
      select 1 from private.platform_staff p where p.user_id = new.platform_user_id and p.active
    ) then
      raise exception 'support access can only be granted to active platform staff'
        using errcode = '23514';
    end if;
    new.created_at := pg_catalog.now();
    new.granted_by := coalesce((select auth.uid()), new.granted_by);
    new.revoked_at := null;
    new.revoked_by := null;
    return new;
  end if;

  -- UPDATE: only revocation is permitted.
  if old.revoked_at is not null then
    raise exception 'support access grant is already revoked' using errcode = '23514';
  end if;
  if new.revoked_at is not null then
    new.revoked_at := pg_catalog.now();
    new.revoked_by := coalesce((select auth.uid()), new.revoked_by);
  end if;
  return new;
end;
$$;

create trigger support_access_grants_guard
  before insert or update on public.support_access_grants
  for each row execute function private.support_access_grants_guard();

-- ---------------------------------------------------------------------------
-- Function privileges: nothing is executable by PUBLIC or anon.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema private from public, anon, authenticated;

grant execute on function private.is_org_member(uuid, public.membership_role[]) to authenticated;
grant execute on function private.is_org_admin(uuid) to authenticated;
grant execute on function private.can_access_building(uuid, uuid) to authenticated;
grant execute on function private.is_tenant_rep_for(uuid, uuid) to authenticated;
grant execute on function private.is_platform_staff() to authenticated;
grant execute on function private.has_support_grant(uuid) to authenticated;
grant execute on function private.can_view_profile(uuid) to authenticated;
grant execute on function private.occupancy_type_allowed(public.space_kind, public.occupancy_type) to authenticated;
