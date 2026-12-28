-- Tenancy core: organizations, profiles, platform staff, tenant companies, memberships,
-- buildings, floors, spaces, building assignments, occupancies, support access grants.
-- Policies and grants are in the following migrations.

-- ---------------------------------------------------------------------------
-- Organizations (paying property management organisations)
-- ---------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$'),
  name text not null check (char_length(name) between 1 and 200),
  locale text not null default 'en' check (locale ~ '^[a-z]{2}(?:-[A-Z]{2})?$'),
  timezone text not null default 'Africa/Kampala' check (char_length(timezone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function private.set_updated_at();
create trigger organizations_immutable_columns
  before update on public.organizations
  for each row execute function private.prevent_column_changes('id', 'slug', 'created_at');

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user; no organisation data)
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 200),
  locale text not null default 'en' check (locale ~ '^[a-z]{2}(?:-[A-Z]{2})?$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger profiles_immutable_columns
  before update on public.profiles
  for each row execute function private.prevent_column_changes('user_id', 'created_at');

-- Creates a profile for every new auth user. Only display_name is taken from
-- user-controlled metadata, and it is length-limited.
create function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (user_id, display_name)
  values (
    new.id,
    pg_catalog.left(coalesce(new.raw_user_meta_data ->> 'display_name', ''), 200)
  );
  return new;
end;
$$;
revoke execute on function private.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Platform staff (operators of the service) — separate from organisation membership.
-- Lives in the private schema: no application role can read or write it.
-- ---------------------------------------------------------------------------
create table private.platform_staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role public.platform_staff_role not null default 'support',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Tenant companies
-- ---------------------------------------------------------------------------
create table public.tenant_companies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  name text not null check (char_length(name) between 1 and 200),
  status public.tenant_company_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);
create index tenant_companies_organization_id_idx on public.tenant_companies (organization_id);

create trigger tenant_companies_set_updated_at
  before update on public.tenant_companies
  for each row execute function private.set_updated_at();
create trigger tenant_companies_immutable_columns
  before update on public.tenant_companies
  for each row execute function private.prevent_column_changes('id', 'organization_id', 'created_at');

-- ---------------------------------------------------------------------------
-- Organization memberships
-- ---------------------------------------------------------------------------
create table public.organization_memberships (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.membership_role not null,
  -- Only tenant representatives are linked to a tenant company (same organisation).
  tenant_company_id uuid,
  status public.membership_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  unique (organization_id, user_id),
  unique (organization_id, id),
  constraint memberships_tenant_company_matches_role
    check ((role = 'tenant_rep') = (tenant_company_id is not null)),
  constraint memberships_tenant_company_same_org
    foreign key (organization_id, tenant_company_id)
    references public.tenant_companies (organization_id, id) on delete restrict
);
create index organization_memberships_user_id_idx on public.organization_memberships (user_id);
create index organization_memberships_org_role_idx
  on public.organization_memberships (organization_id, role, status);
create index organization_memberships_tenant_company_idx
  on public.organization_memberships (organization_id, tenant_company_id)
  where tenant_company_id is not null;

create trigger organization_memberships_set_created_by
  before insert on public.organization_memberships
  for each row execute function private.set_created_by();
create trigger organization_memberships_set_updated_at
  before update on public.organization_memberships
  for each row execute function private.set_updated_at();
create trigger organization_memberships_immutable_columns
  before update on public.organization_memberships
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'user_id', 'created_at', 'created_by');

-- ---------------------------------------------------------------------------
-- Buildings, floors, spaces — composite keys prevent cross-org / cross-building links.
-- ---------------------------------------------------------------------------
create table public.buildings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  name text not null check (char_length(name) between 1 and 200),
  address text check (address is null or char_length(address) <= 500),
  timezone text not null default 'Africa/Kampala' check (char_length(timezone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, name)
);
create index buildings_organization_id_idx on public.buildings (organization_id);

create trigger buildings_set_updated_at
  before update on public.buildings
  for each row execute function private.set_updated_at();
create trigger buildings_immutable_columns
  before update on public.buildings
  for each row execute function private.prevent_column_changes('id', 'organization_id', 'created_at');

create table public.floors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  label text not null check (char_length(label) between 1 and 100),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, building_id, id),
  unique (building_id, label),
  constraint floors_building_same_org
    foreign key (organization_id, building_id)
    references public.buildings (organization_id, id) on delete restrict
);
create index floors_org_building_idx on public.floors (organization_id, building_id);

