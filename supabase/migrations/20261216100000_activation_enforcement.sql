-- ACTIVATION-001 (approved 2026-12-15): production activation safeguards.
--
-- Public occupant reporting for a building is accepted only after an explicit, audited
-- activation by an individually authenticated platform activation operator. Activation requires,
-- at that moment: a valid commercial configuration, a current customer operational acceptance,
-- and passing technical readiness (plus, in production, all five readiness attestations).
-- Afterwards nothing commercial or configurational changes the state: agreement expiry, payment,
-- capacity overage, a stale acceptance or a withdrawn readiness record only produce warnings.
-- Reporting stops only through an explicit deactivation (planned, with the customer's
-- authorisation and an offboarding reference; or emergency security, with an incident reference).
--
-- Roles (the COMM-001 pattern):
--   activation_owner    NOLOGIN, NOBYPASSRLS. Owns every object in schema `activation`; forced RLS
--                       applies to it; explicit owner policies; no delete or truncate.
--   activation_gateway  NOLOGIN. EXECUTE on the operator functions only. No table privileges.
--   act_<name>          Personal LOGIN per person, member of activation_gateway WITH INHERIT TRUE,
--                       SET FALSE, and an active row in activation.operators. Audit identity is
--                       session_user. Commercial operators (op_) and customer administrators have
--                       no path to these functions.
--
-- Enforcement (one check, two places): the guest page lookup (usability) and the authoritative
-- intake.submit_report transaction (bypass-proof; FOR SHARE on the state row, so a concurrent
-- deactivation waits for in-flight submissions and later submissions see it).
--
-- Deployment setting: an append-only log; the latest row applies. No row, or environment
-- 'production', means ENFORCE (fail closed). 'observe' is refused for production by a constraint
-- and ignored for production by the evaluating function. Migrations never insert a row: a hosted
-- project is enforcing until its owner records otherwise. The local seed records local/observe so
-- local demonstrations and test fixtures keep working unchanged.
--
-- Not gated (structurally: none of these reads the activation state): tracking pages, occupant
-- confirmation and reopen requests, staff workflows, incidents, notifications, exports and
-- location-code printing. Deactivation never revokes location codes and never deletes data.

-- ---------------------------------------------------------------------------
-- Roles and schema
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'activation_owner') then
    create role activation_owner nologin noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'activation_gateway') then
    create role activation_gateway nologin noinherit nobypassrls;
  end if;
end $$;
grant activation_owner to postgres with inherit false, set true;
grant activation_gateway to postgres with inherit false, set true;

create schema activation authorization postgres;
revoke all on schema activation from public;
grant usage, create on schema activation to activation_owner;
grant usage on schema activation to activation_gateway;
grant references (organization_id, id) on public.buildings to activation_owner;
grant usage on schema private to activation_owner;

