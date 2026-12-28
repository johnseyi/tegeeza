-- COMM-001 (approved 2026-12-14): commercial foundation.
--
-- Ownership and privilege design (docs/proposals/COMM001_SCHEMA_REVIEW.md §6):
--
--   commercial_owner    NOLOGIN, NOBYPASSRLS. Owns every table and function in schema `commercial`.
--                       Forced RLS applies to it too; explicit policies below say what it may do.
--                       It reads operational data only through the narrow private.commercial_*
--                       helpers (identifiers and counts, never requests or contact details).
--   commercial_gateway  NOLOGIN. EXECUTE on the operator functions only. No table privileges.
--   op_<name>           One personal LOGIN role per operator (created per environment by the
--                       database owner), member of commercial_gateway with INHERIT and without
--                       SET. Must also be an active row in commercial.operators.
--
-- Audit identity is session_user (database authentication). No function takes an actor.
-- Nothing here is called by intake, tracking, the maintenance workflow, space creation or
-- location codes: capacity discrepancies and agreement status never restrict service.

-- ---------------------------------------------------------------------------
-- Roles and schema
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'commercial_owner') then
    create role commercial_owner nologin noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'commercial_gateway') then
    create role commercial_gateway nologin noinherit nobypassrls;
  end if;
end $$;
grant commercial_owner to postgres with inherit false, set true;
grant commercial_gateway to postgres with inherit false, set true;

create schema commercial authorization postgres;
revoke all on schema commercial from public;
grant usage, create on schema commercial to commercial_owner;
grant usage on schema commercial to commercial_gateway;

-- Foreign keys into the core schema (checked by the database, not only by the CLI).
grant references (id) on public.organizations to commercial_owner;
grant references (organization_id, id) on public.buildings to commercial_owner;
grant references (organization_id, building_id, id) on public.spaces to commercial_owner;

-- ---------------------------------------------------------------------------
-- Narrow read helpers into the core schema (owned by postgres, EXECUTE to commercial_owner only)
-- ---------------------------------------------------------------------------
grant usage on schema private to commercial_owner;

create function private.commercial_organizations()
returns table (id uuid, slug text, name text)
language sql stable security definer set search_path = ''
as $$ select o.id, o.slug, o.name from public.organizations o order by o.slug $$;

create function private.commercial_buildings(p_organization_id uuid)
returns table (id uuid, organization_id uuid, name text, local_date date)
language sql stable security definer set search_path = ''
as $$
  select b.id, b.organization_id, b.name, (pg_catalog.now() at time zone b.timezone)::date
  from public.buildings b
  where b.organization_id = p_organization_id
  order by b.name
$$;

create function private.commercial_building(p_building_id uuid)
returns table (id uuid, organization_id uuid, name text, local_date date)
language sql stable security definer set search_path = ''
as $$
  select b.id, b.organization_id, b.name, (pg_catalog.now() at time zone b.timezone)::date
  from public.buildings b where b.id = p_building_id
$$;

-- Space identifiers, names and kinds for one building: what unit classification needs.
create function private.commercial_spaces(p_building_id uuid)
returns table (space_id uuid, floor_label text, space_name text, kind text, is_reportable boolean)
language sql stable security definer set search_path = ''
as $$
  select s.id, f.label, s.name, s.kind::text, s.is_reportable
  from public.spaces s
  join public.floors f on f.id = s.floor_id and f.organization_id = s.organization_id
  where s.building_id = p_building_id
  order by f.sort_order, f.label, s.name
$$;

revoke execute on function private.commercial_organizations() from public, anon, authenticated;
revoke execute on function private.commercial_buildings(uuid) from public, anon, authenticated;
revoke execute on function private.commercial_building(uuid) from public, anon, authenticated;
revoke execute on function private.commercial_spaces(uuid) from public, anon, authenticated;
grant execute on function private.commercial_organizations() to commercial_owner;
grant execute on function private.commercial_buildings(uuid) to commercial_owner;
grant execute on function private.commercial_building(uuid) to commercial_owner;
grant execute on function private.commercial_spaces(uuid) to commercial_owner;

-- ---------------------------------------------------------------------------
-- Everything below is created by, and owned by, commercial_owner.
-- ---------------------------------------------------------------------------
set role commercial_owner;

