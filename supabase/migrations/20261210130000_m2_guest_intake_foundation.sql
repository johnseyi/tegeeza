-- M2 guest-reporting foundation (GEN-006 §5–§9). PREPARED AND TESTED LOCALLY ONLY.
-- No application route calls these functions; public intake is not live until the DEC-004
-- mechanism is approved.
--
-- Design (docs/M2_GUEST_INTAKE.md):
--  * Tenant-owned tables in `public` with RLS forced; staff read via building access.
--  * Guests never touch tables. Two SECURITY DEFINER functions in the NON-exposed `intake`
--    schema are executable only by the NOLOGIN role `intake_gateway` (DEC-004 Option A).
--    A per-environment LOGIN role that is a member of intake_gateway is created by an operator
--    outside migrations (no credentials in the repository).
--  * Raw tokens never reach the database: the server sends SHA-256 hashes only (DEC-005).
--  * Atomic fixed-window rate limits and idempotency inside the submission transaction
--    (DEC-006).

create schema if not exists intake;
revoke all on schema intake from public;

-- ---------------------------------------------------------------------------
-- Least-privilege gateway role (cluster-wide; created idempotently).
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'intake_gateway') then
    create role intake_gateway nologin noinherit;
  end if;
end;
$$;
-- Defaults already exclude SUPERUSER, REPLICATION and BYPASSRLS (asserted by pgTAP; only a
-- superuser may name those attributes).
alter role intake_gateway nologin nocreatedb nocreaterole noinherit;
-- Lets the migration owner `SET ROLE intake_gateway` in tests; inherits nothing from it.
grant intake_gateway to postgres with inherit false, set true;
grant usage on schema intake to intake_gateway;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.ticket_status as enum (
  'reported', 'acknowledged', 'assigned', 'in_progress', 'resolved', 'closed', 'reopened', 'cancelled'
);
create type public.ticket_source as enum ('guest_qr', 'staff');
create type public.location_token_status as enum ('active', 'revoked');
create type public.ticket_event_visibility as enum ('public', 'internal');
create type public.attachment_status as enum ('pending', 'validated', 'rejected');

-- ---------------------------------------------------------------------------
-- Issue categories (per organisation; defaults installed on bootstrap; list to validate D-05)
-- ---------------------------------------------------------------------------
create table public.issue_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  key text not null check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check (char_length(label) between 1 and 80),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, key)
);
create trigger issue_categories_set_updated_at
  before update on public.issue_categories
  for each row execute function private.set_updated_at();
create trigger issue_categories_immutable_columns
  before update on public.issue_categories
  for each row execute function private.prevent_column_changes('id', 'organization_id', 'key', 'created_at');

create function private.install_default_categories(p_organization_id uuid)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.issue_categories (organization_id, key, label, sort_order) values
    (p_organization_id, 'plumbing', 'Plumbing and water', 10),
    (p_organization_id, 'electrical', 'Electrical and lighting', 20),
    (p_organization_id, 'air_conditioning', 'Air conditioning and ventilation', 30),
    (p_organization_id, 'lifts', 'Lifts', 40),
    (p_organization_id, 'doors_windows', 'Doors, windows and locks', 50),
    (p_organization_id, 'cleaning', 'Cleaning and waste', 60),
    (p_organization_id, 'pest_control', 'Pests', 70),
    (p_organization_id, 'safety_security', 'Safety and security', 80),
    (p_organization_id, 'other', 'Something else', 90)
  on conflict (organization_id, key) do nothing;
$$;
revoke execute on function private.install_default_categories(uuid) from public, anon, authenticated;

select private.install_default_categories(o.id) from public.organizations o;

