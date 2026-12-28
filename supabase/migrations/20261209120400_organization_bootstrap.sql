-- Controlled organisation bootstrap (GEN-002: no unrestricted public organisation creation).
--
-- Organisations are created by a platform operator, never by self-service signup:
--   * this function is in the non-exposed `private` schema;
--   * EXECUTE is granted to no application role (not anon, not authenticated);
--   * it is run from an operator SQL session (local: `supabase db` / seed.sql;
--     production: a documented, audited operations procedure — to be defined before pilot).
-- It creates the organisation and its first administrator atomically, so an organisation
-- can never exist without an administrator.

create function private.bootstrap_organization(
  p_slug text,
  p_name text,
  p_admin_user_id uuid,
  p_timezone text default 'Africa/Kampala'
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_organization_id uuid;
begin
  if p_admin_user_id is null then
    raise exception 'an initial administrator is required' using errcode = '23514';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_admin_user_id) then
    raise exception 'initial administrator must be an existing auth user' using errcode = '23503';
  end if;

  insert into public.organizations (slug, name, timezone)
  values (p_slug, p_name, p_timezone)
  returning id into v_organization_id;

  insert into public.organization_memberships (organization_id, user_id, role, created_by)
  values (v_organization_id, p_admin_user_id, 'org_admin', null);

  return v_organization_id;
end;
$$;

revoke execute on function private.bootstrap_organization(text, text, uuid, text)
  from public, anon, authenticated;