create trigger floors_set_updated_at
  before update on public.floors
  for each row execute function private.set_updated_at();
create trigger floors_immutable_columns
  before update on public.floors
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'building_id', 'created_at');

create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  floor_id uuid not null,
  name text not null check (char_length(name) between 1 and 200),
  kind public.space_kind not null,
  is_reportable boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, building_id, id),
  unique (floor_id, name),
  constraint spaces_floor_same_building
    foreign key (organization_id, building_id, floor_id)
    references public.floors (organization_id, building_id, id) on delete restrict
);
create index spaces_org_building_idx on public.spaces (organization_id, building_id);

create trigger spaces_set_updated_at
  before update on public.spaces
  for each row execute function private.set_updated_at();
create trigger spaces_immutable_columns
  before update on public.spaces
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'building_id', 'floor_id', 'created_at');

-- ---------------------------------------------------------------------------
-- Building access assignments (building managers)
-- ---------------------------------------------------------------------------
create table public.building_assignments (
  organization_id uuid not null,
  membership_id uuid not null,
  building_id uuid not null,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  primary key (membership_id, building_id),
  constraint building_assignments_membership_same_org
    foreign key (organization_id, membership_id)
    references public.organization_memberships (organization_id, id) on delete cascade,
  constraint building_assignments_building_same_org
    foreign key (organization_id, building_id)
    references public.buildings (organization_id, id) on delete cascade
);
create index building_assignments_building_idx on public.building_assignments (organization_id, building_id);

create trigger building_assignments_set_created_by
  before insert on public.building_assignments
  for each row execute function private.set_created_by();

-- ---------------------------------------------------------------------------
-- Occupancies (DEC-021): exclusive vs shared, time-bounded, history-preserving.
-- ---------------------------------------------------------------------------
create table public.occupancies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  space_id uuid not null,
  tenant_company_id uuid not null,
  occupancy_type public.occupancy_type not null,
  starts_on date not null,
  ends_on date,  -- exclusive end date; null = open-ended
  -- Null for invalid periods so the CHECK constraint below reports the error.
  during daterange generated always as (
    case when ends_on is null or ends_on > starts_on then daterange(starts_on, ends_on, '[)') end
  ) stored,
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  constraint occupancies_valid_period check (ends_on is null or ends_on > starts_on),
  constraint occupancies_space_same_building
    foreign key (organization_id, building_id, space_id)
    references public.spaces (organization_id, building_id, id) on delete restrict,
  constraint occupancies_tenant_same_org
    foreign key (organization_id, tenant_company_id)
    references public.tenant_companies (organization_id, id) on delete restrict,
  -- 1. No two exclusive occupancies of the same space may overlap in time.
  constraint occupancies_no_overlapping_exclusive
    exclude using gist (space_id with =, during with &&)
    where (occupancy_type = 'exclusive'),
  -- 2. A tenant company may not hold overlapping shared occupancies of the same space.
  constraint occupancies_no_duplicate_shared
    exclude using gist (space_id with =, tenant_company_id with =, during with &&)
    where (occupancy_type = 'shared')
);
create index occupancies_org_building_idx on public.occupancies (organization_id, building_id);
create index occupancies_tenant_company_idx on public.occupancies (organization_id, tenant_company_id);

create trigger occupancies_set_created_by
  before insert on public.occupancies
  for each row execute function private.set_created_by();

-- Only ends_on may change after creation (ending an occupancy). Everything else is history.
create trigger occupancies_immutable_columns
  before update on public.occupancies
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'building_id', 'space_id', 'tenant_company_id',
    'occupancy_type', 'starts_on', 'created_at', 'created_by');

-- ---------------------------------------------------------------------------
-- Support access grants (DEC-010): org-approved, expiring, revocable.
-- ---------------------------------------------------------------------------
create table public.support_access_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  platform_user_id uuid not null references auth.users (id) on delete cascade,
  granted_by uuid not null default auth.uid() references auth.users (id),
  reason text not null check (char_length(reason) between 5 and 500),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id),
  constraint support_grants_bounded_duration
    check (expires_at > created_at and expires_at <= created_at + interval '7 days'),
  constraint support_grants_revocation_consistent
    check ((revoked_at is null) = (revoked_by is null))
);
create index support_access_grants_lookup_idx
  on public.support_access_grants (platform_user_id, organization_id);

create trigger support_access_grants_immutable_columns
  before update on public.support_access_grants
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'platform_user_id', 'granted_by', 'reason', 'created_at', 'expires_at');