create table commercial.operators (
  login_name text primary key check (login_name ~ '^op_[a-z0-9_]{2,40}$'),
  display_name text not null check (char_length(display_name) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  deactivated_at timestamptz,
  check (active = (deactivated_at is null))
);

create table commercial.capabilities (
  key text primary key check (key ~ '^(core|optional|planned)\.[a-z_]{3,60}$'),
  status text not null check (status in ('core', 'optional', 'planned')),
  scope text not null check (scope in ('building', 'organization')),
  name text not null check (char_length(name) between 1 and 120),
  description text not null check (char_length(description) between 1 and 500),
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  check (split_part(key, '.', 1) = status)
);

-- Versioned plans. Standard plans carry their unit range and list price; Enterprise is
-- negotiated (no range, no list price) and is available whatever the building size.
create table commercial.plans (
  id uuid primary key default gen_random_uuid(),
  key text not null check (key in ('essential', 'professional', 'business', 'enterprise')),
  version integer not null check (version >= 1),
  name text not null check (char_length(name) between 1 and 120),
  unit_min integer,
  unit_max integer,
  list_monthly_ugx bigint,
  annual_discount_pct numeric(5, 2) not null default 0 check (annual_discount_pct between 0 and 50),
  published boolean not null default false,
  retired_at timestamptz,
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  unique (key, version),
  constraint plans_terms_by_kind check (
    (key = 'enterprise' and unit_min is null and unit_max is null and list_monthly_ugx is null)
    or (key <> 'enterprise' and unit_min >= 1 and unit_max >= unit_min and list_monthly_ugx > 0)
  )
);

create table commercial.plan_capabilities (
  plan_id uuid not null references commercial.plans (id) on delete restrict,
  capability_key text not null references commercial.capabilities (key) on delete restrict,
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  primary key (plan_id, capability_key)
);

-- One master agreement per customer organisation at a time. Dates are half-open:
-- [starts_on, ends_on). Early termination keeps the contracted end and adds terminated_on.
create table commercial.agreements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  status text not null default 'setup'
    check (status in ('setup', 'pilot', 'active', 'renewal_pending', 'grace', 'ended')),
  billing_preference text not null check (billing_preference in ('monthly', 'annual')),
  starts_on date not null,
  ends_on date,
  terminated_on date,
  termination_reason text check (termination_reason is null or char_length(termination_reason) between 3 and 300),
  grace_days integer not null default 30 check (grace_days between 0 and 365),
  export_window_days integer not null default 90 check (export_window_days between 0 and 730),
  ended_at timestamptz,
  notes text check (notes is null or char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  check (ends_on is null or ends_on > starts_on),
  check (terminated_on is null or (terminated_on >= starts_on and (ends_on is null or terminated_on <= ends_on))),
  check ((terminated_on is null) = (termination_reason is null)),
  check ((status = 'ended') = (ended_at is not null))
);
create unique index agreements_one_open_per_org on commercial.agreements (organization_id)
  where status <> 'ended';

-- Building subscriptions. Half-open [effective_from, effective_until); null until = open-ended.
-- On a plan change at date D the old row covers [from, D) and the new row [D, ...): the new plan
-- is effective from the start of D in the building's time zone. Overlaps are impossible
-- (exclusion constraint, safe under concurrent inserts). Cancelled rows (future subscriptions
-- withdrawn before they began) are kept and never effective.
create table commercial.building_subscriptions (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null,
  organization_id uuid not null,
  building_id uuid not null,
  plan_id uuid not null references commercial.plans (id) on delete restrict,
  contracted_units integer not null check (contracted_units >= 1),
  negotiated_monthly_ugx bigint check (negotiated_monthly_ugx is null or negotiated_monthly_ugx > 0),
  negotiated_discount_pct numeric(5, 2) check (negotiated_discount_pct is null or negotiated_discount_pct between 0 and 50),
  effective_from date not null,
  effective_until date,
  end_reason text check (end_reason is null or char_length(end_reason) between 3 and 300),
  cancelled_at timestamptz,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_until > effective_from),
  check ((cancelled_at is null) = (cancellation_reason is null)),
  constraint building_subscriptions_agreement_same_org
    foreign key (organization_id, agreement_id)
    references commercial.agreements (organization_id, id) on delete restrict,
  constraint building_subscriptions_building_same_org
    foreign key (organization_id, building_id)
    references public.buildings (organization_id, id) on delete restrict,
  constraint building_subscriptions_no_overlap
    exclude using gist (
      building_id with =,
      daterange(effective_from, effective_until, '[)') with &&
    ) where (cancelled_at is null)
);
create index building_subscriptions_agreement_idx on commercial.building_subscriptions (agreement_id);
create index building_subscriptions_plan_idx on commercial.building_subscriptions (plan_id);

-- Decision A: explicit agreed classification of a space for capacity. Absent a row (or with
-- 'default'), offices and shared offices count once each and every other kind is excluded.
-- 'suite' groups several physical rooms of one independently managed office suite: each
-- distinct suite_key counts once, so a suite is never double-counted.
create table commercial.unit_classifications (
  organization_id uuid not null,
  building_id uuid not null,
  space_id uuid not null,
  classification text not null check (classification in ('default', 'managed_unit', 'excluded', 'suite')),
  suite_key text check (suite_key is null or suite_key ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,59}$'),
  reason text not null check (char_length(reason) between 3 and 300),
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  updated_at timestamptz not null default now(),
  primary key (building_id, space_id),
  check ((classification = 'suite') = (suite_key is not null)),
  constraint unit_classifications_space_in_building
    foreign key (organization_id, building_id, space_id)
    references public.spaces (organization_id, building_id, id) on delete restrict
);

create table commercial.agreement_capabilities (
  agreement_id uuid not null references commercial.agreements (id) on delete restrict,
  capability_key text not null references commercial.capabilities (key) on delete restrict,
  granted boolean not null,
  reason text not null check (char_length(reason) between 3 and 300),
  created_at timestamptz not null default now(),
  created_by_login text not null default session_user,
  updated_at timestamptz not null default now(),
  primary key (agreement_id, capability_key)
);

-- Append-only audit of every commercial mutation (written by triggers, so direct writes by the
-- owner are audited too).
create table commercial.changes (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  operator_login text not null,
  entity text not null,
  entity_key text not null,
  action text not null check (action in ('insert', 'update')),
  reason text,
  before jsonb,
  after jsonb not null
);
create index changes_entity_idx on commercial.changes (entity, entity_key);

-- ---------------------------------------------------------------------------
-- Forced RLS with explicit owner policies (the owner is NOT assumed to bypass RLS).
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['operators', 'capabilities', 'plans', 'plan_capabilities', 'agreements',
                           'building_subscriptions', 'unit_classifications', 'agreement_capabilities']
  loop
    execute format('alter table commercial.%I enable row level security', t);
    execute format('alter table commercial.%I force row level security', t);
    execute format('create policy owner_select on commercial.%I for select to commercial_owner using (true)', t);
    execute format('create policy owner_insert on commercial.%I for insert to commercial_owner with check (true)', t);
    execute format('create policy owner_update on commercial.%I for update to commercial_owner using (true) with check (true)', t);
  end loop;
end $$;
alter table commercial.changes enable row level security;
alter table commercial.changes force row level security;
create policy owner_select on commercial.changes for select to commercial_owner using (true);
create policy owner_insert on commercial.changes for insert to commercial_owner with check (true);
-- No delete policy anywhere, and no update policy on changes.
revoke delete, truncate on all tables in schema commercial from commercial_owner;
revoke update on commercial.changes from commercial_owner;

-- ---------------------------------------------------------------------------
-- Trigger functions
-- ---------------------------------------------------------------------------
create function commercial.audit()
returns trigger language plpgsql set search_path = ''
as $$
declare
  v_after jsonb := pg_catalog.to_jsonb(new);
  v_key text;
  c text;
begin
  -- TG_ARGV: the key columns of the table.
  v_key := '';
  foreach c in array TG_ARGV loop
    v_key := v_key || case when v_key = '' then '' else '/' end || coalesce(v_after ->> c, '');
  end loop;
  insert into commercial.changes (operator_login, entity, entity_key, action, reason, before, after)
  values (session_user, TG_TABLE_NAME, v_key, pg_catalog.lower(TG_OP),
          nullif(pg_catalog.current_setting('commercial.reason', true), ''),
          case when TG_OP = 'UPDATE' then pg_catalog.to_jsonb(old) end, v_after);
  return null;