-- Bootstrap now also installs default categories (operator-only, unchanged otherwise).
create or replace function private.bootstrap_organization(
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

  perform private.install_default_categories(v_organization_id);
  return v_organization_id;
end;
$$;
revoke execute on function private.bootstrap_organization(text, text, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Location tokens (QR). Only the SHA-256 hash of the raw `loc_` token is stored.
-- One active token per space; issuing a new one revokes the previous (rotation).
-- ---------------------------------------------------------------------------
create table public.location_tokens (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  space_id uuid not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  -- Optional guest-facing label; when null the guest page shows floor + space name.
  public_label text check (public_label is null or char_length(public_label) between 1 and 120),
  status public.location_token_status not null default 'active',
  created_at timestamptz not null default now(),
  created_by uuid default auth.uid(),
  revoked_at timestamptz,
  revoked_by uuid,
  unique (organization_id, id),
  unique (id, organization_id, building_id, space_id),
  constraint location_tokens_space_same_building
    foreign key (organization_id, building_id, space_id)
    references public.spaces (organization_id, building_id, id) on delete restrict,
  constraint location_tokens_revocation_consistent
    check ((status = 'revoked') = (revoked_at is not null))
);
create unique index location_tokens_one_active_per_space
  on public.location_tokens (space_id) where status = 'active';
create index location_tokens_org_building_idx on public.location_tokens (organization_id, building_id);

create trigger location_tokens_set_created_by
  before insert on public.location_tokens
  for each row execute function private.set_created_by();
create trigger location_tokens_immutable_columns
  before update on public.location_tokens
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'building_id', 'space_id', 'token_hash', 'created_at', 'created_by');

-- Rotation: a new active token for a space revokes the current one in the same transaction.
create function private.location_tokens_rotate()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.status := 'active';
  new.revoked_at := null;
  new.revoked_by := null;
  update public.location_tokens t
    set status = 'revoked'
    where t.space_id = new.space_id and t.status = 'active';
  return new;
end;
$$;
create trigger location_tokens_rotate
  before insert on public.location_tokens
  for each row execute function private.location_tokens_rotate();

-- Revocation is one-way and attributed; reactivation means issuing a new token.
create function private.location_tokens_guard_revocation()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if old.status = 'revoked' and new.status <> 'revoked' then
    raise exception 'a revoked location token cannot be reactivated' using errcode = '23514';
  end if;
  if old.status = 'active' and new.status = 'revoked' then
    new.revoked_at := pg_catalog.now();
    new.revoked_by := (select auth.uid());
  else
    new.revoked_at := old.revoked_at;
    new.revoked_by := old.revoked_by;
  end if;
  return new;
end;
$$;
create trigger location_tokens_guard_revocation
  before update on public.location_tokens
  for each row execute function private.location_tokens_guard_revocation();

-- ---------------------------------------------------------------------------
-- Tickets
-- ---------------------------------------------------------------------------
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete restrict,
  building_id uuid not null,
  space_id uuid not null,
  category_id uuid not null,
  -- Human reference shown to reporters, e.g. R-7K3Q9P (unique per organisation).
  reference text not null check (reference ~ '^R-[0-9A-HJKMNP-TV-Z]{6}$'),
  status public.ticket_status not null default 'reported',
  source public.ticket_source not null,
  description text not null check (char_length(description) between 3 and 2000),
  -- Private reporter contact (optional). Never shown on public interfaces.
  reporter_name text check (reporter_name is null or char_length(reporter_name) between 1 and 120),
  reporter_email text check (reporter_email is null or (char_length(reporter_email) <= 254 and reporter_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  reporter_phone text check (reporter_phone is null or reporter_phone ~ '^\+?[0-9 ()-]{7,20}$'),
  -- Tenant attributed AT REPORT TIME (current exclusive occupancy); null for common areas,
  -- shared spaces and vacant spaces. Later occupancy changes never re-attribute.
  tenant_company_id_at_report uuid,
  location_token_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  unique (organization_id, reference),
  constraint tickets_space_same_building
    foreign key (organization_id, building_id, space_id)
    references public.spaces (organization_id, building_id, id) on delete restrict,
  constraint tickets_category_same_org
    foreign key (organization_id, category_id)
    references public.issue_categories (organization_id, id) on delete restrict,
  constraint tickets_tenant_same_org
    foreign key (organization_id, tenant_company_id_at_report)
    references public.tenant_companies (organization_id, id) on delete restrict,
  -- The token used must belong to the same org/building/space as the ticket.
  constraint tickets_location_token_matches_space
    foreign key (location_token_id, organization_id, building_id, space_id)
    references public.location_tokens (id, organization_id, building_id, space_id) on delete restrict,
  constraint tickets_guest_source_has_token
    check (source <> 'guest_qr' or location_token_id is not null)
);
create index tickets_org_building_status_idx on public.tickets (organization_id, building_id, status, created_at desc);
create trigger tickets_set_updated_at
  before update on public.tickets
  for each row execute function private.set_updated_at();
create trigger tickets_immutable_columns
  before update on public.tickets
  for each row execute function private.prevent_column_changes(
    'id', 'organization_id', 'building_id', 'space_id', 'reference', 'source',
    'tenant_company_id_at_report', 'location_token_id', 'created_at');

-- ---------------------------------------------------------------------------
-- Tracking tokens (hash of the raw `trk_` token). Never readable by application roles.
-- ---------------------------------------------------------------------------
create table public.tracking_tokens (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  ticket_id uuid not null,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  created_at timestamptz not null default now(),
  expires_at timestamptz, -- set 30 days after closure (DEC-016, M4)
  revoked_at timestamptz,
  constraint tracking_tokens_ticket_same_org
    foreign key (organization_id, ticket_id) references public.tickets (organization_id, id) on delete cascade
);
create index tracking_tokens_ticket_idx on public.tracking_tokens (organization_id, ticket_id);

-- ---------------------------------------------------------------------------
-- Ticket events (append-only audit trail, DEC-008)
-- ---------------------------------------------------------------------------
create table public.ticket_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  ticket_id uuid not null,
  event_type text not null check (event_type ~ '^ticket\.[a-z_]{3,40}$'),
  visibility public.ticket_event_visibility not null,
  actor_user_id uuid, -- null for guests and the system
  actor_kind text not null check (actor_kind in ('guest', 'staff', 'system')),
  data jsonb not null default '{}'::jsonb check (pg_catalog.octet_length(data::text) <= 4000),
  created_at timestamptz not null default now(),
  constraint ticket_events_ticket_same_org
    foreign key (organization_id, ticket_id) references public.tickets (organization_id, id) on delete restrict
);
create index ticket_events_ticket_idx on public.ticket_events (organization_id, ticket_id, id);

create function private.ticket_events_immutable()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  raise exception 'ticket events are append-only' using errcode = '42501';
end;
$$;
create trigger ticket_events_no_update_delete
  before update or delete on public.ticket_events
  for each row execute function private.ticket_events_immutable();
create trigger ticket_events_no_truncate
  before truncate on public.ticket_events
  for each statement execute function private.ticket_events_immutable();

-- ---------------------------------------------------------------------------
-- Attachment metadata (no upload path yet; DEC-019 limits enforced here)
-- ---------------------------------------------------------------------------
create table public.ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  ticket_id uuid not null,
  storage_path text not null unique check (char_length(storage_path) between 10 and 300),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size integer not null check (byte_size between 1 and 5242880),
  sha256 bytea check (sha256 is null or octet_length(sha256) = 32),
  status public.attachment_status not null default 'pending',
  created_at timestamptz not null default now(),
  validated_at timestamptz,
  constraint ticket_attachments_ticket_same_org
    foreign key (organization_id, ticket_id) references public.tickets (organization_id, id) on delete cascade
);
create index ticket_attachments_ticket_idx on public.ticket_attachments (organization_id, ticket_id);

