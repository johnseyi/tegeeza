-- DEC-050 (GEN-009 §4): reprintable public location reporting codes. Additive.
--
-- A location code (`loc_…`, 256 random bits) is a PUBLIC, revocable identifier printed on a wall.
-- New codes are kept retrievable so authorised managers can reprint the same sign without
-- invalidating copies already on display. Tracking credentials (`trk_…`) are unchanged: private,
-- hash-only, never retrievable.
--
-- * `public_code` has NO select grant. The only read path is location_code_for_print(), which
--   checks organisation/building access, returns one active code, and records a `reprinted`
--   event. There is no function that lists codes.
-- * Lookups for guests still use token_hash; rate limits and abuse controls are unchanged.
-- * A trigger verifies sha256(public_code) = token_hash, so a stored code always matches.
-- * Revocation (manual or by rotation) erases public_code: a dead code is not kept.
-- * Existing hash-only codes stay valid but CANNOT be recovered; reprinting them requires a
--   deliberate replacement (rotation), which makes their printed copies stop working.
-- * Audit events never contain the code.

alter table public.location_tokens
  add column public_code text unique
    check (public_code is null or public_code ~ '^loc_[A-Za-z0-9_-]{43}$');
alter table public.location_tokens
  add column reprintable boolean generated always as (public_code is not null) stored;
grant insert (public_code) on public.location_tokens to authenticated;
-- The flag (not the code) is readable, so the UI can offer "Reprint" or explain replacement.
grant select (reprintable) on public.location_tokens to authenticated;

create function private.location_tokens_verify_code()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.public_code is not null
     and new.token_hash is distinct from extensions.digest(new.public_code, 'sha256') then
    raise exception 'location code does not match its hash' using errcode = 'TK005';
  end if;
  return new;
end; $$;
create trigger location_tokens_verify_code before insert on public.location_tokens
  for each row execute function private.location_tokens_verify_code();

create function private.location_tokens_erase_revoked_code()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'revoked' then new.public_code := null; end if;
  -- public_code is never changed by an update otherwise (no update grant either).
  if new.status = 'active' and new.public_code is distinct from old.public_code then
    raise exception 'location code is immutable' using errcode = '23514';
  end if;
  return new;
end; $$;
create trigger location_tokens_erase_revoked_code before update on public.location_tokens
  for each row execute function private.location_tokens_erase_revoked_code();

-- Lifecycle audit (no codes, no hashes).
create table public.location_code_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null,
  building_id uuid not null,
  space_id uuid not null,
  location_token_id uuid not null,
  event_type text not null check (event_type in ('issued', 'reprinted', 'rotated', 'revoked')),
  actor_user_id uuid,
  data jsonb not null default '{}'::jsonb check (pg_catalog.octet_length(data::text) <= 1000),
  created_at timestamptz not null default now(),
  constraint location_code_events_token foreign key (organization_id, location_token_id)
    references public.location_tokens (organization_id, id) on delete restrict
);
create index location_code_events_token_idx on public.location_code_events (location_token_id, id);
alter table public.location_code_events enable row level security;
alter table public.location_code_events force row level security;
revoke all on public.location_code_events from anon, authenticated, intake_gateway;
grant select on public.location_code_events to authenticated;
create policy location_code_events_select on public.location_code_events for select to authenticated
  using (private.can_access_building(organization_id, building_id));
create trigger location_code_events_immutable before update or delete on public.location_code_events
  for each row execute function private.ticket_events_immutable();

create function private.location_tokens_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.location_code_events (organization_id, building_id, space_id, location_token_id, event_type, actor_user_id, data)
    values (new.organization_id, new.building_id, new.space_id, new.id, 'issued', (select auth.uid()),
            pg_catalog.jsonb_build_object('reprintable', new.public_code is not null));
  elsif old.status = 'active' and new.status = 'revoked' then
    -- Inside the rotation trigger (issuing a replacement) the depth is > 1.
    insert into public.location_code_events (organization_id, building_id, space_id, location_token_id, event_type, actor_user_id)
    values (new.organization_id, new.building_id, new.space_id, new.id,
            case when pg_catalog.pg_trigger_depth() > 1 then 'rotated' else 'revoked' end, (select auth.uid()));
  end if;
  return null;
end; $$;
create trigger location_tokens_audit after insert or update on public.location_tokens
  for each row execute function private.location_tokens_audit();

-- The only way to read a code: one active token, building access required, audited.
create function private.location_code_for_print(p_location_token_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare v public.location_tokens;
begin
  select * into v from public.location_tokens where id = p_location_token_id for update;
  if not found or not private.can_access_building(v.organization_id, v.building_id) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  if v.status <> 'active' or v.public_code is null then
    return null; -- revoked, or a legacy hash-only code: cannot be reprinted
  end if;
  insert into public.location_code_events (organization_id, building_id, space_id, location_token_id, event_type, actor_user_id)
  values (v.organization_id, v.building_id, v.space_id, v.id, 'reprinted', (select auth.uid()));
  return v.public_code;
end; $$;

create function public.location_code_for_print(p_location_token_id uuid) returns text
  language sql security invoker set search_path = '' as $$ select private.location_code_for_print(p_location_token_id); $$;

revoke execute on function private.location_tokens_verify_code() from public, anon, authenticated;
revoke execute on function private.location_tokens_erase_revoked_code() from public, anon, authenticated;
revoke execute on function private.location_tokens_audit() from public, anon, authenticated;
revoke execute on function private.location_code_for_print(uuid) from public, anon;
revoke execute on function public.location_code_for_print(uuid) from public, anon;
grant execute on function private.location_code_for_print(uuid) to authenticated;
grant execute on function public.location_code_for_print(uuid) to authenticated;
