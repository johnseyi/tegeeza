-- Baseline: private schema, deny-by-default privileges, shared types and trigger helpers.
-- See docs/ARCHITECTURE.md §6.1 and DEC-003.

-- ---------------------------------------------------------------------------
-- Schemas
-- ---------------------------------------------------------------------------
-- `private` holds privileged helpers and internal tables. It is NOT exposed through the
-- Data API (supabase/config.jsonc api.schemas = public, graphql_public).
create schema if not exists private;
revoke all on schema private from public;
revoke all on schema private from anon;
-- `authenticated` needs USAGE so RLS policies can call private helper functions.
grant usage on schema private to authenticated;

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------
-- Deny by default: objects created by migrations get no automatic grants.
-- Every table and function below receives explicit, minimal grants.
-- ---------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public, anon, authenticated;
-- Schema-scoped REVOKEs cannot remove PostgreSQL's built-in EXECUTE-to-PUBLIC default for new
-- functions (verified on the local Supabase stack, GEN-004). This global form does, for every
-- function the migration owner creates from now on, in any schema.
alter default privileges revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.membership_role as enum ('org_admin', 'building_manager', 'technician', 'tenant_rep');
create type public.membership_status as enum ('active', 'suspended');
create type public.space_kind as enum (
  'office', 'storage', 'parking',          -- exclusive occupancy
  'shared_office', 'meeting_room',         -- shared occupancy
  'common_area', 'restroom', 'kitchen', 'plant_room', 'other'  -- no occupancy
);
create type public.occupancy_type as enum ('exclusive', 'shared');
create type public.tenant_company_status as enum ('active', 'former');
create type public.platform_staff_role as enum ('support', 'operations');

-- ---------------------------------------------------------------------------
-- Generic trigger helpers (security invoker)
-- ---------------------------------------------------------------------------
create function private.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

-- Rejects changes to the columns named in the trigger arguments.
create function private.prevent_column_changes()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_column text;
begin
  foreach v_column in array tg_argv loop
    if (pg_catalog.to_jsonb(new) -> v_column) is distinct from (pg_catalog.to_jsonb(old) -> v_column) then
      raise exception '%.% cannot be changed after creation', tg_table_name, v_column
        using errcode = '23514';
    end if;
  end loop;
  return new;
end;
$$;

-- Provenance: for signed-in users, created_by is always the actor (it cannot be forged on
-- INSERT; GEN-004 finding). Operator sessions without a JWT keep the supplied value.
create function private.set_created_by()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    new.created_by := (select auth.uid());
  end if;
  return new;
end;
$$;

revoke execute on function private.set_created_by() from public, anon, authenticated;
revoke execute on function private.set_updated_at() from public, anon, authenticated;
revoke execute on function private.prevent_column_changes() from public, anon, authenticated;
