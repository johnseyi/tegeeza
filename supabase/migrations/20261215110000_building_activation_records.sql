-- COMM-001 (approved 2026-12-14): building operational acceptance and technical readiness.
--
-- Three separate records, none of which can stand in for another:
--   1. Commercial subscription          (commercial schema, commercial operators)
--   2. Customer operational acceptance  (public.building_activations, the customer's org_admin)
--   3. Tegeeza technical readiness      (readiness schema, personal platform readiness logins)
--
-- The go-live status computed here is INFORMATIONAL ONLY. Guest intake and tracking do not read
-- it; enforcement is a separate, future pre-pilot workstream. The status says so in every
-- response ("enforced": false) and never uses the word "live" for a building.
--
-- Verified checks (computed by the database at the time of recording) are stored separately from
-- human attestations (recorded with the attesting login and an evidence reference, and always
-- reported as "attested, not verified").

-- Composite target so an acceptance-test request must belong to the same organisation AND
-- building (additive; existing data already satisfies it).
alter table public.tickets
  add constraint tickets_org_building_id_key unique (organization_id, building_id, id);

-- ---------------------------------------------------------------------------
-- Customer operational acceptance (customer-owned; organisation-scoped RLS)
-- ---------------------------------------------------------------------------
create table public.building_activations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  accepted_by uuid not null,
  accepted_at timestamptz not null default now(),
  checklist jsonb not null,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{32}$'),
  acceptance_ticket_id uuid,
  withdrawn_by uuid,
  withdrawn_at timestamptz,
  withdrawn_reason text check (withdrawn_reason is null or char_length(withdrawn_reason) between 3 and 300),
  check ((withdrawn_at is null) = (withdrawn_by is null) and (withdrawn_at is null) = (withdrawn_reason is null)),
  constraint building_activations_building_same_org
    foreign key (organization_id, building_id) references public.buildings (organization_id, id) on delete restrict,
  constraint building_activations_ticket_same_building
    foreign key (organization_id, building_id, acceptance_ticket_id)
    references public.tickets (organization_id, building_id, id) on delete restrict
);
create unique index building_activations_one_current on public.building_activations (building_id)
  where withdrawn_at is null;
create index building_activations_org_idx on public.building_activations (organization_id, building_id);

alter table public.building_activations enable row level security;
alter table public.building_activations force row level security;
create policy building_activations_select_org_admin on public.building_activations
  for select to authenticated
  using (private.is_org_member(organization_id, array['org_admin']::public.membership_role[]));
revoke all on public.building_activations from public, anon, authenticated;
grant select on public.building_activations to authenticated;

create function private.building_activations_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'DELETE' then
    raise exception 'acceptance records are never deleted' using errcode = '42501';
  end if;
  if old.withdrawn_at is not null then
    raise exception 'a withdrawn acceptance is a historical record' using errcode = '42501';
  end if;
  if (to_jsonb(new) - array['withdrawn_by', 'withdrawn_at', 'withdrawn_reason'])
     <> (to_jsonb(old) - array['withdrawn_by', 'withdrawn_at', 'withdrawn_reason']) then
    raise exception 'only withdrawal can change an acceptance record' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger building_activations_guard before update or delete on public.building_activations
  for each row execute function private.building_activations_guard();