end;
$$;

create function commercial.refuse_delete()
returns trigger language plpgsql set search_path = ''
as $$
begin
  raise exception 'commercial records are never deleted (%)', TG_TABLE_NAME using errcode = '42501';
end;
$$;

create function commercial.touch()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at := pg_catalog.now(); return new; end; $$;

-- Plans: frozen once referenced (only published and retired_at may change). The plan row is
-- locked FOR UPDATE first, so a concurrent subscription insert (which takes KEY SHARE on the
-- plan through its foreign key) either commits first and is seen here, or waits for this change.
create function commercial.plans_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform 1 from commercial.plans p where p.id = old.id for update;
  if exists (select 1 from commercial.building_subscriptions s where s.plan_id = old.id) then
    if (to_jsonb(new) - array['published', 'retired_at']) <> (to_jsonb(old) - array['published', 'retired_at']) then
      raise exception 'plan version % v% is referenced by a subscription; create a new version', old.key, old.version
        using errcode = '42501';
    end if;
  end if;
  if old.retired_at is not null and new.retired_at is null then
    raise exception 'a retired plan version cannot be reinstated' using errcode = '22023';
  end if;
  if (new.id, new.key, new.version, new.created_at, new.created_by_login)
     is distinct from (old.id, old.key, old.version, old.created_at, old.created_by_login) then
    raise exception 'plan identity columns are immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

-- Plan capability composition is part of the version: optional building capabilities only, and
-- frozen once the version is referenced.
create function commercial.plan_capabilities_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'UPDATE' then
    raise exception 'plan capability records are immutable' using errcode = '42501';
  end if;
  perform 1 from commercial.plans p where p.id = new.plan_id for update;
  if exists (select 1 from commercial.building_subscriptions s where s.plan_id = new.plan_id) then
    raise exception 'plan version is referenced by a subscription; create a new version' using errcode = '42501';
  end if;
  if not exists (select 1 from commercial.capabilities c
                 where c.key = new.capability_key and c.status = 'optional' and c.scope = 'building') then
    raise exception 'only implemented optional building capabilities can be part of a plan (%)', new.capability_key
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create function commercial.agreement_capabilities_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'UPDATE' and (new.agreement_id, new.capability_key) is distinct from (old.agreement_id, old.capability_key) then
    raise exception 'agreement capability keys are immutable' using errcode = '42501';
  end if;
  if not exists (select 1 from commercial.capabilities c
                 where c.key = new.capability_key and c.status = 'optional' and c.scope = 'organization') then
    raise exception 'only implemented optional organisation capabilities can be granted (%)', new.capability_key
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create function commercial.capabilities_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if (new.key, new.status, new.scope) is distinct from (old.key, old.status, old.scope) then
    raise exception 'capability status and scope change only by reviewed migration' using errcode = '42501';
  end if;
  return new;
end;
$$;

create function commercial.agreements_guard()
returns trigger language plpgsql set search_path = ''
as $$
declare
  v_end date;
begin
  if TG_OP = 'INSERT' then
    if new.status <> 'setup' and new.status <> 'pilot' and new.status <> 'active' then
      raise exception 'a new agreement starts in setup, pilot or active' using errcode = '22023';
    end if;
    new.ended_at := case when new.status = 'ended' then pg_catalog.now() end;
    return new;
  end if;
  if (new.id, new.organization_id, new.created_at, new.created_by_login)
     is distinct from (old.id, old.organization_id, old.created_at, old.created_by_login) then
    raise exception 'agreement identity columns are immutable' using errcode = '42501';
  end if;
  if old.status = 'ended' and to_jsonb(new) - 'updated_at' <> to_jsonb(old) - 'updated_at' then
    raise exception 'an ended agreement is a historical record and cannot change' using errcode = '42501';
  end if;
  if old.terminated_on is not null and new.terminated_on is distinct from old.terminated_on then
    raise exception 'a termination date cannot be changed' using errcode = '42501';
  end if;
  if new.status <> old.status and not (
       (old.status = 'setup' and new.status in ('pilot', 'active', 'ended'))
    or (old.status = 'pilot' and new.status in ('active', 'ended'))
    or (old.status = 'active' and new.status in ('renewal_pending', 'grace', 'ended'))
    or (old.status = 'renewal_pending' and new.status in ('active', 'grace', 'ended'))
    or (old.status = 'grace' and new.status in ('active', 'ended'))) then
    raise exception 'agreement status % cannot become %', old.status, new.status using errcode = '22023';
  end if;
  if new.status = 'ended' and old.status <> 'ended' then
    -- Ending needs an end date, so no subscription is left open-ended after the agreement.
    if coalesce(new.terminated_on, new.ends_on) is null then
      raise exception 'set an end date (or terminate) before ending the agreement' using errcode = '22023';
    end if;
    new.ended_at := pg_catalog.now();
  end if;
  if new.starts_on <> old.starts_on
     and exists (select 1 from commercial.building_subscriptions s where s.agreement_id = new.id) then
    raise exception 'the start of an agreement with subscriptions cannot change' using errcode = '42501';
  end if;
  -- Every live (not cancelled) subscription must stay inside the agreement's effective end.
  v_end := coalesce(new.terminated_on, new.ends_on);
  if v_end is not null and exists (
       select 1 from commercial.building_subscriptions s
       where s.agreement_id = new.id and s.cancelled_at is null
         and coalesce(s.effective_until, 'infinity'::date) > v_end) then
    raise exception 'subscriptions extend past the agreement end; end them first' using errcode = '22023';
  end if;
  return new;
end;
$$;

create function commercial.subscriptions_guard()
returns trigger language plpgsql set search_path = ''
as $$
declare
  v_agreement commercial.agreements;
  v_plan commercial.plans;
  v_today date;
  v_end date;