-- At most three attachments per ticket (rows locked on the ticket to serialise inserts).
create function private.ticket_attachments_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.tickets t where t.id = new.ticket_id for update;
  if (select pg_catalog.count(*) from public.ticket_attachments a where a.ticket_id = new.ticket_id) >= 3 then
    raise exception 'a ticket can have at most 3 attachments' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger ticket_attachments_limit
  before insert on public.ticket_attachments
  for each row execute function private.ticket_attachments_limit();

-- ---------------------------------------------------------------------------
-- Intake internals: rate limits and idempotency (no application-role access at all)
-- ---------------------------------------------------------------------------
create table intake.rate_limit_policies (
  scope text primary key check (scope in ('location', 'source', 'source_location', 'organization')),
  max_hits integer not null check (max_hits > 0),
  window_length interval not null check (window_length between interval '1 minute' and interval '1 day')
);
-- Proposed values (DEC-006): generous per source because offices share NAT addresses.
insert into intake.rate_limit_policies (scope, max_hits, window_length) values
  ('location', 30, interval '1 hour'),
  ('source', 60, interval '1 hour'),
  ('source_location', 10, interval '1 hour'),
  ('organization', 1000, interval '1 hour');

create table intake.rate_limit_buckets (
  bucket_key text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (bucket_key, window_start)
);

create table intake.submissions (
  idempotency_key uuid primary key,
  organization_id uuid not null,
  ticket_id uuid not null,
  location_token_id uuid not null,
  fingerprint bytea not null,
  created_at timestamptz not null default now(),
  constraint submissions_ticket_same_org
    foreign key (organization_id, ticket_id) references public.tickets (organization_id, id) on delete cascade
);

alter table intake.rate_limit_policies enable row level security;
alter table intake.rate_limit_policies force row level security;
alter table intake.rate_limit_buckets enable row level security;
alter table intake.rate_limit_buckets force row level security;
alter table intake.submissions enable row level security;
alter table intake.submissions force row level security;
revoke all on all tables in schema intake from public, anon, authenticated, intake_gateway;