-- What was true for a building, computed from existing records. The fingerprint changes when the
-- operational configuration changes (spaces, codes, managers, scoped personnel, emergency
-- guidance), so an acceptance can be reported as stale. It is never invalidated automatically.
create function private.building_operations_snapshot(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
  v_fp text;
begin
  select pg_catalog.jsonb_build_object(
    'spaces', (select count(*) from public.spaces s where s.building_id = p_building_id),
    'reportable_spaces', (select count(*) from public.spaces s where s.building_id = p_building_id and s.is_reportable),
    'active_location_codes', (select count(*) from public.location_tokens t where t.building_id = p_building_id and t.status = 'active'),
    'building_managers_assigned', (select count(*) from public.building_assignments ba
        join public.organization_memberships m on m.id = ba.membership_id and m.organization_id = ba.organization_id
        where ba.building_id = p_building_id and m.status = 'active' and m.role = 'building_manager'),
    'scoped_active_personnel', (select count(*) from public.personnel_building_scopes ps
        join public.maintenance_personnel mp on mp.id = ps.personnel_id and mp.organization_id = ps.organization_id
        where ps.building_id = p_building_id and mp.is_active),
    'emergency_guidance_set', (select b.emergency_message is not null from public.buildings b where b.id = p_building_id))
  into v;
  select pg_catalog.md5(concat_ws('|',
    (select string_agg(s.id::text, ',' order by s.id) from public.spaces s where s.building_id = p_building_id),
    (select string_agg(s.id::text || ':' || s.is_reportable::text, ',' order by s.id) from public.spaces s where s.building_id = p_building_id),
    (select string_agg(t.id::text, ',' order by t.id) from public.location_tokens t where t.building_id = p_building_id and t.status = 'active'),
    (select string_agg(ba.membership_id::text, ',' order by ba.membership_id) from public.building_assignments ba where ba.building_id = p_building_id),
    (select string_agg(ps.personnel_id::text, ',' order by ps.personnel_id) from public.personnel_building_scopes ps where ps.building_id = p_building_id),
    (select coalesce(b.emergency_updated_at::text, '') from public.buildings b where b.id = p_building_id)))
  into v_fp;
  return pg_catalog.jsonb_build_object(
    'checklist', v,
    'complete', (v ->> 'reportable_spaces')::int > 0 and (v ->> 'active_location_codes')::int > 0
                and (v ->> 'building_managers_assigned')::int > 0 and (v ->> 'scoped_active_personnel')::int > 0
                and (v ->> 'emergency_guidance_set')::boolean,
    'fingerprint', v_fp);
end;
$$;

-- The customer's administrator accepts operations for one building. A renewed acceptance
-- supersedes (withdraws, with a reason) the current one; history is kept.
create function private.building_accept_operations(p_organization_id uuid, p_building_id uuid, p_acceptance_ticket_id uuid default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_snapshot jsonb;
  v_id uuid;
begin
  if not private.is_org_member(p_organization_id, array['org_admin']::public.membership_role[]) then
    raise exception 'only an organisation administrator can accept operations' using errcode = '42501';
  end if;
  if not exists (select 1 from public.buildings b where b.id = p_building_id and b.organization_id = p_organization_id) then
    raise exception 'unknown building' using errcode = '42501';
  end if;
  perform 1 from public.buildings b where b.id = p_building_id for update;
  update public.building_activations
  set withdrawn_by = (select auth.uid()), withdrawn_at = pg_catalog.now(), withdrawn_reason = 'superseded by a renewed acceptance'
  where building_id = p_building_id and withdrawn_at is null;
  v_snapshot := private.building_operations_snapshot(p_building_id);
  insert into public.building_activations (organization_id, building_id, accepted_by, checklist, fingerprint, acceptance_ticket_id)
  values (p_organization_id, p_building_id, (select auth.uid()),
          (v_snapshot -> 'checklist') || pg_catalog.jsonb_build_object('complete', v_snapshot -> 'complete'),
          v_snapshot ->> 'fingerprint', p_acceptance_ticket_id)
  returning id into v_id;
  return v_id;
end;
$$;

create function private.building_withdraw_acceptance(p_organization_id uuid, p_building_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_org_member(p_organization_id, array['org_admin']::public.membership_role[]) then
    raise exception 'only an organisation administrator can withdraw an acceptance' using errcode = '42501';
  end if;
  update public.building_activations
  set withdrawn_by = (select auth.uid()), withdrawn_at = pg_catalog.now(), withdrawn_reason = p_reason
  where organization_id = p_organization_id and building_id = p_building_id and withdrawn_at is null;
  if not found then
    raise exception 'no current acceptance for this building' using errcode = '22023';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tegeeza technical readiness (platform; personal rd_<name> logins)
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'readiness_owner') then
    create role readiness_owner nologin noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'readiness_gateway') then
    create role readiness_gateway nologin noinherit nobypassrls;
  end if;
end $$;
grant readiness_owner to postgres with inherit false, set true;
grant readiness_gateway to postgres with inherit false, set true;

create schema readiness authorization postgres;
revoke all on schema readiness from public;
grant usage, create on schema readiness to readiness_owner;
grant usage on schema readiness to readiness_gateway;
grant references (organization_id, id) on public.buildings to readiness_owner;
grant usage on schema private to readiness_owner;

-- Verified checks: computed by the database, never supplied by the caller.
create function private.readiness_verified_checks(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_snapshot jsonb := private.building_operations_snapshot(p_building_id);
  v_q record;
  v_version text;
begin
  select * into v_q from notify.queue_health();
  if pg_catalog.to_regclass('supabase_migrations.schema_migrations') is not null then
    execute 'select max(version) from supabase_migrations.schema_migrations' into v_version;
  end if;
  return pg_catalog.jsonb_build_object(
    'reportable_spaces', pg_catalog.jsonb_build_object('value', v_snapshot #> '{checklist,reportable_spaces}',
        'passed', (v_snapshot #>> '{checklist,reportable_spaces}')::int > 0),
    'active_location_codes', pg_catalog.jsonb_build_object('value', v_snapshot #> '{checklist,active_location_codes}',
        'passed', (v_snapshot #>> '{checklist,active_location_codes}')::int > 0),
    'notification_queue', pg_catalog.jsonb_build_object(
        'value', pg_catalog.jsonb_build_object('expired_leases', v_q.expired_leases, 'oldest_due_seconds', v_q.oldest_due_seconds),
        'passed', coalesce(v_q.expired_leases, 0) = 0 and coalesce(v_q.oldest_due_seconds, 0) < 900),
    'database_schema', pg_catalog.jsonb_build_object('value', v_version,
        'passed', v_version is not null and v_version >= '20261215110000'));
end;
$$;

create function private.readiness_buildings()
returns table (organization_slug text, building_id uuid, building_name text)
language sql stable security definer set search_path = ''
as $$
  select o.slug, b.id, b.name from public.buildings b join public.organizations o on o.id = b.organization_id
  order by o.slug, b.name
$$;

create function private.readiness_building_org(p_building_id uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select b.organization_id from public.buildings b where b.id = p_building_id $$;

revoke execute on function private.building_operations_snapshot(uuid) from public, anon, authenticated;
revoke execute on function private.building_accept_operations(uuid, uuid, uuid) from public, anon;
revoke execute on function private.building_withdraw_acceptance(uuid, uuid, text) from public, anon;
revoke execute on function private.readiness_verified_checks(uuid) from public, anon, authenticated;
revoke execute on function private.readiness_buildings() from public, anon, authenticated;
revoke execute on function private.readiness_building_org(uuid) from public, anon, authenticated;
revoke execute on function private.building_activations_guard() from public, anon, authenticated;
grant execute on function private.building_accept_operations(uuid, uuid, uuid) to authenticated;
grant execute on function private.building_withdraw_acceptance(uuid, uuid, text) to authenticated;
grant execute on function private.readiness_verified_checks(uuid) to readiness_owner;
grant execute on function private.readiness_buildings() to readiness_owner;
grant execute on function private.readiness_building_org(uuid) to readiness_owner;

set role readiness_owner;

create table readiness.reviewers (
  login_name text primary key check (login_name ~ '^rd_[a-z0-9_]{2,40}$'),
  display_name text not null check (char_length(display_name) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz,
  check (active = (deactivated_at is null))
);

create table readiness.technical_readiness (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  recorded_by_login text not null default session_user,
  recorded_at timestamptz not null default now(),
  verified_checks jsonb not null,
  verified_passed boolean not null,
  attestations jsonb not null default '{}'::jsonb,
  withdrawn_by_login text,
  withdrawn_at timestamptz,
  withdrawn_reason text check (withdrawn_reason is null or char_length(withdrawn_reason) between 3 and 300),
  check ((withdrawn_at is null) = (withdrawn_by_login is null) and (withdrawn_at is null) = (withdrawn_reason is null)),
  constraint technical_readiness_building_same_org
    foreign key (organization_id, building_id) references public.buildings (organization_id, id) on delete restrict
);
create unique index technical_readiness_one_current on readiness.technical_readiness (building_id)
  where withdrawn_at is null;

alter table readiness.reviewers enable row level security;
alter table readiness.reviewers force row level security;
alter table readiness.technical_readiness enable row level security;
alter table readiness.technical_readiness force row level security;
create policy owner_select on readiness.reviewers for select to readiness_owner using (true);
create policy owner_insert on readiness.reviewers for insert to readiness_owner with check (true);
create policy owner_update on readiness.reviewers for update to readiness_owner using (true) with check (true);
create policy owner_select on readiness.technical_readiness for select to readiness_owner using (true);
create policy owner_insert on readiness.technical_readiness for insert to readiness_owner with check (true);
create policy owner_update on readiness.technical_readiness for update to readiness_owner using (true) with check (true);
revoke delete, truncate on all tables in schema readiness from readiness_owner;

create function readiness.records_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'DELETE' or TG_OP = 'TRUNCATE' then
    raise exception 'readiness records are never deleted' using errcode = '42501';
  end if;
  if TG_TABLE_NAME = 'technical_readiness' then
    if old.withdrawn_at is not null
       or (to_jsonb(new) - array['withdrawn_by_login', 'withdrawn_at', 'withdrawn_reason'])
          <> (to_jsonb(old) - array['withdrawn_by_login', 'withdrawn_at', 'withdrawn_reason']) then
      raise exception 'only withdrawal can change a readiness record' using errcode = '42501';
    end if;
  elsif new.login_name <> old.login_name or (old.active is false and new.active) then
    raise exception 'reviewer identity is immutable and deactivation is final' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger technical_readiness_guard before update or delete on readiness.technical_readiness
  for each row execute function readiness.records_guard();
create trigger technical_readiness_no_truncate before truncate on readiness.technical_readiness
  for each statement execute function readiness.records_guard();
create trigger reviewers_guard before update or delete on readiness.reviewers
  for each row execute function readiness.records_guard();

create function readiness.require_reviewer()
returns text language plpgsql stable security definer set search_path = ''
as $$
declare v_login text := session_user::text;
begin
  if not pg_catalog.pg_has_role(v_login, 'readiness_gateway', 'USAGE')
     or not exists (select 1 from readiness.reviewers r where r.login_name = v_login and r.active) then
    raise exception 'not an active platform readiness reviewer' using errcode = '42501';
  end if;
  return v_login;
end;
$$;

create function readiness.reviewer_register(p_login text, p_display_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_roles r where r.rolname = p_login)
     or not pg_catalog.pg_has_role(p_login, 'readiness_gateway', 'USAGE') then
    raise exception 'login % is not a member of readiness_gateway', p_login using errcode = '22023';
  end if;
  insert into readiness.reviewers (login_name, display_name) values (p_login, p_display_name);
end;
$$;

create function readiness.reviewer_deactivate(p_login text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update readiness.reviewers set active = false, deactivated_at = pg_catalog.now() where login_name = p_login and active;
  if not found then raise exception 'no active reviewer %', p_login using errcode = '22023'; end if;
end;
$$;

create function readiness.whoami()
returns text language plpgsql stable security definer set search_path = ''
as $$ begin return readiness.require_reviewer(); end; $$;

create function readiness.buildings()
returns table (organization_slug text, building_id uuid, building_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform readiness.require_reviewer();
  return query select * from private.readiness_buildings();
end;
$$;

-- Attestations: only these keys, each {"attested": bool, "evidence": "..."}; an attested item
-- needs an evidence reference. They are stored as attestations, never as verified checks.
create function readiness.record(p_building_id uuid, p_attestations jsonb default '{}'::jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_login text := readiness.require_reviewer();
  v_org uuid := private.readiness_building_org(p_building_id);
  v_checks jsonb;
  v_key text;
  v_item jsonb;
  v_id uuid;
begin
  if v_org is null then raise exception 'unknown building' using errcode = '22023'; end if;
  if pg_catalog.jsonb_typeof(coalesce(p_attestations, '{}'::jsonb)) <> 'object' then
    raise exception 'attestations must be an object' using errcode = '22023';
  end if;
  for v_key, v_item in select * from pg_catalog.jsonb_each(coalesce(p_attestations, '{}'::jsonb)) loop
    if v_key <> all (array['hosted_validation', 'recovery_drill', 'security_review', 'legal_review', 'accessibility_review']) then
      raise exception 'unknown attestation %', v_key using errcode = '22023';
    end if;
    if pg_catalog.jsonb_typeof(v_item -> 'attested') <> 'boolean'
       or ((v_item ->> 'attested')::boolean and char_length(coalesce(v_item ->> 'evidence', '')) not between 3 and 300) then
      raise exception 'attestation % needs "attested" and, when attested, an evidence reference', v_key using errcode = '22023';
    end if;
  end loop;
  v_checks := private.readiness_verified_checks(p_building_id);
  update readiness.technical_readiness
  set withdrawn_by_login = v_login, withdrawn_at = pg_catalog.now(), withdrawn_reason = 'superseded by a new readiness record'
  where building_id = p_building_id and withdrawn_at is null;
  insert into readiness.technical_readiness (organization_id, building_id, verified_checks, verified_passed, attestations)
  values (v_org, p_building_id, v_checks,
          not exists (select 1 from pg_catalog.jsonb_each(v_checks) c where (c.value ->> 'passed')::boolean is not true),
          coalesce(p_attestations, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

create function readiness.withdraw(p_building_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_login text := readiness.require_reviewer();
begin
  update readiness.technical_readiness
  set withdrawn_by_login = v_login, withdrawn_at = pg_catalog.now(), withdrawn_reason = p_reason
  where building_id = p_building_id and withdrawn_at is null;
  if not found then raise exception 'no current readiness record' using errcode = '22023'; end if;
end;
$$;

-- Internal summary for the go-live status (EXECUTE to postgres only).
create function readiness.current_summary(p_building_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select pg_catalog.jsonb_build_object(
      'present', true, 'recorded_at', r.recorded_at, 'recorded_by', r.recorded_by_login,
      'verified_checks_passed', r.verified_passed, 'verified_checks', r.verified_checks,
      'attestations', coalesce((select pg_catalog.jsonb_object_agg(a.key,
          case when (a.value ->> 'attested')::boolean then 'attested, not verified' else 'not attested' end)
        from pg_catalog.jsonb_each(r.attestations) a), '{}'::jsonb))
    from readiness.technical_readiness r where r.building_id = p_building_id and r.withdrawn_at is null),
    pg_catalog.jsonb_build_object('present', false))
$$;

reset role;

-- ---------------------------------------------------------------------------
-- Go-live status (informational only, never enforced here)
-- ---------------------------------------------------------------------------
create function private.building_go_live_status_internal(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_commercial jsonb := commercial.subscription_summary(p_building_id);
  v_readiness jsonb := readiness.current_summary(p_building_id);
  v_now jsonb := private.building_operations_snapshot(p_building_id);
  v_acc public.building_activations;
  v_acceptance jsonb;
begin
  select * into v_acc from public.building_activations a where a.building_id = p_building_id and a.withdrawn_at is null;
  v_acceptance := case when v_acc.id is null then pg_catalog.jsonb_build_object('present', false)
    else pg_catalog.jsonb_build_object('present', true, 'accepted_at', v_acc.accepted_at,
      'checklist_complete_at_acceptance', coalesce((v_acc.checklist ->> 'complete')::boolean, false),
      'stale', v_acc.fingerprint <> (v_now ->> 'fingerprint')) end;
  return pg_catalog.jsonb_build_object(
    'building_id', p_building_id,
    'enforced', false,
    'meaning', 'Informational only. Guest reporting and tracking do not depend on this status; go-live enforcement is a separate, future workstream.',
    'commercial', v_commercial,
    'customer_acceptance', v_acceptance,
    'technical_readiness', v_readiness,
    'all_three_recorded',
      coalesce((v_commercial ->> 'effective_subscription')::boolean, false)
      and v_acc.id is not null and coalesce((v_acc.checklist ->> 'complete')::boolean, false)
      and v_acc.fingerprint = (v_now ->> 'fingerprint')
      and coalesce((v_readiness ->> 'verified_checks_passed')::boolean, false));
end;
$$;

create function private.building_go_live_status(p_organization_id uuid, p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_org_member(p_organization_id, array['org_admin']::public.membership_role[])
     or not exists (select 1 from public.buildings b where b.id = p_building_id and b.organization_id = p_organization_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  return private.building_go_live_status_internal(p_building_id);
end;
$$;

revoke execute on function private.building_go_live_status_internal(uuid) from public, anon, authenticated;
revoke execute on function private.building_go_live_status(uuid, uuid) from public, anon;
grant execute on function private.building_go_live_status(uuid, uuid) to authenticated;
grant execute on function private.building_go_live_status_internal(uuid) to commercial_owner, readiness_owner;

-- Status for platform reviewers and commercial operators (both identities checked first).
set role readiness_owner;
create function readiness.status(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform readiness.require_reviewer();
  return private.building_go_live_status_internal(p_building_id);
end;
$$;
reset role;

grant create on schema commercial to commercial_owner;
set role commercial_owner;
create function commercial.building_status(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  if not exists (select 1 from private.commercial_building(p_building_id)) then
    raise exception 'unknown building' using errcode = '22023';
  end if;
  return private.building_go_live_status_internal(p_building_id);
end;
$$;
revoke execute on function commercial.building_status(uuid) from public, anon, authenticated, service_role;
grant execute on function commercial.building_status(uuid) to commercial_gateway;
reset role;
revoke create on schema commercial from commercial_owner;

-- Readiness grants, issued by the owner.
set role readiness_owner;
revoke all on all tables in schema readiness from public, anon, authenticated, service_role;
revoke execute on all functions in schema readiness from public, anon, authenticated, service_role;
grant execute on function readiness.whoami(), readiness.buildings(), readiness.record(uuid, jsonb),
  readiness.withdraw(uuid, text), readiness.status(uuid) to readiness_gateway;
grant execute on function readiness.reviewer_register(text, text), readiness.reviewer_deactivate(text),
  readiness.current_summary(uuid) to postgres;
reset role;
revoke create on schema readiness from readiness_owner;

-- Customer-facing wrappers (security invoker; the private functions check the caller).
create function public.building_accept_operations(p_organization_id uuid, p_building_id uuid, p_acceptance_ticket_id uuid default null)
returns uuid language sql security invoker set search_path = '' as $$
  select private.building_accept_operations(p_organization_id, p_building_id, p_acceptance_ticket_id); $$;
create function public.building_withdraw_acceptance(p_organization_id uuid, p_building_id uuid, p_reason text)
returns void language sql security invoker set search_path = '' as $$
  select private.building_withdraw_acceptance(p_organization_id, p_building_id, p_reason); $$;
create function public.building_go_live_status(p_organization_id uuid, p_building_id uuid)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.building_go_live_status(p_organization_id, p_building_id); $$;
revoke execute on function public.building_accept_operations(uuid, uuid, uuid) from public, anon;
revoke execute on function public.building_withdraw_acceptance(uuid, uuid, text) from public, anon;
revoke execute on function public.building_go_live_status(uuid, uuid) from public, anon;
grant execute on function public.building_accept_operations(uuid, uuid, uuid) to authenticated;
grant execute on function public.building_withdraw_acceptance(uuid, uuid, text) to authenticated;
grant execute on function public.building_go_live_status(uuid, uuid) to authenticated;