begin
  select b.local_date into v_today from private.commercial_building(new.building_id) b;
  if v_today is null then
    raise exception 'unknown building' using errcode = '23503';
  end if;
  -- Serialise with agreement end changes and with plan changes (see plans_guard).
  select * into v_agreement from commercial.agreements a where a.id = new.agreement_id for share;
  select * into v_plan from commercial.plans p where p.id = new.plan_id for share;

  if TG_OP = 'INSERT' then
    if v_agreement.id is null or v_agreement.organization_id <> new.organization_id then
      raise exception 'agreement does not belong to this organisation' using errcode = '23503';
    end if;
    if v_agreement.status = 'ended' then
      raise exception 'the agreement has ended' using errcode = '22023';
    end if;
    if v_plan.retired_at is not null then
      raise exception 'plan version is retired' using errcode = '22023';
    end if;
    if v_plan.key = 'enterprise' then
      if new.negotiated_monthly_ugx is null then
        raise exception 'an Enterprise subscription needs a negotiated monthly price' using errcode = '22023';
      end if;
    elsif new.contracted_units < v_plan.unit_min or new.contracted_units > v_plan.unit_max then
      raise exception 'contracted units % are outside the % range (% to %)',
        new.contracted_units, v_plan.name, v_plan.unit_min, v_plan.unit_max using errcode = '22023';
    end if;
    if new.cancelled_at is not null or new.end_reason is not null then
      raise exception 'a new subscription cannot be created cancelled or ended' using errcode = '22023';
    end if;
  else
    if (to_jsonb(new) - array['effective_until', 'end_reason', 'cancelled_at', 'cancellation_reason', 'updated_at'])
       <> (to_jsonb(old) - array['effective_until', 'end_reason', 'cancelled_at', 'cancellation_reason', 'updated_at']) then
      raise exception 'subscription terms are immutable; change the plan with a new subscription' using errcode = '42501';
    end if;
    if old.cancelled_at is not null then
      raise exception 'a cancelled subscription is a historical record' using errcode = '42501';
    end if;
    if new.cancelled_at is not null then
      if old.effective_from <= v_today then
        raise exception 'only a subscription that has not started can be cancelled; end it instead'
          using errcode = '22023';
      end if;
      if new.effective_until is distinct from old.effective_until then
        raise exception 'cancel or end, not both' using errcode = '22023';
      end if;
    end if;
    if new.effective_until is distinct from old.effective_until then
      if old.effective_until is not null and old.effective_until <= v_today then
        raise exception 'a subscription that has already ended cannot change' using errcode = '42501';
      end if;
      if new.effective_until is null or new.effective_until < v_today then
        raise exception 'a subscription can end today or later, never retroactively' using errcode = '22023';
      end if;
    end if;
  end if;

  if new.effective_from < v_agreement.starts_on then
    raise exception 'the subscription starts before the agreement' using errcode = '22023';
  end if;
  v_end := coalesce(v_agreement.terminated_on, v_agreement.ends_on);
  if new.cancelled_at is null and v_end is not null
     and coalesce(new.effective_until, 'infinity'::date) > v_end then
    raise exception 'the subscription runs past the agreement end (%)', v_end using errcode = '22023';
  end if;
  return new;
end;
$$;

create function commercial.unit_classifications_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'UPDATE' and (new.organization_id, new.building_id, new.space_id, new.created_at, new.created_by_login)
     is distinct from (old.organization_id, old.building_id, old.space_id, old.created_at, old.created_by_login) then
    raise exception 'classification keys are immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

create function commercial.operators_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if TG_OP = 'UPDATE' then
    if new.login_name <> old.login_name or new.created_at <> old.created_at then
      raise exception 'operator identity is immutable' using errcode = '42501';
    end if;
    if old.active is false and new.active then
      raise exception 'a deactivated operator login is not reactivated; register a new login' using errcode = '42501';
    end if;
  elsif not exists (select 1 from pg_catalog.pg_roles r where r.rolname = new.login_name)
        or not pg_catalog.pg_has_role(new.login_name, 'commercial_gateway', 'USAGE') then
    raise exception 'login % is not a member of commercial_gateway', new.login_name using errcode = '22023';
  end if;
  return new;
end;
$$;

create function commercial.changes_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  raise exception 'the commercial audit log is append-only' using errcode = '42501';
end;
$$;

-- Wire triggers.
create trigger plans_guard before update on commercial.plans for each row execute function commercial.plans_guard();
create trigger plan_capabilities_guard before insert or update on commercial.plan_capabilities for each row execute function commercial.plan_capabilities_guard();
create trigger agreement_capabilities_guard before insert or update on commercial.agreement_capabilities for each row execute function commercial.agreement_capabilities_guard();
create trigger capabilities_guard before update on commercial.capabilities for each row execute function commercial.capabilities_guard();
create trigger agreements_guard before insert or update on commercial.agreements for each row execute function commercial.agreements_guard();
create trigger subscriptions_guard before insert or update on commercial.building_subscriptions for each row execute function commercial.subscriptions_guard();
create trigger unit_classifications_guard before update on commercial.unit_classifications for each row execute function commercial.unit_classifications_guard();
create trigger operators_guard before insert or update on commercial.operators for each row execute function commercial.operators_guard();
create trigger changes_no_update before update or delete on commercial.changes for each row execute function commercial.changes_guard();
create trigger changes_no_truncate before truncate on commercial.changes for each statement execute function commercial.changes_guard();

create trigger agreements_touch before update on commercial.agreements for each row execute function commercial.touch();
create trigger subscriptions_touch before update on commercial.building_subscriptions for each row execute function commercial.touch();
create trigger unit_classifications_touch before update on commercial.unit_classifications for each row execute function commercial.touch();
create trigger agreement_capabilities_touch before update on commercial.agreement_capabilities for each row execute function commercial.touch();

do $$
declare
  r record;
begin
  for r in select * from (values
      ('operators', array['login_name']), ('capabilities', array['key']), ('plans', array['id']),
      ('plan_capabilities', array['plan_id', 'capability_key']), ('agreements', array['id']),
      ('building_subscriptions', array['id']), ('unit_classifications', array['building_id', 'space_id']),
      ('agreement_capabilities', array['agreement_id', 'capability_key'])) as t(name, keys)
  loop
    execute format('create trigger %I after insert or update on commercial.%I for each row execute function commercial.audit(%s)',
      r.name || '_audit', r.name, (select string_agg(pg_catalog.quote_literal(k), ', ') from unnest(r.keys) k));
    execute format('create trigger %I before delete on commercial.%I for each row execute function commercial.refuse_delete()',
      r.name || '_no_delete', r.name);
    execute format('create trigger %I before truncate on commercial.%I for each statement execute function commercial.refuse_delete()',
      r.name || '_no_truncate', r.name);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to operators)