-- Atomic fixed-window counter. Returns true while within the limit.
create function intake.rate_limit_hit(p_scope text, p_key text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_policy intake.rate_limit_policies;
  v_hits integer;
begin
  select * into v_policy from intake.rate_limit_policies p where p.scope = p_scope;
  insert into intake.rate_limit_buckets as b (bucket_key, window_start, hits)
  values (
    p_scope || ':' || p_key,
    pg_catalog.date_bin(v_policy.window_length, pg_catalog.now(), timestamptz '2000-01-01 00:00:00+00'),
    1
  )
  on conflict (bucket_key, window_start) do update set hits = b.hits + 1
  returning b.hits into v_hits;
  return v_hits <= v_policy.max_hits;
end;
$$;

-- ---------------------------------------------------------------------------
-- Guest functions (SECURITY DEFINER, owner postgres; EXECUTE only to intake_gateway).
-- Error codes: IN001 location unavailable · IN002 rate limited · IN003 invalid category
--              IN004 invalid input · IN005 idempotency key reused with different content
-- ---------------------------------------------------------------------------
create function intake.resolve_location(p_location_token_hash bytea)
returns table (
  availability text,       -- 'available' | 'unavailable' (revoked, unknown or not reportable)
  building_name text,
  location_label text,
  categories jsonb         -- [{key, label}] — no internal ids
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_token public.location_tokens;
  v_space public.spaces;
begin
  if p_location_token_hash is null or octet_length(p_location_token_hash) <> 32 then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb;
    return;
  end if;
  select * into v_token from public.location_tokens t
    where t.token_hash = p_location_token_hash and t.status = 'active';
  if not found then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb;
    return;
  end if;
  select * into v_space from public.spaces s where s.id = v_token.space_id;
  if not v_space.is_reportable then
    return query select 'unavailable'::text, null::text, null::text, null::jsonb;
    return;
  end if;
  return query
    select
      'available'::text,
      b.name,
      coalesce(v_token.public_label, f.label || ' · ' || v_space.name),
      coalesce((
        select jsonb_agg(jsonb_build_object('key', c.key, 'label', c.label) order by c.sort_order, c.label)
        from public.issue_categories c
        where c.organization_id = v_token.organization_id and c.is_active
      ), '[]'::jsonb)
    from public.buildings b
    join public.floors f on f.id = v_space.floor_id
    where b.id = v_token.building_id;
end;
$$;

create function intake.submit_report(
  p_location_token_hash bytea,
  p_tracking_token_hash bytea,
  p_idempotency_key uuid,
  p_source_hash bytea,
  p_category_key text,
  p_description text,
  p_reporter_name text default null,
  p_reporter_email text default null,
  p_reporter_phone text default null
)
returns table (reference text, replayed boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_token public.location_tokens;
  v_space public.spaces;
  v_category_id uuid;
  v_tenant uuid;
  v_fingerprint bytea;
  v_existing intake.submissions;
  v_ticket_id uuid;
  v_reference text;
  v_source text;
  v_location text;
  v_attempt integer := 0;
  v_alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_description text := pg_catalog.btrim(p_description);
  v_name text := nullif(pg_catalog.btrim(p_reporter_name), '');
  v_email text := nullif(pg_catalog.lower(pg_catalog.btrim(p_reporter_email)), '');
  v_phone text := nullif(pg_catalog.btrim(p_reporter_phone), '');
begin
  -- Input shape (the server validates first; this is the authoritative check).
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
    pg_catalog.concat_ws(E'\x1f', v_token.id::text, p_category_key, v_description, v_name, v_email, v_phone),
    'sha256');

  -- Idempotency: serialise concurrent submissions with the same key.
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
    -- Replay after a lost response: same ticket, fresh tracking capability for this client.
    insert into public.tracking_tokens (organization_id, ticket_id, token_hash)
    values (v_existing.organization_id, v_existing.ticket_id, p_tracking_token_hash);
    return query select t.reference, true from public.tickets t where t.id = v_existing.ticket_id;
    return;
  end if;

  -- Layered atomic rate limits (all counted in this transaction).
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

  -- Tenant attribution at report time: the single current EXCLUSIVE occupant, if any.
  select o.tenant_company_id into v_tenant
  from public.occupancies o
  where o.space_id = v_space.id
    and o.occupancy_type = 'exclusive'
    and o.starts_on <= current_date
    and (o.ends_on is null or o.ends_on > current_date)
  limit 1;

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
        'guest_qr', v_description, v_name, v_email, v_phone, v_tenant, v_token.id
      ) returning id into v_ticket_id;
      exit;
    exception when unique_violation then
      if v_attempt >= 5 then raise; end if; -- reference collision: retry with a new one
    end;
  end loop;

  insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_kind, data)
  values (v_token.organization_id, v_ticket_id, 'ticket.reported', 'public', 'guest',
          pg_catalog.jsonb_build_object('source', 'guest_qr', 'has_contact', (v_email is not null or v_phone is not null)));
  insert into public.tracking_tokens (organization_id, ticket_id, token_hash)
  values (v_token.organization_id, v_ticket_id, p_tracking_token_hash);
  insert into intake.submissions (idempotency_key, organization_id, ticket_id, location_token_id, fingerprint)
  values (p_idempotency_key, v_token.organization_id, v_ticket_id, v_token.id, v_fingerprint);

  return query select v_reference, false;
