-- Organisation profile editing (GEN-006 §3): audit attribution, supported locales and
-- database-validated IANA time zones. Additive; M1A migrations are unchanged.

-- ---------------------------------------------------------------------------
-- Audit attribution: who last changed the organisation profile.
-- Not grantable to application roles; set only by the trigger below.
-- ---------------------------------------------------------------------------
alter table public.organizations
  add column updated_by uuid references auth.users (id) on delete set null;

-- English is the only supported interface language for now (DEC-013). Adding a locale is a
-- deliberate migration, not free-form input.
alter table public.organizations
  add constraint organizations_locale_supported check (locale in ('en'));

-- ---------------------------------------------------------------------------
-- IANA time zone validation against the database's own zone list (organisations, buildings).
-- ---------------------------------------------------------------------------
create function private.validate_timezone()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = new.timezone) then
    raise exception 'unknown time zone' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger organizations_validate_timezone
  before insert or update of timezone on public.organizations
  for each row execute function private.validate_timezone();
create trigger buildings_validate_timezone
  before insert or update of timezone on public.buildings
  for each row execute function private.validate_timezone();

-- Records the acting user on every profile change made by a signed-in user. Operator sessions
-- (no JWT) leave the previous value untouched.
create function private.organizations_set_updated_by()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    new.updated_by := (select auth.uid());
  else
    new.updated_by := old.updated_by;
  end if;
  return new;
end;
$$;

create trigger organizations_set_updated_by
  before update on public.organizations
  for each row execute function private.organizations_set_updated_by();

revoke execute on function private.validate_timezone() from public, anon, authenticated;
revoke execute on function private.organizations_set_updated_by() from public, anon, authenticated;
