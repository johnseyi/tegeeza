-- Sprint 005 (GEN-007): building-local occupancy dates, reliable tenant attribution, guest
-- tracking projection, photo attachments in private database storage, and API-level session
-- enforcement (DEC-038). Additive; earlier migrations are unchanged.

-- ===========================================================================
-- 1. Building-local calendar dates (GEN-007 §6)
-- ===========================================================================
-- Occupancy boundaries are CALENDAR DATES interpreted in the building's time zone:
-- [starts_on, ends_on) — starts_on inclusive, ends_on exclusive (first unoccupied day).
-- "Today" for a building is the local date at that instant. Stored dates are never rewritten;
-- if a building's time zone changes, the same dates are simply read in the new zone.

create function private.local_date(p_timezone text, p_at timestamptz)
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select (p_at at time zone p_timezone)::date;
$$;

create function private.building_local_date(p_building_id uuid, p_at timestamptz default pg_catalog.now())
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select private.local_date(b.timezone, p_at) from public.buildings b where b.id = p_building_id;
$$;

-- Tenant attributed to a report: the single current EXCLUSIVE occupant on the building-local
-- date. Shared spaces, common areas and vacant spaces return null (no arbitrary choice).
create function private.attributed_tenant(p_space_id uuid, p_at timestamptz default pg_catalog.now())
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  with local_day as (
    select private.building_local_date(s.building_id, p_at) as d from public.spaces s where s.id = p_space_id
  ),
  current_occupants as (
    select o.tenant_company_id, o.occupancy_type
    from public.occupancies o, local_day
    where o.space_id = p_space_id
      and o.starts_on <= local_day.d
      and (o.ends_on is null or o.ends_on > local_day.d)
  )
  select case
    when (select count(*) from current_occupants) = 1
     and (select occupancy_type from current_occupants) = 'exclusive'
    then (select tenant_company_id from current_occupants)
  end;
$$;

-- Space kind changes: "current or future" now uses the building's local date.
create or replace function private.spaces_guard_kind_change()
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
      and (o.ends_on is null or o.ends_on > private.building_local_date(new.building_id))
      and not private.occupancy_type_allowed(new.kind, o.occupancy_type)
  ) then
    raise exception 'space kind % is incompatible with its current or future occupancies', new.kind
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Marking a tenant former: each occupancy is judged on its own building's local date.
-- Now SECURITY DEFINER (was invoker): it only fires for rows that already passed the
-- administrator-only UPDATE policy, and needs the private local-date helper, which stays
-- non-executable for application roles.
create or replace function private.tenant_companies_guard_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'active' and new.status = 'former' and exists (
    select 1
    from public.occupancies o
    where o.organization_id = new.organization_id
      and o.tenant_company_id = new.id
      and (o.ends_on is null or o.ends_on > private.building_local_date(o.building_id))
  ) then
    raise exception 'tenant company has current or future occupancies' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- ===========================================================================
-- 2. Photo attachments stored privately in the database (M2B)
-- ===========================================================================
-- Re-encoded images (≤ 5 MB, ≤ 3 per ticket) live in a separate table so ticket queries never
-- load image bytes. No object storage: no public URLs, no enumeration, no orphaned objects;
-- staff fetch through an authenticated, session-checked route.
alter table public.ticket_attachments
  add column width integer check (width is null or width between 1 and 8000),
  add column height integer check (height is null or height between 1 and 8000),
  add constraint ticket_attachments_org_id_unique unique (organization_id, id);

create table public.ticket_attachment_content (
  attachment_id uuid primary key,
  organization_id uuid not null,
  content bytea not null check (octet_length(content) between 1 and 5242880),
  constraint ticket_attachment_content_same_org
    foreign key (organization_id, attachment_id)
    references public.ticket_attachments (organization_id, id) on delete cascade
);
alter table public.ticket_attachment_content enable row level security;
alter table public.ticket_attachment_content force row level security;
revoke all on public.ticket_attachment_content from anon, authenticated, intake_gateway;
grant select on public.ticket_attachment_content to authenticated;
-- Visible exactly when the parent attachment is (which follows ticket visibility).
create policy ticket_attachment_content_select on public.ticket_attachment_content
  for select to authenticated using (exists (
    select 1 from public.ticket_attachments a
    where a.id = attachment_id and a.organization_id = ticket_attachment_content.organization_id
  ));

-- ===========================================================================
-- 3. Guest submission v2: building-local attribution + optional photos (atomic)
-- ===========================================================================
drop function intake.submit_report(bytea, bytea, uuid, bytea, text, text, text, text, text);

