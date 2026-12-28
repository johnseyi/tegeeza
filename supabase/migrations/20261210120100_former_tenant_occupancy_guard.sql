-- Former tenant companies cannot receive occupancy (GEN-006 §3). Additive.
--
-- Rules:
--  1. A new occupancy requires an ACTIVE tenant company.
--  2. An existing occupancy of a FORMER tenant cannot be re-opened or extended into the
--     present/future (ends_on may only move earlier).
--  3. A tenant company cannot be marked former while it has current or future occupancies:
--     they must be ended explicitly first (history is never modified silently).
--  4. Reactivation (former → active) is allowed.
--
-- Concurrency: rules 1–2 WRITE the tenant company row (touch updated_at) before checking its
-- status, and rule 3 runs inside the UPDATE of that row. A deactivation and an occupancy
-- insert for the same tenant are therefore a genuine write–write conflict: under READ
-- COMMITTED the later transaction waits, re-reads the committed row and is rejected; under
-- REPEATABLE READ/SERIALIZABLE it fails with a serialization error. (A FOR SHARE lock alone is
-- not enough: under REPEATABLE READ it allowed write skew — found by the GEN-006 race test.)
-- "Current" uses the database date (UTC); building-local dates may differ by a day near
-- midnight (documented limitation).

-- ---------------------------------------------------------------------------
-- 1. Occupancy insert validation (replaces the M1A function; adds the tenant rule).
-- ---------------------------------------------------------------------------
create or replace function private.occupancies_validate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind public.space_kind;
  v_tenant_status public.tenant_company_status;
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

  -- Write (not just lock) the tenant row so a concurrent deactivation conflicts.
  update public.tenant_companies t
    set updated_at = pg_catalog.now()
    where t.id = new.tenant_company_id and t.organization_id = new.organization_id
    returning t.status into v_tenant_status;

  if found and v_tenant_status <> 'active' then
    raise exception 'tenant company is not active' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Occupancy updates: a former tenant's occupancy may not be re-opened or extended.
-- ---------------------------------------------------------------------------
create function private.occupancies_guard_former_tenant()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant_status public.tenant_company_status;
begin
  -- Only lengthening matters (null = open-ended counts as the longest).
  if new.ends_on is not distinct from old.ends_on
     or (old.ends_on is null)
     or (new.ends_on is not null and new.ends_on <= old.ends_on) then
    return new;
  end if;

  update public.tenant_companies t
    set updated_at = pg_catalog.now()
    where t.id = new.tenant_company_id and t.organization_id = new.organization_id
    returning t.status into v_tenant_status;

  if found and v_tenant_status <> 'active' then
    raise exception 'tenant company is not active' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger occupancies_guard_former_tenant
  before update of ends_on on public.occupancies
  for each row execute function private.occupancies_guard_former_tenant();

-- ---------------------------------------------------------------------------
-- 3. Tenant status change: end current/future occupancies before marking former.
-- Security invoker: only organisation administrators can update tenant companies (RLS),
-- and they can read every occupancy in their organisation.
-- ---------------------------------------------------------------------------
create function private.tenant_companies_guard_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status = 'active' and new.status = 'former' and exists (
    select 1
    from public.occupancies o
    where o.organization_id = new.organization_id
      and o.tenant_company_id = new.id
      and (o.ends_on is null or o.ends_on > current_date)
  ) then
    raise exception 'tenant company has current or future occupancies' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger tenant_companies_guard_status
  before update of status on public.tenant_companies
  for each row execute function private.tenant_companies_guard_status();

revoke execute on function private.occupancies_validate() from public, anon, authenticated;
revoke execute on function private.occupancies_guard_former_tenant() from public, anon, authenticated;
revoke execute on function private.tenant_companies_guard_status() from public, anon, authenticated;