-- ---------------------------------------------------------------------------
create function commercial.require_operator()
returns text language plpgsql stable security definer set search_path = ''
as $$
declare
  v_login text := session_user::text;
begin
  if not pg_catalog.pg_has_role(v_login, 'commercial_gateway', 'USAGE')
     or not exists (select 1 from commercial.operators o where o.login_name = v_login and o.active) then
    raise exception 'not an active commercial operator' using errcode = '42501';
  end if;
  return v_login;
end;
$$;

create function commercial.set_reason(p_reason text)
returns void language plpgsql set search_path = ''
as $$
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'a reason of at least three characters is required' using errcode = '22023';
  end if;
  perform pg_catalog.set_config('commercial.reason', p_reason, true);
end;
$$;

-- Effective subscription on a date (building-local "today" when null). Never a cancelled row.
create function commercial.effective_subscription(p_building_id uuid, p_on date default null)
returns commercial.building_subscriptions language sql stable security definer set search_path = ''
as $$
  select s.* from commercial.building_subscriptions s
  where s.building_id = p_building_id and s.cancelled_at is null
    and s.effective_from <= coalesce(p_on, (select b.local_date from private.commercial_building(p_building_id) b))
    and (s.effective_until is null
         or coalesce(p_on, (select b.local_date from private.commercial_building(p_building_id) b)) < s.effective_until)
$$;