-- ---------------------------------------------------------------------------
-- Commercial and readiness facts for activation (owned by their own owners; EXECUTE to postgres)
-- ---------------------------------------------------------------------------
grant create on schema commercial to commercial_owner;
set role commercial_owner;
-- Valid commercial configuration today: an effective subscription whose agreement is pilot,
-- active or renewal_pending and has neither ended nor been terminated (closes COMM-001 S4 for
-- activation purposes). Capacity is reported for warnings only, never as a prerequisite.
create function commercial.activation_summary(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_sub commercial.building_subscriptions;
  v_agr commercial.agreements;
  v_plan commercial.plans;
  v_today date := (select b.local_date from private.commercial_building(p_building_id) b);
  v_units integer;
begin
  v_sub := commercial.effective_subscription(p_building_id);
  if v_sub.id is null then
    return pg_catalog.jsonb_build_object('effective_subscription', false, 'valid', false, 'local_date', v_today);
  end if;
  select * into v_agr from commercial.agreements a where a.id = v_sub.agreement_id;
  select * into v_plan from commercial.plans p where p.id = v_sub.plan_id;
  v_units := (commercial.capacity_counts(p_building_id) ->> 'calculated_units')::integer;
  return pg_catalog.jsonb_build_object(
    'effective_subscription', true,
    'subscription_id', v_sub.id, 'plan', v_plan.key, 'plan_version', v_plan.version,
    'agreement_id', v_agr.id, 'agreement_status', v_agr.status,
    'agreement_ends_on', v_agr.ends_on, 'agreement_terminated_on', v_agr.terminated_on,
    'local_date', v_today,
    'contracted_units', v_sub.contracted_units, 'calculated_units', v_units,
    'above_contracted', v_units > v_sub.contracted_units,
    'valid', v_agr.status in ('pilot', 'active', 'renewal_pending')
             and (v_agr.terminated_on is null or v_today < v_agr.terminated_on)
             and (v_agr.ends_on is null or v_today < v_agr.ends_on));
end;
$$;
revoke execute on function commercial.activation_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function commercial.activation_summary(uuid) to postgres;
reset role;
revoke create on schema commercial from commercial_owner;

grant create on schema readiness to readiness_owner;
set role readiness_owner;
-- The current readiness record's identity, verified result and raw attestation states.
create function readiness.activation_summary(p_building_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce((
    select pg_catalog.jsonb_build_object(
      'present', true, 'readiness_id', r.id, 'recorded_at', r.recorded_at, 'recorded_by', r.recorded_by_login,
      'verified_checks_passed', r.verified_passed, 'verified_checks', r.verified_checks,
      'attested', coalesce((select pg_catalog.jsonb_agg(a.key order by a.key) from pg_catalog.jsonb_each(r.attestations) a
                            where (a.value ->> 'attested')::boolean), '[]'::jsonb))
    from readiness.technical_readiness r where r.building_id = p_building_id and r.withdrawn_at is null),
    pg_catalog.jsonb_build_object('present', false))
$$;
revoke execute on function readiness.activation_summary(uuid) from public, anon, authenticated, service_role;
grant execute on function readiness.activation_summary(uuid) to postgres;
reset role;
revoke create on schema readiness from readiness_owner;

-- ---------------------------------------------------------------------------
-- Activation tables (owned by activation_owner)
-- ---------------------------------------------------------------------------
set role activation_owner;

create table activation.operators (
  login_name text primary key check (login_name ~ '^act_[a-z0-9_]{2,40}$'),
  display_name text not null check (char_length(display_name) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  deactivated_at timestamptz,
  deactivated_by_login text,
  deactivation_reason text check (deactivation_reason is null or char_length(deactivation_reason) between 3 and 300),
  check (active = (deactivated_at is null)),
  check ((deactivated_at is null) = (deactivated_by_login is null))
);

-- Append-only; the latest row applies. No row = production, enforce.
create table activation.deployment_settings (
  id bigint generated always as identity primary key,
  environment text not null check (environment in ('local', 'staging', 'production')),
  enforcement text not null check (enforcement in ('enforce', 'observe')),
  reason text not null check (char_length(reason) between 3 and 300),
  set_by_login text not null default session_user,
  set_at timestamptz not null default now(),
  constraint deployment_settings_production_enforces check (environment <> 'production' or enforcement = 'enforce')
);

-- One row per building that has ever been activated; no row = not activated.
create table activation.building_states (
  building_id uuid primary key,
  organization_id uuid not null,
  state text not null check (state in ('active', 'deactivated')),
  changed_at timestamptz not null default now(),
  changed_by_login text not null default session_user,
  last_event_id bigint not null,
  constraint building_states_building_same_org
    foreign key (organization_id, building_id) references public.buildings (organization_id, id) on delete restrict
);

create table activation.events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  building_id uuid not null,
  action text not null check (action in ('activate', 'reactivate', 'deactivate_planned', 'deactivate_emergency')),
  from_state text not null check (from_state in ('not_activated', 'active', 'deactivated')),
  to_state text not null check (to_state in ('active', 'deactivated')),
  login_name text not null default session_user,
  occurred_at timestamptz not null default now(),
  environment text not null,
  enforcement text not null,
  reason text not null check (char_length(reason) between 3 and 500),
  customer_authorization_ref text check (customer_authorization_ref is null or char_length(customer_authorization_ref) between 3 and 200),
  offboarding_ref text check (offboarding_ref is null or char_length(offboarding_ref) between 3 and 200),
  incident_ref text check (incident_ref is null or char_length(incident_ref) between 3 and 200),
  basis jsonb,
  check (action not in ('activate', 'reactivate') or (to_state = 'active' and basis is not null)),
  check (action <> 'deactivate_planned'
         or (to_state = 'deactivated' and customer_authorization_ref is not null and offboarding_ref is not null)),
  check (action <> 'deactivate_emergency' or (to_state = 'deactivated' and incident_ref is not null)),
  constraint events_building_same_org
    foreign key (organization_id, building_id) references public.buildings (organization_id, id) on delete restrict
);
create index events_building_idx on activation.events (building_id, id);

alter table activation.operators enable row level security;
alter table activation.operators force row level security;
alter table activation.deployment_settings enable row level security;
alter table activation.deployment_settings force row level security;
alter table activation.building_states enable row level security;
alter table activation.building_states force row level security;
alter table activation.events enable row level security;
alter table activation.events force row level security;
create policy owner_select on activation.operators for select to activation_owner using (true);
create policy owner_insert on activation.operators for insert to activation_owner with check (true);
create policy owner_update on activation.operators for update to activation_owner using (true) with check (true);
create policy owner_select on activation.deployment_settings for select to activation_owner using (true);
create policy owner_insert on activation.deployment_settings for insert to activation_owner with check (true);
create policy owner_select on activation.building_states for select to activation_owner using (true);
create policy owner_insert on activation.building_states for insert to activation_owner with check (true);
create policy owner_update on activation.building_states for update to activation_owner using (true) with check (true);
create policy owner_select on activation.events for select to activation_owner using (true);
create policy owner_insert on activation.events for insert to activation_owner with check (true);
revoke delete, truncate on all tables in schema activation from activation_owner;
revoke update on activation.deployment_settings, activation.events from activation_owner;

create function activation.guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'DELETE' or TG_OP = 'TRUNCATE' then
    raise exception 'activation records are never deleted' using errcode = '42501';
  end if;
  if TG_TABLE_NAME in ('events', 'deployment_settings') then
    raise exception 'activation history is append-only' using errcode = '42501';
  elsif TG_TABLE_NAME = 'building_states' then
    if new.building_id <> old.building_id or new.organization_id <> old.organization_id then
      raise exception 'building identity is immutable' using errcode = '42501';
    end if;
  elsif new.login_name <> old.login_name or (old.active is false and new.active) then
    raise exception 'operator identity is immutable and deactivation is final' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger operators_guard before update or delete on activation.operators
  for each row execute function activation.guard();
create trigger operators_no_truncate before truncate on activation.operators
  for each statement execute function activation.guard();
create trigger deployment_settings_guard before update or delete on activation.deployment_settings
  for each row execute function activation.guard();
create trigger deployment_settings_no_truncate before truncate on activation.deployment_settings
  for each statement execute function activation.guard();
create trigger building_states_guard before update or delete on activation.building_states
  for each row execute function activation.guard();
create trigger building_states_no_truncate before truncate on activation.building_states
  for each statement execute function activation.guard();
create trigger events_guard before update or delete on activation.events
  for each row execute function activation.guard();
create trigger events_no_truncate before truncate on activation.events
  for each statement execute function activation.guard();

-- ---------------------------------------------------------------------------
-- Identity, deployment setting and the reporting check
-- ---------------------------------------------------------------------------
create function activation.require_operator()
returns text language plpgsql stable security definer set search_path = ''
as $$
declare v_login text := session_user::text;
begin
  if not pg_catalog.pg_has_role(v_login, 'activation_gateway', 'USAGE')
     or not exists (select 1 from activation.operators o where o.login_name = v_login and o.active) then
    raise exception 'not an active platform activation operator' using errcode = '42501';
  end if;
  return v_login;
end;
$$;

-- Effective setting. Absent, unreadable or production: enforce (fail closed).
create function activation.deployment_current()
returns table (environment text, enforcement text, configured boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare v activation.deployment_settings;
begin
  select * into v from activation.deployment_settings d order by d.id desc limit 1;
  if v.id is null then
    return query select 'production'::text, 'enforce'::text, false;
    return;
  end if;
  return query select v.environment,
    case when v.environment = 'production' or v.enforcement is distinct from 'observe' then 'enforce' else 'observe' end,
    true;
end;
$$;

-- Database owner only (provisioning). Recorded, never edited.
create function activation.deployment_configure(p_environment text, p_enforcement text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into activation.deployment_settings (environment, enforcement, reason)
  values (p_environment, p_enforcement, p_reason);
exception when check_violation then
  raise exception 'invalid deployment setting (production always enforces)' using errcode = '22023';
end;
$$;

-- Reporting check for the guest page (no lock).
create function activation.reporting_open(p_building_id uuid)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select d.enforcement from activation.deployment_current() d) = 'observe' then
    return true;
  end if;
  return exists (select 1 from activation.building_states s where s.building_id = p_building_id and s.state = 'active');
end;
$$;

-- Authoritative check inside the submission transaction. FOR SHARE: a deactivation (UPDATE)
-- waits until in-flight submissions commit, and a submission that waited sees the new state.
create function activation.reporting_open_locked(p_building_id uuid)
returns boolean language plpgsql volatile security definer set search_path = ''
as $$
declare v_state text;
begin
  if (select d.enforcement from activation.deployment_current() d) = 'observe' then
    return true;
  end if;
  select s.state into v_state from activation.building_states s where s.building_id = p_building_id for share;
  return v_state is not distinct from 'active';
end;
$$;

-- State and most recent event, for status and warnings (EXECUTE to postgres).
create function activation.state_internal(p_building_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'state', coalesce(s.state, 'not_activated'),
    'changed_at', s.changed_at, 'changed_by', s.changed_by_login,
    'last_action', e.action, 'last_reason', e.reason)
  from (select 1) one
  left join activation.building_states s on s.building_id = p_building_id
  left join activation.events e on e.id = s.last_event_id
$$;

reset role;

-- ---------------------------------------------------------------------------
-- Prerequisites, overview and warnings (owned by postgres; EXECUTE to activation_owner only)
-- ---------------------------------------------------------------------------
create function private.activation_building_org(p_building_id uuid)
returns uuid language sql stable security definer set search_path = ''
as $$ select b.organization_id from public.buildings b where b.id = p_building_id $$;

create function private.activation_buildings()
returns table (organization_slug text, organization_id uuid, building_id uuid, building_name text)
language sql stable security definer set search_path = ''
as $$
  select o.slug, o.id, b.id, b.name from public.buildings b join public.organizations o on o.id = b.organization_id
  order by o.slug, b.name
$$;

-- The three facts, evaluated now. Attestations are reported as attested (by a person), never as
-- verified. In production all five attestations are required; elsewhere they are recorded only.
create function private.activation_prerequisites(p_building_id uuid, p_environment text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_commercial jsonb := commercial.activation_summary(p_building_id);
  v_readiness jsonb := readiness.activation_summary(p_building_id);
  v_now jsonb := private.building_operations_snapshot(p_building_id);
  v_required text[] := array['accessibility_review', 'hosted_validation', 'legal_review', 'recovery_drill', 'security_review'];
  v_acc public.building_activations;
  v_acceptance jsonb;
  v_missing jsonb;
  v_readiness_met boolean;
begin
  select * into v_acc from public.building_activations a where a.building_id = p_building_id and a.withdrawn_at is null;
  v_acceptance := case when v_acc.id is null
    then pg_catalog.jsonb_build_object('present', false, 'met', false)
    else pg_catalog.jsonb_build_object('present', true, 'acceptance_id', v_acc.id, 'accepted_at', v_acc.accepted_at,
      'checklist_complete', coalesce((v_acc.checklist ->> 'complete')::boolean, false),
      'stale', v_acc.fingerprint <> (v_now ->> 'fingerprint'),
      'met', coalesce((v_acc.checklist ->> 'complete')::boolean, false) and v_acc.fingerprint = (v_now ->> 'fingerprint'))
    end;
  v_missing := case when p_environment = 'production'
    then coalesce((select pg_catalog.jsonb_agg(k order by k) from pg_catalog.unnest(v_required) k
                   where not coalesce(v_readiness -> 'attested', '[]'::jsonb) ? k), '[]'::jsonb)
    else '[]'::jsonb end;
  v_readiness_met := coalesce((v_readiness ->> 'verified_checks_passed')::boolean, false)
                     and pg_catalog.jsonb_array_length(v_missing) = 0;
  v_readiness := v_readiness || pg_catalog.jsonb_build_object(
    'attestations_required', p_environment = 'production',
    'attestations_missing', v_missing,
    'attestation_meaning', 'attested by a named person, not verified by the system',
    'met', v_readiness_met);
  v_commercial := v_commercial || pg_catalog.jsonb_build_object('met', coalesce((v_commercial ->> 'valid')::boolean, false));
  return pg_catalog.jsonb_build_object(
    'commercial', v_commercial,
    'customer_acceptance', v_acceptance,
    'technical_readiness', v_readiness,
    'met', (v_commercial ->> 'met')::boolean and (v_acceptance ->> 'met')::boolean and v_readiness_met);
end;
$$;

-- State, effective deployment setting, prerequisites now, and warnings. Warnings never change
-- the state; for an active building they say what an authorised person should look at.
create function private.activation_overview(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_dep record;
  v_state jsonb := activation.state_internal(p_building_id);
  v_pre jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_active boolean;
begin
  select * into v_dep from activation.deployment_current();
  v_pre := private.activation_prerequisites(p_building_id, v_dep.environment);
  v_active := v_state ->> 'state' = 'active';
  if v_active then
    if not (v_pre #>> '{commercial,met}')::boolean then
      v_warnings := v_warnings || '["commercial_configuration_not_current"]'::jsonb;
    end if;
    if coalesce((v_pre #>> '{commercial,above_contracted}')::boolean, false) then
      v_warnings := v_warnings || '["capacity_above_contracted"]'::jsonb;
    end if;
    if not (v_pre #>> '{customer_acceptance,present}')::boolean then
      v_warnings := v_warnings || '["customer_acceptance_withdrawn"]'::jsonb;
    elsif (v_pre #>> '{customer_acceptance,stale}')::boolean then
      v_warnings := v_warnings || '["customer_acceptance_stale_renewal_recommended"]'::jsonb;
    end if;
    if not (v_pre #>> '{technical_readiness,present}')::boolean then
      v_warnings := v_warnings || '["technical_readiness_withdrawn"]'::jsonb;
    elsif not (v_pre #>> '{technical_readiness,met}')::boolean then
      v_warnings := v_warnings || '["technical_readiness_not_passing"]'::jsonb;
    end if;
  end if;
  return pg_catalog.jsonb_build_object(
    'building_id', p_building_id,
    'state', v_state ->> 'state',
    'changed_at', v_state -> 'changed_at', 'changed_by', v_state -> 'changed_by',
    'last_action', v_state -> 'last_action', 'last_reason', v_state -> 'last_reason',
    'environment', v_dep.environment, 'enforcement', v_dep.enforcement, 'setting_recorded', v_dep.configured,
    'reporting_available', v_dep.enforcement = 'observe' or v_active,
    'prerequisites_now', v_pre,
    'warnings', v_warnings,
    'warnings_meaning', 'Informational. Warnings never deactivate reporting; only an authorised, audited deactivation does.');
end;
$$;

revoke execute on function private.activation_building_org(uuid) from public, anon, authenticated;
revoke execute on function private.activation_buildings() from public, anon, authenticated;
revoke execute on function private.activation_prerequisites(uuid, text) from public, anon, authenticated;
revoke execute on function private.activation_overview(uuid) from public, anon, authenticated;
grant execute on function private.activation_building_org(uuid) to activation_owner;
grant execute on function private.activation_buildings() to activation_owner;
grant execute on function private.activation_prerequisites(uuid, text) to activation_owner;
grant execute on function private.activation_overview(uuid) to activation_owner;

-- ---------------------------------------------------------------------------
-- Operator functions (activation_owner; EXECUTE to activation_gateway)
-- ---------------------------------------------------------------------------
set role activation_owner;

create function activation.operator_register(p_login text, p_display_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_roles r where r.rolname = p_login)
     or not pg_catalog.pg_has_role(p_login, 'activation_gateway', 'USAGE') then
    raise exception 'login % is not a member of activation_gateway', p_login using errcode = '22023';
  end if;
  insert into activation.operators (login_name, display_name) values (p_login, p_display_name);
end;
$$;

create function activation.operator_deactivate(p_login text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update activation.operators
  set active = false, deactivated_at = pg_catalog.now(), deactivated_by_login = session_user, deactivation_reason = p_reason
  where login_name = p_login and active;
  if not found then raise exception 'no active activation operator %', p_login using errcode = '22023'; end if;
end;
$$;

create function activation.whoami()
returns text language plpgsql stable security definer set search_path = ''
as $$ begin return activation.require_operator(); end; $$;

create function activation.buildings()
returns table (organization_slug text, organization_id uuid, building_id uuid, building_name text, state text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform activation.require_operator();
  return query
    select b.organization_slug, b.organization_id, b.building_id, b.building_name, coalesce(s.state, 'not_activated')
    from private.activation_buildings() b left join activation.building_states s on s.building_id = b.building_id;
end;
$$;

create function activation.status(p_organization_id uuid, p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform activation.require_operator();
  if private.activation_building_org(p_building_id) is distinct from p_organization_id then
    raise exception 'building does not belong to that organisation' using errcode = '42501';
  end if;
  return private.activation_overview(p_building_id);
end;
$$;

create function activation.history(p_organization_id uuid, p_building_id uuid)
returns table (id bigint, action text, from_state text, to_state text, login_name text, occurred_at timestamptz,
               environment text, enforcement text, reason text, customer_authorization_ref text,
               offboarding_ref text, incident_ref text, basis jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform activation.require_operator();
  if private.activation_building_org(p_building_id) is distinct from p_organization_id then
    raise exception 'building does not belong to that organisation' using errcode = '42501';
  end if;
  return query
    select e.id, e.action, e.from_state, e.to_state, e.login_name, e.occurred_at, e.environment, e.enforcement,
           e.reason, e.customer_authorization_ref, e.offboarding_ref, e.incident_ref, e.basis
    from activation.events e where e.building_id = p_building_id order by e.id;
end;
$$;

-- Activation or reactivation. Serialised per building (advisory lock, then the row lock taken by
-- the state write). Prerequisites are evaluated inside the same transaction and their record
-- identifiers stored as the basis.
create function activation.activate(p_organization_id uuid, p_building_id uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_login text := activation.require_operator();
  v_dep record;
  v_current activation.building_states;
  v_from text;
  v_pre jsonb;
  v_event bigint;
  v_failed text[];
begin
  if p_building_id is null or private.activation_building_org(p_building_id) is distinct from p_organization_id then
    raise exception 'building does not belong to that organisation' using errcode = '42501';
  end if;
  if p_reason is null or char_length(p_reason) not between 3 and 500 then
    raise exception 'a reason (3 to 500 characters) is required' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('activation:' || p_building_id::text, 0));
  select * into v_current from activation.building_states s where s.building_id = p_building_id for update;
  v_from := coalesce(v_current.state, 'not_activated');
  if v_from = 'active' then
    raise exception 'building is already active' using errcode = 'AC002';
  end if;
  select * into v_dep from activation.deployment_current();
  v_pre := private.activation_prerequisites(p_building_id, v_dep.environment);
  if not (v_pre ->> 'met')::boolean then
    v_failed := array_remove(array[
      case when not (v_pre #>> '{commercial,met}')::boolean then 'commercial configuration' end,
      case when not (v_pre #>> '{customer_acceptance,met}')::boolean then 'customer operational acceptance' end,
      case when not (v_pre #>> '{technical_readiness,met}')::boolean then 'technical readiness' end], null);
    raise exception 'activation prerequisites not met: %', array_to_string(v_failed, ', ')
      using errcode = 'AC001', detail = v_pre::text;
  end if;
  insert into activation.events (organization_id, building_id, action, from_state, to_state, environment, enforcement, reason, basis)
  values (p_organization_id, p_building_id, case when v_from = 'deactivated' then 'reactivate' else 'activate' end,
          v_from, 'active', v_dep.environment, v_dep.enforcement, p_reason,
          pg_catalog.jsonb_build_object(
            'commercial', pg_catalog.jsonb_build_object(
              'subscription_id', v_pre #> '{commercial,subscription_id}', 'agreement_id', v_pre #> '{commercial,agreement_id}',
              'agreement_status', v_pre #> '{commercial,agreement_status}', 'plan', v_pre #> '{commercial,plan}',
              'plan_version', v_pre #> '{commercial,plan_version}', 'local_date', v_pre #> '{commercial,local_date}'),
            'customer_acceptance', pg_catalog.jsonb_build_object(
              'acceptance_id', v_pre #> '{customer_acceptance,acceptance_id}', 'accepted_at', v_pre #> '{customer_acceptance,accepted_at}'),
            'technical_readiness', pg_catalog.jsonb_build_object(
              'readiness_id', v_pre #> '{technical_readiness,readiness_id}', 'recorded_at', v_pre #> '{technical_readiness,recorded_at}',
              'recorded_by', v_pre #> '{technical_readiness,recorded_by}',
              'verified_checks', v_pre #> '{technical_readiness,verified_checks}',
              'attested_not_verified', v_pre #> '{technical_readiness,attested}',
              'attestations_required', v_pre #> '{technical_readiness,attestations_required}')))
  returning id into v_event;
  if v_current.building_id is null then
    insert into activation.building_states (building_id, organization_id, state, last_event_id)
    values (p_building_id, p_organization_id, 'active', v_event);
  else
    update activation.building_states
    set state = 'active', changed_at = pg_catalog.now(), changed_by_login = v_login, last_event_id = v_event
    where building_id = p_building_id;
  end if;
  return pg_catalog.jsonb_build_object('event_id', v_event, 'state', 'active', 'from_state', v_from);
end;
$$;

-- Planned deactivation: reason, customer authorisation reference and offboarding reference.
-- Emergency security deactivation: reason and incident reference. Location codes, tickets,
-- tracking and history are untouched.
create function activation.deactivate(
  p_organization_id uuid, p_building_id uuid, p_kind text, p_reason text,
  p_customer_authorization_ref text default null, p_offboarding_ref text default null, p_incident_ref text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_login text := activation.require_operator();
  v_dep record;
  v_current activation.building_states;
  v_event bigint;
begin
  if p_building_id is null or private.activation_building_org(p_building_id) is distinct from p_organization_id then
    raise exception 'building does not belong to that organisation' using errcode = '42501';
  end if;
  if p_reason is null or char_length(p_reason) not between 3 and 500 then
    raise exception 'a reason (3 to 500 characters) is required' using errcode = '22023';
  end if;
  if p_kind = 'planned' then
    if char_length(coalesce(p_customer_authorization_ref, '')) < 3 or char_length(coalesce(p_offboarding_ref, '')) < 3 then
      raise exception 'planned deactivation needs the customer authorisation reference and the offboarding reference'
        using errcode = '22023';
    end if;
  elsif p_kind = 'emergency_security' then
    if char_length(coalesce(p_incident_ref, '')) < 3 then
      raise exception 'emergency security deactivation needs an incident reference' using errcode = '22023';
    end if;
  else
    raise exception 'kind must be planned or emergency_security' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('activation:' || p_building_id::text, 0));
  select * into v_current from activation.building_states s where s.building_id = p_building_id for update;
  if v_current.state is distinct from 'active' then
    raise exception 'building is not active' using errcode = 'AC002';
  end if;
  select * into v_dep from activation.deployment_current();
  insert into activation.events (organization_id, building_id, action, from_state, to_state, environment, enforcement,
                                 reason, customer_authorization_ref, offboarding_ref, incident_ref)
  values (p_organization_id, p_building_id,
          case when p_kind = 'planned' then 'deactivate_planned' else 'deactivate_emergency' end,
          'active', 'deactivated', v_dep.environment, v_dep.enforcement, p_reason,
          case when p_kind = 'planned' then p_customer_authorization_ref end,
          case when p_kind = 'planned' then p_offboarding_ref end,
          case when p_kind = 'emergency_security' then p_incident_ref end)
  returning id into v_event;
  update activation.building_states
  set state = 'deactivated', changed_at = pg_catalog.now(), changed_by_login = v_login, last_event_id = v_event
  where building_id = p_building_id;
  return pg_catalog.jsonb_build_object('event_id', v_event, 'state', 'deactivated', 'from_state', 'active');
end;
$$;

-- Grants, issued by the owner (a non-owner's grant would silently do nothing).
revoke all on all tables in schema activation from public, anon, authenticated, service_role;
revoke execute on all functions in schema activation from public, anon, authenticated, service_role;
grant execute on function activation.whoami(), activation.buildings(), activation.status(uuid, uuid),
  activation.history(uuid, uuid), activation.activate(uuid, uuid, text),
  activation.deactivate(uuid, uuid, text, text, text, text, text) to activation_gateway;
grant execute on function activation.operator_register(text, text), activation.operator_deactivate(text, text),
  activation.deployment_configure(text, text, text), activation.deployment_current(),
  activation.reporting_open(uuid), activation.reporting_open_locked(uuid), activation.state_internal(uuid) to postgres;
-- Future functions in this schema never get PUBLIC execute by default (COMM-001 S6 pattern).
alter default privileges for role activation_owner revoke execute on functions from public;
reset role;
revoke create on schema activation from activation_owner;

-- ---------------------------------------------------------------------------
-- Go-live summary: now also shows the activation state and warnings
-- ---------------------------------------------------------------------------
create or replace function private.building_go_live_status_internal(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_commercial jsonb := commercial.subscription_summary(p_building_id);
  v_readiness jsonb := readiness.current_summary(p_building_id);
  v_now jsonb := private.building_operations_snapshot(p_building_id);
  v_acc public.building_activations;
  v_acceptance jsonb;
  v_overview jsonb := private.activation_overview(p_building_id);
begin
  select * into v_acc from public.building_activations a where a.building_id = p_building_id and a.withdrawn_at is null;
  v_acceptance := case when v_acc.id is null then pg_catalog.jsonb_build_object('present', false)
    else pg_catalog.jsonb_build_object('present', true, 'accepted_at', v_acc.accepted_at,
      'checklist_complete_at_acceptance', coalesce((v_acc.checklist ->> 'complete')::boolean, false),
      'stale', v_acc.fingerprint <> (v_now ->> 'fingerprint')) end;
  return pg_catalog.jsonb_build_object(
    'building_id', p_building_id,
    'enforced', false,
    'meaning', 'Informational only. These three records do not open or close reporting by themselves; only an explicit, audited platform activation does (see "activation").',
    'commercial', v_commercial,
    'customer_acceptance', v_acceptance,
    'technical_readiness', v_readiness,
    'activation', pg_catalog.jsonb_build_object(
      'state', v_overview -> 'state', 'reporting_available', v_overview -> 'reporting_available',
      'environment', v_overview -> 'environment', 'enforcement', v_overview -> 'enforcement',
      'warnings', v_overview -> 'warnings', 'warnings_meaning', v_overview -> 'warnings_meaning'),
    'all_three_recorded',
      coalesce((v_commercial ->> 'effective_subscription')::boolean, false)
      and v_acc.id is not null and coalesce((v_acc.checklist ->> 'complete')::boolean, false)
      and v_acc.fingerprint = (v_now ->> 'fingerprint')
      and coalesce((v_readiness ->> 'verified_checks_passed')::boolean, false));
end;
$$;

-- ---------------------------------------------------------------------------
-- Intake: the guest page lookup and the authoritative submission
-- ---------------------------------------------------------------------------

-- 'reporting_unavailable': a valid sign for a building that is not open for reporting. The page
-- shows building identity and approved emergency guidance only (no categories, no form).
create or replace function intake.resolve_location(p_location_token_hash bytea)
returns table (availability text, building_name text, location_label text, categories jsonb, emergency_message text, emergency_phone text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_token public.location_tokens;
  v_space public.spaces;
begin
  if p_location_token_hash is null or octet_length(p_location_token_hash) <> 32 then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb, null::text, null::text;
    return;
  end if;
  select * into v_token from public.location_tokens t where t.token_hash = p_location_token_hash and t.status = 'active';
  if not found then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb, null::text, null::text;
    return;
  end if;
  select * into v_space from public.spaces s where s.id = v_token.space_id;
  if not v_space.is_reportable then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb, null::text, null::text;
    return;
  end if;
  if not activation.reporting_open(v_token.building_id) then
    return query
      select 'reporting_unavailable'::text, b.name, coalesce(v_token.public_label, f.label || ' · ' || v_space.name),
        null::jsonb, b.emergency_message, b.emergency_phone
      from public.buildings b join public.floors f on f.id = v_space.floor_id
      where b.id = v_token.building_id;
    return;
  end if;
  return query
    select 'available'::text, b.name, coalesce(v_token.public_label, f.label || ' · ' || v_space.name),
      coalesce((select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label) order by c.sort_order, c.label)
                from public.issue_categories c where c.organization_id = v_token.organization_id and c.is_active), '[]'::jsonb),
      b.emergency_message, b.emergency_phone
    from public.buildings b join public.floors f on f.id = v_space.floor_id
    where b.id = v_token.building_id;
end;
$$;

-- The deployment environment the database was provisioned for; the app compares it with its own
-- (a production app refuses reporting against a database not recorded as production).
create function intake.deployment_environment()
returns text language sql stable security definer set search_path = ''
as $$ select d.environment from activation.deployment_current() d $$;
revoke execute on function intake.deployment_environment() from public, anon, authenticated, service_role;
grant execute on function intake.deployment_environment() to intake_gateway;

-- Unchanged except for the activation check (IN007), placed AFTER the idempotency lookup (a
-- retry of a report that already exists returns that same report truthfully, even after
-- deactivation; it never creates a second one) and BEFORE any rate-limit, ticket or other write.
create or replace function intake.submit_report(p_location_token_hash bytea, p_tracking_token_hash bytea, p_idempotency_key uuid, p_source_hash bytea, p_category_key text, p_description text, p_reporter_name text default null::text, p_reporter_email text default null::text, p_reporter_phone text default null::text, p_photo_data bytea[] default '{}'::bytea[], p_photo_types text[] default '{}'::text[], p_photo_widths integer[] default '{}'::integer[], p_photo_heights integer[] default '{}'::integer[])
returns table (reference text, replayed boolean)
language plpgsql security definer set search_path = ''
as $$
declare
  v_token public.location_tokens;
  v_space public.spaces;
  v_category_id uuid;
  v_fingerprint bytea;
  v_existing intake.submissions;
  v_ticket_id uuid;
  v_reference text;
  v_source text;
  v_location text;
  v_attempt integer := 0;
  v_photo_count integer := coalesce(pg_catalog.cardinality(p_photo_data), 0);
  v_photo_hashes text := '';
  v_attachment_id uuid;
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_description text := pg_catalog.btrim(p_description);
  v_name text := nullif(pg_catalog.btrim(p_reporter_name), '');
  v_email text := nullif(pg_catalog.lower(pg_catalog.btrim(p_reporter_email)), '');
  v_phone text := nullif(pg_catalog.btrim(p_reporter_phone), '');
begin
  if p_location_token_hash is null or octet_length(p_location_token_hash) <> 32
     or p_tracking_token_hash is null or octet_length(p_tracking_token_hash) <> 32
     or p_source_hash is null or octet_length(p_source_hash) <> 32
     or p_idempotency_key is null then
    raise exception 'invalid request' using errcode = 'IN004';
  end if;
  if v_description is null or char_length(v_description) not between 3 and 2000
     or (v_name is not null and char_length(v_name) > 120)
     or (v_email is not null and (char_length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
     or (v_phone is not null and v_phone !~ '^\+?[0-9 ()-]{7,20}$') then
    raise exception 'invalid report' using errcode = 'IN004';
  end if;
  if v_photo_count > 3
     or coalesce(pg_catalog.cardinality(p_photo_types), 0) <> v_photo_count
     or coalesce(pg_catalog.cardinality(p_photo_widths), 0) <> v_photo_count
     or coalesce(pg_catalog.cardinality(p_photo_heights), 0) <> v_photo_count then
    raise exception 'invalid attachments' using errcode = 'IN006';
  end if;
  for i in 1..v_photo_count loop
    if p_photo_data[i] is null or octet_length(p_photo_data[i]) not between 1 and 5242880
       or p_photo_types[i] not in ('image/jpeg', 'image/png', 'image/webp')
       or p_photo_widths[i] not between 1 and 8000 or p_photo_heights[i] not between 1 and 8000 then
      raise exception 'invalid attachments' using errcode = 'IN006';
    end if;
    v_photo_hashes := v_photo_hashes || pg_catalog.encode(extensions.digest(p_photo_data[i], 'sha256'), 'hex');
  end loop;

  select * into v_token from public.location_tokens t
    where t.token_hash = p_location_token_hash and t.status = 'active';
  if not found then
    raise exception 'location unavailable' using errcode = 'IN001';
  end if;
  select * into v_space from public.spaces s where s.id = v_token.space_id;
  if not v_space.is_reportable then
    raise exception 'location unavailable' using errcode = 'IN001';
  end if;

  v_source := pg_catalog.encode(p_source_hash, 'hex');
  v_location := v_token.id::text;
  v_fingerprint := extensions.digest(
    pg_catalog.concat_ws(E'\x1f', v_token.id::text, p_category_key, v_description, v_name, v_email, v_phone, v_photo_hashes),
    'sha256');

  perform pg_catalog.pg_advisory_xact_lock(
    ('x' || pg_catalog.substr(pg_catalog.md5(p_idempotency_key::text), 1, 16))::bit(64)::bigint);
  select * into v_existing from intake.submissions s where s.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.fingerprint <> v_fingerprint or v_existing.location_token_id <> v_token.id then
      raise exception 'idempotency key reused' using errcode = 'IN005';
    end if;
    if not intake.rate_limit_hit('source', v_source) then
      raise exception 'rate limited' using errcode = 'IN002';
    end if;
    -- Lost-response recovery: same ticket, a fresh tracking capability for this client.
    insert into public.tracking_tokens (organization_id, ticket_id, token_hash)
    values (v_existing.organization_id, v_existing.ticket_id, p_tracking_token_hash);
    return query select t.reference, true from public.tickets t where t.id = v_existing.ticket_id;
    return;
  end if;

  -- ACTIVATION-001: a new report needs a building open for reporting (authoritative check).
  if not activation.reporting_open_locked(v_token.building_id) then
    raise exception 'reporting not available' using errcode = 'IN007';
  end if;

  if not intake.rate_limit_hit('location', v_location)
     or not intake.rate_limit_hit('source', v_source)
     or not intake.rate_limit_hit('source_location', v_source || ':' || v_location)
     or not intake.rate_limit_hit('organization', v_token.organization_id::text) then
    raise exception 'rate limited' using errcode = 'IN002';
  end if;

  select c.id into v_category_id from public.issue_categories c
    where c.organization_id = v_token.organization_id and c.key = p_category_key and c.is_active;
  if not found then
    raise exception 'invalid category' using errcode = 'IN003';
  end if;

  loop
    v_attempt := v_attempt + 1;
    v_reference := 'R-' || (
      select pg_catalog.string_agg(pg_catalog.substr(v_alphabet, (pg_catalog.get_byte(r.b, i) % 32) + 1, 1), '' order by i)
      from (select extensions.gen_random_bytes(6) as b) r, pg_catalog.generate_series(0, 5) as i
    );
    begin
      insert into public.tickets (
        organization_id, building_id, space_id, category_id, reference, source, description,
        reporter_name, reporter_email, reporter_phone, tenant_company_id_at_report, location_token_id
      ) values (
        v_token.organization_id, v_token.building_id, v_token.space_id, v_category_id, v_reference,
        'guest_qr', v_description, v_name, v_email, v_phone,
        private.attributed_tenant(v_space.id, pg_catalog.now()), v_token.id
      ) returning id into v_ticket_id;
      exit;
    exception when unique_violation then
      if v_attempt >= 5 then raise; end if;
    end;
  end loop;

  for i in 1..v_photo_count loop
    insert into public.ticket_attachments (
      organization_id, ticket_id, storage_path, content_type, byte_size, sha256, status, validated_at, width, height
    ) values (
      v_token.organization_id, v_ticket_id, 'db/' || pg_catalog.gen_random_uuid(), p_photo_types[i],
      octet_length(p_photo_data[i]), extensions.digest(p_photo_data[i], 'sha256'), 'validated', pg_catalog.now(),
      p_photo_widths[i], p_photo_heights[i]
    ) returning id into v_attachment_id;
    insert into public.ticket_attachment_content (attachment_id, organization_id, content)
    values (v_attachment_id, v_token.organization_id, p_photo_data[i]);
  end loop;

  insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_kind, data)
  values (v_token.organization_id, v_ticket_id, 'ticket.reported', 'public', 'guest',
          pg_catalog.jsonb_build_object('source', 'guest_qr',
                                        'has_contact', (v_email is not null or v_phone is not null),
                                        'photos', v_photo_count));
  insert into public.tracking_tokens (organization_id, ticket_id, token_hash)
  values (v_token.organization_id, v_ticket_id, p_tracking_token_hash);
  insert into intake.submissions (idempotency_key, organization_id, ticket_id, location_token_id, fingerprint)
  values (p_idempotency_key, v_token.organization_id, v_ticket_id, v_token.id, v_fingerprint);

  return query select v_reference, false;
end;
$$;