end;
$$;

-- Housekeeping for an operator/scheduled job (not callable by the gateway).
create function intake.cleanup(p_keep interval default interval '2 days')
returns integer
language sql
security invoker
set search_path = ''
as $$
  with gone as (
    delete from intake.rate_limit_buckets b where b.window_start < pg_catalog.now() - p_keep returning 1
  )
  select pg_catalog.count(*)::integer from gone;
$$;

-- Function privileges: only the gateway may call the two guest functions.
revoke execute on all functions in schema intake from public, anon, authenticated, intake_gateway;
grant execute on function intake.resolve_location(bytea) to intake_gateway;
grant execute on function intake.submit_report(bytea, bytea, uuid, bytea, text, text, text, text, text) to intake_gateway;
revoke execute on function private.location_tokens_rotate() from public, anon, authenticated;
revoke execute on function private.location_tokens_guard_revocation() from public, anon, authenticated;
revoke execute on function private.ticket_events_immutable() from public, anon, authenticated;
revoke execute on function private.ticket_attachments_limit() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS and staff grants (read-only receipt visibility; M3 adds workflows)
-- ---------------------------------------------------------------------------
alter table public.issue_categories enable row level security;
alter table public.issue_categories force row level security;
alter table public.location_tokens enable row level security;
alter table public.location_tokens force row level security;
alter table public.tickets enable row level security;
alter table public.tickets force row level security;
alter table public.tracking_tokens enable row level security;
alter table public.tracking_tokens force row level security;
alter table public.ticket_events enable row level security;
alter table public.ticket_events force row level security;
alter table public.ticket_attachments enable row level security;
alter table public.ticket_attachments force row level security;

revoke all on public.issue_categories, public.location_tokens, public.tickets, public.tracking_tokens,
  public.ticket_events, public.ticket_attachments from anon, authenticated, intake_gateway;

grant select on public.issue_categories to authenticated;
grant insert (organization_id, key, label, sort_order, is_active) on public.issue_categories to authenticated;
grant update (label, sort_order, is_active) on public.issue_categories to authenticated;
create policy issue_categories_select on public.issue_categories
  for select to authenticated using ((select private.is_org_member(organization_id)));
create policy issue_categories_insert_admins on public.issue_categories
  for insert to authenticated with check ((select private.is_org_admin(organization_id)));
create policy issue_categories_update_admins on public.issue_categories
  for update to authenticated
  using ((select private.is_org_admin(organization_id)))
  with check ((select private.is_org_admin(organization_id)));

-- Token hashes are never readable by application roles (column-limited SELECT).
grant select (id, organization_id, building_id, space_id, public_label, status, created_at,
              created_by, revoked_at, revoked_by) on public.location_tokens to authenticated;
grant insert (organization_id, building_id, space_id, token_hash, public_label) on public.location_tokens to authenticated;
grant update (status, public_label) on public.location_tokens to authenticated;
create policy location_tokens_select on public.location_tokens
  for select to authenticated using (private.can_access_building(organization_id, building_id));
create policy location_tokens_insert on public.location_tokens
  for insert to authenticated with check (private.can_access_building(organization_id, building_id));
create policy location_tokens_update on public.location_tokens
  for update to authenticated
  using (private.can_access_building(organization_id, building_id))
  with check (private.can_access_building(organization_id, building_id));

grant select on public.tickets to authenticated;
create policy tickets_select on public.tickets
  for select to authenticated using (private.can_access_building(organization_id, building_id));

grant select on public.ticket_events to authenticated;
create policy ticket_events_select on public.ticket_events
  for select to authenticated using (exists (
    select 1 from public.tickets t
    where t.id = ticket_id and t.organization_id = ticket_events.organization_id
  ));

grant select on public.ticket_attachments to authenticated;
create policy ticket_attachments_select on public.ticket_attachments
  for select to authenticated using (exists (
    select 1 from public.tickets t
    where t.id = ticket_id and t.organization_id = ticket_attachments.organization_id
  ));
-- tracking_tokens: no grants and no policies — reachable only through intake functions.