-- Capacity: physical registered spaces vs calculated managed units vs contracted capacity.
-- Reporting availability (is_reportable) is deliberately ignored. Counts only.
create function commercial.capacity_counts(p_building_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with s as (
    select sp.space_id, sp.kind, c.classification, c.suite_key
    from private.commercial_spaces(p_building_id) sp
    left join commercial.unit_classifications c
      on c.building_id = p_building_id and c.space_id = sp.space_id
  ), counted as (
    select
      count(*) as physical_spaces,
      count(*) filter (where coalesce(classification, 'default') = 'default' and kind in ('office', 'shared_office')) as default_units,
      count(*) filter (where classification = 'managed_unit') as explicit_units,
      count(*) filter (where classification = 'excluded') as excluded_spaces,
      count(*) filter (where classification = 'suite') as suite_member_spaces,
      count(distinct suite_key) filter (where classification = 'suite') as suites
    from s
  )
  select jsonb_build_object(
    'physical_spaces', c.physical_spaces,
    'physical_by_kind', coalesce((select jsonb_object_agg(k.kind, k.n) from
                         (select kind, count(*) as n from s group by kind) k), '{}'::jsonb),
    'default_counted_units', c.default_units,
    'explicit_managed_units', c.explicit_units,
    'excluded_spaces', c.excluded_spaces,
    'suite_member_spaces', c.suite_member_spaces,
    'suites', c.suites,
    'calculated_units', c.default_units + c.explicit_units + c.suites)
  from counted c
$$;

-- ---------------------------------------------------------------------------
-- Owner administration (EXECUTE to postgres only): register and deactivate operator logins.
-- ---------------------------------------------------------------------------
create function commercial.operator_register(p_login text, p_display_name text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into commercial.operators (login_name, display_name) values (p_login, p_display_name);
end;
$$;

create function commercial.operator_deactivate(p_login text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.set_reason(p_reason);
  update commercial.operators set active = false, deactivated_at = pg_catalog.now()
  where login_name = p_login and active;
  if not found then
    raise exception 'no active operator %', p_login using errcode = '22023';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Operator functions (EXECUTE to commercial_gateway)
-- ---------------------------------------------------------------------------
create function commercial.whoami()
returns table (login_name text, display_name text)
language plpgsql stable security definer set search_path = ''
as $$
declare v text := commercial.require_operator();
begin
  return query select o.login_name, o.display_name from commercial.operators o where o.login_name = v;
end;
$$;

create function commercial.organizations()
returns table (id uuid, slug text, name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query select o.id, o.slug, o.name from private.commercial_organizations() o;
end;
$$;

create function commercial.buildings(p_organization_id uuid)
returns table (id uuid, name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  if p_organization_id is null then
    raise exception 'organisation required' using errcode = '22023';
  end if;
  return query select b.id, b.name from private.commercial_buildings(p_organization_id) b;
end;
$$;

create function commercial.spaces(p_building_id uuid)
returns table (space_id uuid, floor_label text, space_name text, kind text, classification text, suite_key text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query
    select sp.space_id, sp.floor_label, sp.space_name, sp.kind, coalesce(c.classification, 'default'), c.suite_key
    from private.commercial_spaces(p_building_id) sp
    left join commercial.unit_classifications c on c.building_id = p_building_id and c.space_id = sp.space_id;
end;
$$;

create function commercial.capabilities_list()
returns table (key text, status text, scope text, name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query select c.key, c.status, c.scope, c.name from commercial.capabilities c order by c.status, c.key;
end;
$$;

create function commercial.plans_list()
returns table (id uuid, key text, version integer, name text, unit_min integer, unit_max integer,
               list_monthly_ugx bigint, annual_discount_pct numeric, published boolean,
               retired boolean, referenced boolean, capabilities text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query
    select p.id, p.key, p.version, p.name, p.unit_min, p.unit_max, p.list_monthly_ugx, p.annual_discount_pct,
           p.published, p.retired_at is not null,
           exists (select 1 from commercial.building_subscriptions s where s.plan_id = p.id),
           coalesce((select array_agg(pc.capability_key order by pc.capability_key)
                     from commercial.plan_capabilities pc where pc.plan_id = p.id), '{}')
    from commercial.plans p
    order by array_position(array['essential', 'professional', 'business', 'enterprise'], p.key), p.version;
end;
$$;

-- A price or composition change is always a new version (the old one is never edited).
create function commercial.plan_version_create(
  p_key text, p_name text, p_unit_min integer, p_unit_max integer, p_list_monthly_ugx bigint,
  p_annual_discount_pct numeric, p_capabilities text[] default '{}', p_reason text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_version integer;
  v_cap text;
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('commercial.plan_version:' || coalesce(p_key, '')));
  select coalesce(max(p.version), 0) + 1 into v_version from commercial.plans p where p.key = p_key;
  insert into commercial.plans (key, version, name, unit_min, unit_max, list_monthly_ugx, annual_discount_pct)
  values (p_key, v_version, p_name, p_unit_min, p_unit_max, p_list_monthly_ugx, coalesce(p_annual_discount_pct, 0))
  returning id into v_id;
  foreach v_cap in array coalesce(p_capabilities, '{}') loop
    insert into commercial.plan_capabilities (plan_id, capability_key) values (v_id, v_cap);
  end loop;
  return v_id;
end;
$$;

create function commercial.plan_set_published(p_plan_id uuid, p_published boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  update commercial.plans set published = p_published where id = p_plan_id and retired_at is null;
  if not found then raise exception 'no active plan version %', p_plan_id using errcode = '22023'; end if;
end;
$$;

create function commercial.plan_retire(p_plan_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  update commercial.plans set retired_at = pg_catalog.now(), published = false
  where id = p_plan_id and retired_at is null;
  if not found then raise exception 'no active plan version %', p_plan_id using errcode = '22023'; end if;
end;
$$;

create function commercial.agreement_create(
  p_organization_id uuid, p_billing_preference text, p_starts_on date, p_ends_on date,
  p_grace_days integer default 30, p_export_window_days integer default 90,
  p_status text default 'setup', p_notes text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform commercial.require_operator();
  perform commercial.set_reason('agreement created');
  insert into commercial.agreements (organization_id, status, billing_preference, starts_on, ends_on,
                                     grace_days, export_window_days, notes)
  values (p_organization_id, coalesce(p_status, 'setup'), p_billing_preference, p_starts_on, p_ends_on,
          coalesce(p_grace_days, 30), coalesce(p_export_window_days, 90), p_notes)
  returning id into v_id;
  return v_id;
end;
$$;

create function commercial.agreement_set_status(p_agreement_id uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  update commercial.agreements set status = p_status where id = p_agreement_id;
  if not found then raise exception 'unknown agreement' using errcode = '22023'; end if;
end;
$$;

-- Early termination: keeps the contracted end date, records terminated_on and the reason, ends
-- running subscriptions on that date and cancels ones that would only start later. Nothing is
-- deleted. Service is not affected (§5).
create function commercial.agreement_terminate(p_agreement_id uuid, p_effective_on date, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v_agreement commercial.agreements;
  s commercial.building_subscriptions;
  v_today date;
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  select * into v_agreement from commercial.agreements a where a.id = p_agreement_id for update;
  if v_agreement.id is null then raise exception 'unknown agreement' using errcode = '22023'; end if;
  if v_agreement.terminated_on is not null then
    raise exception 'the agreement is already terminated' using errcode = '22023';
  end if;
  for s in select * from commercial.building_subscriptions bs
           where bs.agreement_id = p_agreement_id and bs.cancelled_at is null
             and coalesce(bs.effective_until, 'infinity'::date) > p_effective_on
  loop
    select b.local_date into v_today from private.commercial_building(s.building_id) b;
    if p_effective_on < v_today then
      raise exception 'termination cannot be retroactive (building date %)', v_today using errcode = '22023';
    end if;
    if s.effective_from >= p_effective_on then
      update commercial.building_subscriptions
      set cancelled_at = pg_catalog.now(), cancellation_reason = 'agreement terminated: ' || p_reason
      where id = s.id;
    else
      update commercial.building_subscriptions
      set effective_until = p_effective_on, end_reason = 'agreement terminated: ' || p_reason
      where id = s.id;
    end if;
  end loop;
  update commercial.agreements
  set terminated_on = p_effective_on, termination_reason = p_reason
  where id = p_agreement_id;
end;
$$;

create function commercial.agreements_list(p_organization_id uuid default null)
returns table (id uuid, organization_id uuid, status text, billing_preference text, starts_on date,
               ends_on date, terminated_on date, grace_days integer, export_window_days integer,
               ended_at timestamptz, export_until date)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query
    select a.id, a.organization_id, a.status, a.billing_preference, a.starts_on, a.ends_on, a.terminated_on,
           a.grace_days, a.export_window_days, a.ended_at,
           case when a.ended_at is not null then (a.ended_at::date + a.export_window_days) end
    from commercial.agreements a
    where p_organization_id is null or a.organization_id = p_organization_id
    order by a.created_at;
end;
$$;

create function commercial.subscription_create(
  p_agreement_id uuid, p_building_id uuid, p_plan_id uuid, p_contracted_units integer,
  p_effective_from date, p_effective_until date default null,
  p_negotiated_monthly_ugx bigint default null, p_negotiated_discount_pct numeric default null,
  p_reason text default 'subscription created')
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
  v_id uuid;
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  select a.organization_id into v_org from commercial.agreements a where a.id = p_agreement_id;
  if v_org is null then raise exception 'unknown agreement' using errcode = '22023'; end if;
  insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id,
    contracted_units, negotiated_monthly_ugx, negotiated_discount_pct, effective_from, effective_until)
  values (p_agreement_id, v_org, p_building_id, p_plan_id, p_contracted_units, p_negotiated_monthly_ugx,
          p_negotiated_discount_pct, p_effective_from, p_effective_until)
  returning id into v_id;
  return v_id;
end;
$$;

create function commercial.subscription_end(p_subscription_id uuid, p_effective_until date, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  update commercial.building_subscriptions
  set effective_until = p_effective_until, end_reason = p_reason
  where id = p_subscription_id;
  if not found then raise exception 'unknown subscription' using errcode = '22023'; end if;
end;
$$;

create function commercial.subscription_cancel(p_subscription_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  update commercial.building_subscriptions
  set cancelled_at = pg_catalog.now(), cancellation_reason = p_reason
  where id = p_subscription_id;
  if not found then raise exception 'unknown subscription' using errcode = '22023'; end if;
end;
$$;

-- Upgrade or downgrade on a date D, atomically: old [from, D), new [D, old until).
create function commercial.subscription_change(
  p_subscription_id uuid, p_plan_id uuid, p_contracted_units integer, p_effective_on date,
  p_negotiated_monthly_ugx bigint default null, p_negotiated_discount_pct numeric default null,
  p_reason text default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_old commercial.building_subscriptions;
  v_id uuid;
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  select * into v_old from commercial.building_subscriptions s where s.id = p_subscription_id for update;
  if v_old.id is null or v_old.cancelled_at is not null then
    raise exception 'unknown or cancelled subscription' using errcode = '22023';
  end if;
  if p_effective_on <= v_old.effective_from
     or (v_old.effective_until is not null and p_effective_on >= v_old.effective_until) then
    raise exception 'the change date must fall inside the current subscription' using errcode = '22023';
  end if;
  update commercial.building_subscriptions
  set effective_until = p_effective_on, end_reason = 'plan change: ' || p_reason
  where id = v_old.id;
  insert into commercial.building_subscriptions (agreement_id, organization_id, building_id, plan_id,
    contracted_units, negotiated_monthly_ugx, negotiated_discount_pct, effective_from, effective_until)
  values (v_old.agreement_id, v_old.organization_id, v_old.building_id, p_plan_id, p_contracted_units,
          p_negotiated_monthly_ugx, p_negotiated_discount_pct, p_effective_on, v_old.effective_until)
  returning id into v_id;
  return v_id;
end;
$$;

create function commercial.subscriptions_list(p_organization_id uuid)
returns table (id uuid, building_id uuid, building_name text, plan_key text, plan_version integer,
               contracted_units integer, monthly_ugx bigint, negotiated boolean,
               effective_from date, effective_until date, cancelled boolean, effective_today boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query
    select s.id, s.building_id, b.name, p.key, p.version, s.contracted_units,
           coalesce(s.negotiated_monthly_ugx, p.list_monthly_ugx), s.negotiated_monthly_ugx is not null,
           s.effective_from, s.effective_until, s.cancelled_at is not null,
           s.cancelled_at is null and s.effective_from <= b.local_date
             and (s.effective_until is null or b.local_date < s.effective_until)
    from commercial.building_subscriptions s
    join commercial.plans p on p.id = s.plan_id
    join private.commercial_buildings(p_organization_id) b on b.id = s.building_id
    where s.organization_id = p_organization_id
    order by b.name, s.effective_from;
end;
$$;

create function commercial.units_classify(
  p_building_id uuid, p_space_id uuid, p_classification text, p_suite_key text, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
declare v_org uuid;
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  select b.organization_id into v_org from private.commercial_building(p_building_id) b;
  if v_org is null then raise exception 'unknown building' using errcode = '22023'; end if;
  insert into commercial.unit_classifications (organization_id, building_id, space_id, classification, suite_key, reason)
  values (v_org, p_building_id, p_space_id, p_classification, p_suite_key, p_reason)
  on conflict (building_id, space_id) do update
    set classification = excluded.classification, suite_key = excluded.suite_key, reason = excluded.reason;
end;
$$;

create function commercial.capacity(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_counts jsonb;
  v_sub commercial.building_subscriptions;
  v_calc integer;
begin
  perform commercial.require_operator();
  if not exists (select 1 from private.commercial_building(p_building_id)) then
    raise exception 'unknown building' using errcode = '22023';
  end if;
  v_counts := commercial.capacity_counts(p_building_id);
  v_sub := commercial.effective_subscription(p_building_id);
  v_calc := (v_counts ->> 'calculated_units')::integer;
  return v_counts || jsonb_build_object(
    'contracted_units', v_sub.contracted_units,
    'difference', case when v_sub.id is not null then v_calc - v_sub.contracted_units end,
    'position', case when v_sub.id is null then 'no_effective_subscription'
                     when v_calc > v_sub.contracted_units then 'above_contracted'
                     when v_calc < v_sub.contracted_units then 'below_contracted'
                     else 'matches_contracted' end,
    'informational_only', true);
end;
$$;

create function commercial.capability_set(p_agreement_id uuid, p_capability_key text, p_granted boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  perform commercial.set_reason(p_reason);
  insert into commercial.agreement_capabilities (agreement_id, capability_key, granted, reason)
  values (p_agreement_id, p_capability_key, p_granted, p_reason)
  on conflict (agreement_id, capability_key) do update set granted = excluded.granted, reason = excluded.reason;
end;
$$;

create function commercial.changes_list(p_limit integer default 50)
returns table (id bigint, at timestamptz, operator_login text, entity text, entity_key text, action text, reason text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform commercial.require_operator();
  return query
    select c.id, c.at, c.operator_login, c.entity, c.entity_key, c.action, c.reason
    from commercial.changes c order by c.id desc limit least(greatest(coalesce(p_limit, 50), 1), 500);
end;
$$;

-- App-side entitlement lookup (EXECUTE to postgres only; called by private.capability_allowed
-- after the caller's organisation and building access has been checked).
create function commercial.entitlement_lookup(p_organization_id uuid, p_building_id uuid, p_key text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cap commercial.capabilities;
  v_sub commercial.building_subscriptions;
begin
  select * into v_cap from commercial.capabilities c where c.key = p_key;
  if v_cap.key is null or v_cap.status = 'planned' then
    return false;
  end if;
  if v_cap.status = 'core' then
    return true;
  end if;
  if v_cap.scope = 'building' then
    if p_building_id is null then return false; end if;
    v_sub := commercial.effective_subscription(p_building_id);
    return v_sub.id is not null and v_sub.organization_id = p_organization_id and exists (
      select 1 from commercial.plan_capabilities pc where pc.plan_id = v_sub.plan_id and pc.capability_key = p_key);
  end if;
  return exists (
    select 1 from commercial.agreement_capabilities ac
    join commercial.agreements a on a.id = ac.agreement_id
    where a.organization_id = p_organization_id and a.status <> 'ended' and ac.capability_key = p_key and ac.granted);
end;
$$;

-- Building go-live input from the commercial side (EXECUTE to postgres only).
create function commercial.subscription_summary(p_building_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_sub commercial.building_subscriptions;
  v_plan commercial.plans;
begin
  v_sub := commercial.effective_subscription(p_building_id);
  if v_sub.id is null then
    return jsonb_build_object('effective_subscription', false);
  end if;
  select * into v_plan from commercial.plans p where p.id = v_sub.plan_id;
  return jsonb_build_object('effective_subscription', true, 'plan', v_plan.key, 'plan_version', v_plan.version,
                            'effective_from', v_sub.effective_from, 'effective_until', v_sub.effective_until);
end;
$$;

-- ---------------------------------------------------------------------------
-- Seed (Decision D): unpublished validation hypotheses, not public tariffs.
-- ---------------------------------------------------------------------------
select pg_catalog.set_config('commercial.reason', 'COMM-001 seed: unpublished validation hypotheses', true);

insert into commercial.capabilities (key, status, scope, name, description) values
  ('core.guest_reporting', 'core', 'building', 'Occupant reporting', 'QR location codes and the lightweight reporting page'),
  ('core.occupant_tracking', 'core', 'building', 'Occupant tracking', 'Private tracking page with management updates'),
  ('core.location_codes', 'core', 'building', 'Location codes and signs', 'Reprintable location codes and printable signs'),
  ('core.maintenance_workspace', 'core', 'building', 'Maintenance workspace', 'Inbox, request detail and technician workspace'),
  ('core.assignment', 'core', 'building', 'Assignment', 'Assigning internal staff and contractors'),
  ('core.field_coordination', 'core', 'building', 'Manager-assisted coordination', 'Records on behalf of people without accounts'),
  ('core.external_contacts', 'core', 'organization', 'External contacts', 'Contractors and maintenance companies with or without accounts'),
  ('core.shared_incidents', 'core', 'building', 'Shared incidents', 'One problem affecting several occupants'),
  ('core.resolution_closure', 'core', 'building', 'Resolution and closure', 'Occupant confirmation and management closure'),
  ('core.audit_history', 'core', 'organization', 'Audit history', 'Append-only activity history'),
  ('planned.advanced_analytics', 'planned', 'building', 'Advanced analytics', 'Planned; not implemented'),
  ('planned.preventive_maintenance', 'planned', 'building', 'Preventive maintenance', 'Planned; not implemented'),
  ('planned.enterprise_integrations', 'planned', 'building', 'Enterprise integrations', 'Planned; not implemented'),
  ('planned.contractor_portal', 'planned', 'building', 'Contractor portal', 'Planned; not implemented'),
  ('planned.portfolio_reporting', 'planned', 'organization', 'Portfolio reporting', 'Planned; not implemented');

insert into commercial.plans (key, version, name, unit_min, unit_max, list_monthly_ugx, annual_discount_pct, published) values
  ('essential', 1, 'Essential', 1, 15, 200000, 5.00, false),
  ('professional', 1, 'Professional', 16, 50, 350000, 5.00, false),
  ('business', 1, 'Business', 51, 150, 650000, 5.00, false),
  ('enterprise', 1, 'Enterprise', null, null, null, 0, false);

select pg_catalog.set_config('commercial.reason', '', true);

-- ---------------------------------------------------------------------------
-- Grants, issued by the owner (a non-owner's GRANT/REVOKE silently does nothing). The default
-- PUBLIC execute on every function in the schema is revoked explicitly.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema commercial from public, anon, authenticated, service_role;
revoke all on all sequences in schema commercial from public, anon, authenticated, service_role;
revoke execute on all functions in schema commercial from public, anon, authenticated, service_role;

grant execute on function
  commercial.whoami(),
  commercial.organizations(),
  commercial.buildings(uuid),
  commercial.spaces(uuid),
  commercial.capabilities_list(),
  commercial.plans_list(),
  commercial.plan_version_create(text, text, integer, integer, bigint, numeric, text[], text),
  commercial.plan_set_published(uuid, boolean, text),
  commercial.plan_retire(uuid, text),
  commercial.agreement_create(uuid, text, date, date, integer, integer, text, text),
  commercial.agreement_set_status(uuid, text, text),
  commercial.agreement_terminate(uuid, date, text),
  commercial.agreements_list(uuid),
  commercial.subscription_create(uuid, uuid, uuid, integer, date, date, bigint, numeric, text),
  commercial.subscription_end(uuid, date, text),
  commercial.subscription_cancel(uuid, text),
  commercial.subscription_change(uuid, uuid, integer, date, bigint, numeric, text),
  commercial.subscriptions_list(uuid),
  commercial.units_classify(uuid, uuid, text, text, text),
  commercial.capacity(uuid),
  commercial.capability_set(uuid, text, boolean, text),
  commercial.changes_list(integer)
to commercial_gateway;

grant execute on function
  commercial.operator_register(text, text),
  commercial.operator_deactivate(text, text),
  commercial.entitlement_lookup(uuid, uuid, text),
  commercial.subscription_summary(uuid)
to postgres;

reset role;
revoke create on schema commercial from commercial_owner;

-- ---------------------------------------------------------------------------
-- App read path: optional-capability check, evaluated only AFTER the caller's own permission
-- and scope checks. It never grants anything. False unless the caller is an active member of the
-- organisation and, for a building, has access to that building in that organisation.
-- ---------------------------------------------------------------------------
create function private.capability_allowed(p_organization_id uuid, p_building_id uuid, p_key text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_organization_id is null or p_key is null or (select auth.uid()) is null then
    return false;
  end if;
  if not private.is_org_member(p_organization_id) then
    return false;
  end if;
  if p_building_id is not null then
    if not exists (select 1 from public.buildings b where b.id = p_building_id and b.organization_id = p_organization_id) then
      return false;
    end if;
    if not (private.can_access_building(p_organization_id, p_building_id) or exists (
        select 1 from public.organization_memberships m
        join public.maintenance_personnel mp on mp.membership_id = m.id and mp.organization_id = m.organization_id
        join public.personnel_building_scopes ps on ps.personnel_id = mp.id and ps.organization_id = mp.organization_id
        where m.organization_id = p_organization_id and m.user_id = (select auth.uid())
          and m.status = 'active' and mp.is_active and ps.building_id = p_building_id)) then
      return false;
    end if;
  end if;
  return commercial.entitlement_lookup(p_organization_id, p_building_id, p_key);
end;
$$;
revoke execute on function private.capability_allowed(uuid, uuid, text) from public, anon;
grant execute on function private.capability_allowed(uuid, uuid, text) to authenticated;