create function intake.submit_report(
  p_location_token_hash bytea,
  p_tracking_token_hash bytea,
  p_idempotency_key uuid,
  p_source_hash bytea,
  p_category_key text,
  p_description text,
  p_reporter_name text default null,
  p_reporter_email text default null,
  p_reporter_phone text default null,
  p_photo_data bytea[] default '{}',
  p_photo_types text[] default '{}',
  p_photo_widths integer[] default '{}',
  p_photo_heights integer[] default '{}'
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
  -- Photos: ≤ 3, aligned arrays, allow-listed types, ≤ 5 MB, sane dimensions. The server has
  -- already decoded and re-encoded each image; these are the authoritative limits.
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

-- ===========================================================================
-- 4. Guest tracking projection (read-only, public fields only)
-- ===========================================================================
create function intake.track(p_tracking_token_hash bytea)
returns table (
  reference text,
  location_label text,
  category_label text,
  status text,
  reported_at timestamptz,
  events jsonb  -- [{type, at}] public events only; no actors, notes or data
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ticket_id uuid;
begin
  if p_tracking_token_hash is null or octet_length(p_tracking_token_hash) <> 32 then
    return;
  end if;
  select t.ticket_id into v_ticket_id from public.tracking_tokens t
    where t.token_hash = p_tracking_token_hash
      and t.revoked_at is null
      and (t.expires_at is null or t.expires_at > pg_catalog.now());
  if not found then
    return;
  end if;
  return query
    select k.reference,
           coalesce(lt.public_label, f.label || ' · ' || s.name),
           c.label,
           k.status::text,
           k.created_at,
           coalesce((
             select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('type', e.event_type, 'at', e.created_at) order by e.id)
             from public.ticket_events e
             where e.ticket_id = k.id and e.organization_id = k.organization_id and e.visibility = 'public'
           ), '[]'::jsonb)
    from public.tickets k
    join public.spaces s on s.id = k.space_id
    join public.floors f on f.id = s.floor_id
    join public.issue_categories c on c.id = k.category_id
    left join public.location_tokens lt on lt.id = k.location_token_id
    where k.id = v_ticket_id;
end;
$$;

revoke execute on all functions in schema intake from public, anon, authenticated, intake_gateway;
grant execute on function intake.resolve_location(bytea) to intake_gateway;
grant execute on function intake.submit_report(bytea, bytea, uuid, bytea, text, text, text, text, text, bytea[], text[], integer[], integer[]) to intake_gateway;
grant execute on function intake.track(bytea) to intake_gateway;
revoke execute on function private.local_date(text, timestamptz) from public, anon, authenticated;
revoke execute on function private.building_local_date(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function private.attributed_tenant(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function private.tenant_companies_guard_status() from public, anon, authenticated;
revoke execute on function private.spaces_guard_kind_change() from public, anon, authenticated;

-- ===========================================================================
-- 5. API-level session enforcement (DEC-038)
-- ===========================================================================
-- PostgREST calls guard.check_request() before EVERY Data API request (db-pre-request).
-- For `authenticated` requests the JWT's session must still exist in auth.sessions (so an
-- explicit sign-out / revocation denies at once, even with an unexpired access token), must
-- be younger than the absolute limit, and must have been refreshed within the idle limit
-- (+ one access-token lifetime of tolerance). Membership/role checks stay in RLS (live).
create schema if not exists guard;
revoke all on schema guard from public;
grant usage on schema guard to anon, authenticated;

create table guard.session_policy (
  singleton boolean primary key default true check (singleton),
  max_session_age interval not null,
  max_idle interval not null,
  access_token_lifetime interval not null
);
-- Mirrors supabase/config.jsonc auth.sessions (timebox 12h, inactivity 1h) and jwt_expiry 900.
insert into guard.session_policy (max_session_age, max_idle, access_token_lifetime)
values (interval '12 hours', interval '60 minutes', interval '15 minutes');
alter table guard.session_policy enable row level security;
alter table guard.session_policy force row level security;
revoke all on guard.session_policy from public, anon, authenticated;

create function guard.check_request()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb;
  v_session_id uuid;
  v_policy guard.session_policy;
  v_session auth.sessions;
begin
  if v_claims is null or (v_claims ->> 'role') is distinct from 'authenticated' then
    return; -- anon and other roles: nothing to check here (RLS/grants decide)
  end if;
  begin
    v_session_id := (v_claims ->> 'session_id')::uuid;
  exception when others then
    v_session_id := null;
  end;
  select * into v_policy from guard.session_policy;
  select * into v_session from auth.sessions s
    where s.id = v_session_id and s.user_id = (v_claims ->> 'sub')::uuid;
  if not found
     or (v_session.not_after is not null and v_session.not_after <= pg_catalog.now())
     or v_session.created_at <= pg_catalog.now() - v_policy.max_session_age
     or coalesce(v_session.refreshed_at at time zone 'UTC', v_session.created_at)
        <= pg_catalog.now() - (v_policy.max_idle + v_policy.access_token_lifetime) then
    raise sqlstate 'PT401' using message = 'session is no longer valid',
      hint = 'Sign in again.';
  end if;
end;
$$;

revoke execute on function guard.check_request() from public;
grant execute on function guard.check_request() to anon, authenticated;

alter role authenticator set pgrst.db_pre_request to 'guard.check_request';
notify pgrst, 'reload config';
