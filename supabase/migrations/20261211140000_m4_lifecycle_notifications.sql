-- M4 lifecycle and notifications (GEN-009 §6–§13). Additive.
--
-- * Resolution confirmation (T7), rejection (T9), management-reviewed closure (T8), reopen
--   requests on closed tickets (T10a) with management approval (T10b) or decline (T10c).
-- * Tracking capability expiry: 30 days after closure (per-organisation setting), cleared on
--   reopening if not yet expired; manager revocation.
-- * Guest actions through the intake gateway (tracking capability), tenant-representative
--   actions through authenticated functions; both see public projections only.
-- * Durable, provider-neutral notification outbox filled by a trigger on ticket_events (same
--   transaction as every audited change), processed by a least-privilege worker role.
-- Error codes as DEC-046 (TK001 invalid transition, TK005 input, 42501 not permitted).

-- ===========================================================================
-- 1. Lifecycle columns, tenant-rep actor kind, per-organisation tracking window
-- ===========================================================================
create type public.closure_type as enum ('tenant_confirmed', 'management_reviewed');

alter table public.tickets
  add column closed_at timestamptz,
  add column closure_type public.closure_type,
  add column closed_by_kind text check (closed_by_kind is null or closed_by_kind in ('guest', 'tenant_rep', 'staff')),
  add column closed_by_user uuid,
  add column reopen_count integer not null default 0 check (reopen_count >= 0),
  add constraint tickets_closure_consistent check ((closed_at is null) = (closure_type is null));
grant select (closed_at, closure_type, closed_by_kind, closed_by_user, reopen_count) on public.tickets to authenticated;

alter table public.ticket_events drop constraint ticket_events_actor_kind_check;
alter table public.ticket_events add constraint ticket_events_actor_kind_check
  check (actor_kind in ('guest', 'tenant_rep', 'staff', 'system'));

alter table public.organizations
  add column tracking_expiry_days integer not null default 30 check (tracking_expiry_days between 1 and 365);

alter table intake.rate_limit_policies drop constraint rate_limit_policies_scope_check;
alter table intake.rate_limit_policies add constraint rate_limit_policies_scope_check
  check (scope in ('location', 'source', 'source_location', 'organization', 'tracking_action'));
insert into intake.rate_limit_policies (scope, max_hits, window_length) values ('tracking_action', 10, interval '1 hour');

-- ===========================================================================
-- 2. Reopen requests (T10a/b/c)
-- ===========================================================================
create table public.ticket_reopen_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  ticket_id uuid not null,
  requested_by_kind text not null check (requested_by_kind in ('guest', 'tenant_rep')),
  requested_by_user uuid,
  reason text not null check (char_length(reason) between 3 and 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  decided_by uuid,
  decided_at timestamptz,
  decision_reason text check (decision_reason is null or char_length(decision_reason) between 3 and 1000),
  created_at timestamptz not null default now(),
  constraint reopen_requests_ticket_same_org foreign key (organization_id, ticket_id)
    references public.tickets (organization_id, id) on delete restrict,
  constraint reopen_requests_decision_consistent check ((status = 'pending') = (decided_at is null))
);
create unique index ticket_reopen_requests_one_pending on public.ticket_reopen_requests (ticket_id) where status = 'pending';
alter table public.ticket_reopen_requests enable row level security;
alter table public.ticket_reopen_requests force row level security;
revoke all on public.ticket_reopen_requests from anon, authenticated, intake_gateway;
grant select on public.ticket_reopen_requests to authenticated;
create policy reopen_requests_select_managers on public.ticket_reopen_requests for select to authenticated using (
  exists (select 1 from public.tickets t where t.id = ticket_id and t.organization_id = ticket_reopen_requests.organization_id
          and private.can_access_building(t.organization_id, t.building_id))
);

-- ===========================================================================
-- 3. Shared lifecycle helpers (internal; not executable by any client role)
-- ===========================================================================
-- Append an event with an explicit actor (guest / tenant_rep / staff).
create function private.append_event(
  p_ticket public.tickets, p_type text, p_visibility public.ticket_event_visibility,
  p_actor_kind text, p_actor_user uuid, p_data jsonb default '{}'
)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  insert into public.ticket_events (organization_id, ticket_id, event_type, visibility, actor_user_id, actor_kind, data)
  values (p_ticket.organization_id, p_ticket.id, p_type, p_visibility, p_actor_user, p_actor_kind, p_data)
  returning id into v_id;
  update public.tickets set last_activity_at = pg_catalog.now() where id = p_ticket.id;
  return v_id;
end; $$;

-- Close a resolved ticket (T7/T8) and start the tracking expiry clock.
create function private.apply_closure(
  p_ticket public.tickets, p_type public.closure_type, p_actor_kind text, p_actor_user uuid
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_days integer;
begin
  update public.tickets
     set status = 'closed', closed_at = pg_catalog.now(), closure_type = p_type,
         closed_by_kind = p_actor_kind, closed_by_user = p_actor_user
   where id = p_ticket.id;
  perform private.append_event(p_ticket, 'ticket.status_changed', 'public', p_actor_kind, p_actor_user,
    pg_catalog.jsonb_build_object('from', p_ticket.status, 'to', 'closed'));
  perform private.append_event(p_ticket, 'ticket.closed', 'public', p_actor_kind, p_actor_user,
    pg_catalog.jsonb_build_object('closure_type', p_type));
  select o.tracking_expiry_days into v_days from public.organizations o where o.id = p_ticket.organization_id;
  update public.tracking_tokens
     set expires_at = pg_catalog.now() + pg_catalog.make_interval(days => v_days)
   where ticket_id = p_ticket.id and revoked_at is null and expires_at is null;
end; $$;

-- Reopen (T9 from resolved, T10b from closed). Keeps the active assignment (§4.3), increments
-- reopen_count, and restores tracking for capabilities that have NOT yet expired.
create function private.apply_reopen(
  p_ticket public.tickets, p_actor_kind text, p_actor_user uuid, p_event_type text, p_data jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.tickets
     set status = 'reopened', reopen_count = reopen_count + 1,
         closed_at = null, closure_type = null, closed_by_kind = null, closed_by_user = null
   where id = p_ticket.id;
  perform private.append_event(p_ticket, p_event_type, 'public', p_actor_kind, p_actor_user, p_data);
  perform private.append_event(p_ticket, 'ticket.status_changed', 'public', p_actor_kind, p_actor_user,
    pg_catalog.jsonb_build_object('from', p_ticket.status, 'to', 'reopened'));
  update public.tracking_tokens set expires_at = null
   where ticket_id = p_ticket.id and revoked_at is null and expires_at is not null and expires_at > pg_catalog.now();
end; $$;

-- The occupant-side actions shared by guests (tracking capability) and tenant representatives.
-- Returns an outcome instead of raising so the caller can show a plain-language result:
-- 'done' | 'stale' (status changed since the page was shown) | 'invalid' (input).
create function private.occupant_action(
  p_ticket_id uuid, p_action text, p_expected_status text, p_reason text, p_actor_kind text, p_actor_user uuid
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v public.tickets;
  v_reason text := nullif(pg_catalog.btrim(p_reason), '');
begin
  select * into v from public.tickets where id = p_ticket_id for update;
  if not found then return 'stale'; end if;
  if v.status::text is distinct from p_expected_status then return 'stale'; end if;
  if p_action = 'confirm' then
    if v.status <> 'resolved' then return 'stale'; end if;
    perform private.apply_closure(v, 'tenant_confirmed', p_actor_kind, p_actor_user);
    return 'done';
  elsif p_action = 'reject' then
    if v.status <> 'resolved' then return 'stale'; end if;
    if v_reason is null or char_length(v_reason) not between 3 and 1000 then return 'invalid'; end if;
    perform private.apply_reopen(v, p_actor_kind, p_actor_user, 'ticket.resolution_rejected',
      pg_catalog.jsonb_build_object('reason', v_reason));
    return 'done';
  elsif p_action = 'request_reopen' then
    if v.status <> 'closed' then return 'stale'; end if;
    if v_reason is null or char_length(v_reason) not between 3 and 1000 then return 'invalid'; end if;
    if exists (select 1 from public.ticket_reopen_requests r where r.ticket_id = v.id and r.status = 'pending') then
      return 'stale';
    end if;
    insert into public.ticket_reopen_requests (organization_id, ticket_id, requested_by_kind, requested_by_user, reason)
    values (v.organization_id, v.id, p_actor_kind, p_actor_user, v_reason);
    perform private.append_event(v, 'ticket.reopen_requested', 'public', p_actor_kind, p_actor_user,
      pg_catalog.jsonb_build_object('reason', v_reason));
    return 'done';
  end if;
  return 'invalid';
end; $$;

-- ===========================================================================
-- 4. Public projection (shared by guest tracking and tenant representatives)
-- ===========================================================================
-- Only: reference, location label, category, status, closure type, reported time, whether a
-- reopen request is pending, and public events (no actors, no reasons, no notes, no names).
create function private.public_projection(p_ticket_id uuid)
returns table (
  reference text, location_label text, category_label text, status text, closure_type text,
  reported_at timestamptz, reopen_pending boolean, events jsonb
)
language sql stable security definer set search_path = '' as $$
  select k.reference, coalesce(lt.public_label, f.label || ' · ' || s.name), c.label, k.status::text,
    k.closure_type::text, k.created_at,
    exists (select 1 from public.ticket_reopen_requests r where r.ticket_id = k.id and r.status = 'pending'),
    coalesce((
      select pg_catalog.jsonb_agg(
               pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
                 'type', e.event_type, 'at', e.created_at,
                 'to', case when e.event_type = 'ticket.status_changed' then e.data ->> 'to' end,
                 'closure', case when e.event_type = 'ticket.closed' then e.data ->> 'closure_type' end,
                 'body', case when e.event_type = 'ticket.public_update_published' then e.data ->> 'body' end))
               order by e.id)
      from public.ticket_events e
      where e.ticket_id = k.id and e.organization_id = k.organization_id and e.visibility = 'public'
        and e.event_type in ('ticket.reported', 'ticket.status_changed', 'ticket.public_update_published',
                             'ticket.closed', 'ticket.resolution_rejected', 'ticket.reopen_requested',
                             'ticket.reopen_request_declined', 'ticket.reopened')
        and not exists (select 1 from public.ticket_events r where r.ticket_id = k.id and r.event_type = 'ticket.event_retracted'
                        and (r.data ->> 'event_id')::bigint = e.id)
    ), '[]'::jsonb)
  from public.tickets k
  join public.spaces s on s.id = k.space_id
  join public.floors f on f.id = s.floor_id
  join public.issue_categories c on c.id = k.category_id
  left join public.location_tokens lt on lt.id = k.location_token_id
  where k.id = p_ticket_id;
$$;

-- A tracking capability → its ticket, only while valid (not revoked, not expired).
create function private.tracking_ticket(p_tracking_token_hash bytea)
returns table (ticket_id uuid, token_id uuid)
language sql stable security definer set search_path = '' as $$
  select t.ticket_id, t.id from public.tracking_tokens t
  where p_tracking_token_hash is not null and octet_length(p_tracking_token_hash) = 32
    and t.token_hash = p_tracking_token_hash and t.revoked_at is null
    and (t.expires_at is null or t.expires_at > pg_catalog.now());
$$;

drop function intake.track(bytea);
create function intake.track(p_tracking_token_hash bytea)
returns table (
  reference text, location_label text, category_label text, status text, closure_type text,
  reported_at timestamptz, reopen_pending boolean, events jsonb
)
language plpgsql stable security definer set search_path = '' as $$
declare v_ticket uuid;
begin
  select tt.ticket_id into v_ticket from private.tracking_ticket(p_tracking_token_hash) tt;
  if v_ticket is null then return; end if;
  return query select * from private.public_projection(v_ticket);
end; $$;

-- Guest action through the tracking capability (intake gateway only). Rate limited per
-- capability; the expected status makes duplicates and conflicting concurrent actions safe.
-- Outcomes: done | stale | invalid | unavailable | rate_limited.
create function intake.tracking_action(
  p_tracking_token_hash bytea, p_action text, p_expected_status text, p_reason text default null
)
returns text language plpgsql security definer set search_path = '' as $$
declare v_ticket uuid; v_token uuid;
begin
  if p_action is null or p_action not in ('confirm', 'reject', 'request_reopen') then return 'invalid'; end if;
  select tt.ticket_id, tt.token_id into v_ticket, v_token from private.tracking_ticket(p_tracking_token_hash) tt;
  if v_ticket is null then return 'unavailable'; end if;
  if not intake.rate_limit_hit('tracking_action', v_token::text) then return 'rate_limited'; end if;
  return private.occupant_action(v_ticket, p_action, p_expected_status, p_reason, 'guest', null);
end; $$;

-- ===========================================================================
-- 5. Tenant representatives (own company's tickets, public projection only)
-- ===========================================================================
create function private.is_company_ticket(p_ticket_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tickets t where t.id = p_ticket_id and t.tenant_company_id_at_report is not null
                 and private.is_tenant_rep_for(t.organization_id, t.tenant_company_id_at_report));
$$;

create function private.company_tickets(p_organization_id uuid)
returns table (ticket_id uuid, reference text, status text, closure_type text, category_label text,
               location_label text, reported_at timestamptz, last_activity_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.id, t.reference, t.status::text, t.closure_type::text, c.label, f.label || ' · ' || s.name, t.created_at, t.last_activity_at
  from public.tickets t
  join public.spaces s on s.id = t.space_id
  join public.floors f on f.id = s.floor_id
  join public.issue_categories c on c.id = t.category_id
  where t.organization_id = p_organization_id and t.tenant_company_id_at_report is not null
    and private.is_tenant_rep_for(t.organization_id, t.tenant_company_id_at_report)
  order by (t.status = 'resolved') desc, t.last_activity_at desc
  limit 200;
$$;

create function private.company_ticket(p_ticket_id uuid)
returns table (reference text, location_label text, category_label text, status text, closure_type text,
               reported_at timestamptz, reopen_pending boolean, events jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_company_ticket(p_ticket_id) then return; end if;
  return query select * from private.public_projection(p_ticket_id);
end; $$;

create function private.company_ticket_action(p_ticket_id uuid, p_action text, p_expected_status text, p_reason text default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if p_action is null or p_action not in ('confirm', 'reject', 'request_reopen') then return 'invalid'; end if;
  if not private.is_company_ticket(p_ticket_id) then raise exception 'not permitted' using errcode = '42501'; end if;
  return private.occupant_action(p_ticket_id, p_action, p_expected_status, p_reason, 'tenant_rep', (select auth.uid()));
end; $$;

-- ===========================================================================
-- 6. Management lifecycle operations (T8, T9 by staff, T10b, T10c, revocation)
-- ===========================================================================
create function private.ticket_close_reviewed(p_ticket_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_reason text := pg_catalog.btrim(p_reason);
begin
  if v.status <> 'resolved' then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 1000 then
    raise exception 'closure reason required' using errcode = 'TK005';
  end if;
  -- The reason is internal; the public record says only "closed by building management".
  perform private.append_event(v, 'ticket.closure_reason', 'internal', 'staff', (select auth.uid()),
    pg_catalog.jsonb_build_object('reason', v_reason));
  perform private.apply_closure(v, 'management_reviewed', 'staff', (select auth.uid()));
end; $$;

create function private.ticket_reject_resolution(p_ticket_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_reason text := pg_catalog.btrim(p_reason);
begin
  if v.status <> 'resolved' then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 1000 then
    raise exception 'reason required' using errcode = 'TK005';
  end if;
  perform private.apply_reopen(v, 'staff', (select auth.uid()), 'ticket.resolution_rejected',
    pg_catalog.jsonb_build_object('reason', v_reason));
end; $$;

-- T10b: reopen a closed ticket (reviewing a pending request, or on management's initiative).
create function private.ticket_reopen(p_ticket_id uuid, p_reason text, p_request_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_reason text := pg_catalog.btrim(p_reason); v_req uuid;
begin
  if v.status <> 'closed' then raise exception 'invalid transition' using errcode = 'TK001'; end if;
  if v_reason is null or char_length(v_reason) not between 3 and 1000 then
    raise exception 'reason required' using errcode = 'TK005';
  end if;
  if p_request_id is not null then
    update public.ticket_reopen_requests
       set status = 'approved', decided_by = (select auth.uid()), decided_at = pg_catalog.now(), decision_reason = v_reason
     where id = p_request_id and ticket_id = v.id and status = 'pending'
     returning id into v_req;
    if v_req is null then raise exception 'request already decided' using errcode = 'TK001'; end if;
  end if;
  perform private.apply_reopen(v, 'staff', (select auth.uid()), 'ticket.reopened',
    pg_catalog.jsonb_build_object('reason', v_reason, 'request_id', v_req,
                                  'previous_closure', v.closure_type, 'previous_closed_at', v.closed_at));
end; $$;

-- T10c: decline a pending reopen request; the ticket stays closed.
create function private.ticket_decline_reopen(p_ticket_id uuid, p_request_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_reason text := pg_catalog.btrim(p_reason); v_req uuid;
begin
  if v_reason is null or char_length(v_reason) not between 3 and 1000 then
    raise exception 'reason required' using errcode = 'TK005';
  end if;
  update public.ticket_reopen_requests
     set status = 'declined', decided_by = (select auth.uid()), decided_at = pg_catalog.now(), decision_reason = v_reason
   where id = p_request_id and ticket_id = v.id and status = 'pending'
   returning id into v_req;
  if v_req is null then raise exception 'request already decided' using errcode = 'TK001'; end if;
  perform private.append_event(v, 'ticket.reopen_request_declined', 'public', 'staff', (select auth.uid()),
    pg_catalog.jsonb_build_object('request_id', v_req, 'reason', v_reason));
end; $$;

-- Revoke every tracking capability of a ticket (existing cookie sessions stop working at once,
-- because each view re-checks the token in the database).
create function private.ticket_revoke_tracking(p_ticket_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v public.tickets := private.lock_ticket_for_manager(p_ticket_id); v_count integer;
begin
  update public.tracking_tokens set revoked_at = pg_catalog.now() where ticket_id = v.id and revoked_at is null;
  get diagnostics v_count = row_count;
  if v_count > 0 then
    perform private.append_event(v, 'ticket.tracking_revoked', 'internal', 'staff', (select auth.uid()),
      pg_catalog.jsonb_build_object('count', v_count));
  end if;
  return v_count;
end; $$;

-- Actor display names for a ticket's history (managers / assignees of that ticket). Names come
-- from profiles even if the membership is no longer active, so attribution survives
-- suspension; a deleted account shows as "former staff" in the UI.
create function private.ticket_actor_names(p_ticket_id uuid)
returns table (user_id uuid, display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tickets t where t.id = p_ticket_id
                 and (private.can_manage_ticket(t.organization_id, t.building_id) or t.id in (select private.my_assigned_ticket_ids()))) then
    return;
  end if;
  return query
    select distinct p.user_id, p.display_name
    from public.ticket_events e join public.profiles p on p.user_id = e.actor_user_id
    where e.ticket_id = p_ticket_id and e.actor_kind in ('staff', 'tenant_rep');
end; $$;

-- ===========================================================================
-- 7. Notification outbox (DEC-007): schema `notify`, never exposed to the Data API
-- ===========================================================================
create schema notify;
revoke all on schema notify from public, anon, authenticated, intake_gateway;

create table notify.outbox (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  building_id uuid not null,
  ticket_id uuid not null,
  source_event_id bigint not null,
  event_type text not null check (event_type in (
    'report_submitted', 'assignment_created', 'public_update', 'resolution_recorded', 'resolution_rejected',
    'reopen_requested', 'reopen_approved', 'reopen_declined', 'management_closure')),
  recipient_kind text not null check (recipient_kind in ('manager', 'assignee', 'contractor', 'reporter', 'tenant_rep')),
  -- Who, without copying contact details: a staff/tenant-rep user id, a contractor personnel id,
  -- or nothing for the reporter (the address is read from the ticket at delivery time).
  recipient_user_id uuid,
  recipient_personnel_id uuid,
  channel text not null default 'email' check (channel = 'email'),
  idempotency_key text not null unique,
  status text not null default 'queued' check (status in ('queued', 'sending', 'retry', 'sent', 'failed', 'skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  locked_until timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  created_at timestamptz not null default now(),
  processed_at timestamptz,
  sent_at timestamptz,
  constraint outbox_ticket_same_org foreign key (organization_id, ticket_id) references public.tickets (organization_id, id) on delete restrict
);
create index outbox_due_idx on notify.outbox (next_attempt_at) where status in ('queued', 'retry', 'sending');
create index outbox_ticket_idx on notify.outbox (ticket_id);
alter table notify.outbox enable row level security;
alter table notify.outbox force row level security;
revoke all on notify.outbox from public, anon, authenticated, intake_gateway;

create table notify.policy (
  singleton boolean primary key default true check (singleton),
  max_attempts integer not null check (max_attempts between 1 and 20),
  base_backoff interval not null,
  max_backoff interval not null
);
insert into notify.policy values (true, 5, interval '1 minute', interval '1 hour');
alter table notify.policy enable row level security;
alter table notify.policy force row level security;
revoke all on notify.policy from public, anon, authenticated, intake_gateway;

create function private.enqueue_notification(
  p_ticket public.tickets, p_event_id bigint, p_type text, p_kind text, p_user uuid default null, p_personnel uuid default null
)
returns void language sql security definer set search_path = '' as $$
  insert into notify.outbox (organization_id, building_id, ticket_id, source_event_id, event_type, recipient_kind,
                             recipient_user_id, recipient_personnel_id, idempotency_key)
  values (p_ticket.organization_id, p_ticket.building_id, p_ticket.id, p_event_id, p_type, p_kind, p_user, p_personnel,
          p_type || ':' || p_event_id || ':' || p_kind || ':' || coalesce(p_user::text, p_personnel::text, 'reporter'))
  on conflict (idempotency_key) do nothing;
$$;

-- Recipient eligibility (explicit):
--   managers   = active building managers assigned to the building; if none, active org admins
--   assignee   = active assignment: staff → their user; contractor → only if a contact email exists
--   reporter   = only if the reporter left an email (they asked for direct updates)
--   tenant_rep = active representatives of the tenant company the ticket was attributed to
create function private.notify_for_event()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  t public.tickets;
  v_type text;
  v_managers boolean := false;
  v_assignee boolean := false;
  v_occupant boolean := false;
  r record;
begin
  v_type := case new.event_type
    when 'ticket.reported' then 'report_submitted'
    when 'ticket.assignment_created' then 'assignment_created'
    when 'ticket.public_update_published' then 'public_update'
    when 'ticket.resolved' then 'resolution_recorded'
    when 'ticket.resolution_rejected' then 'resolution_rejected'
    when 'ticket.reopen_requested' then 'reopen_requested'
    when 'ticket.reopened' then 'reopen_approved'
    when 'ticket.reopen_request_declined' then 'reopen_declined'
    when 'ticket.closed' then case when new.data ->> 'closure_type' = 'management_reviewed' then 'management_closure' end
  end;
  if v_type is null then return new; end if;
  select * into t from public.tickets where id = new.ticket_id;

  v_managers := v_type in ('report_submitted', 'resolution_rejected', 'reopen_requested');
  v_assignee := v_type in ('assignment_created', 'resolution_rejected', 'reopen_approved');
  v_occupant := v_type in ('public_update', 'resolution_recorded', 'reopen_approved', 'reopen_declined', 'management_closure');

  if v_managers then
    for r in
      select distinct m.user_id from public.organization_memberships m
      join public.building_assignments ba on ba.membership_id = m.id and ba.organization_id = m.organization_id
      where m.organization_id = t.organization_id and m.status = 'active' and m.role = 'building_manager' and ba.building_id = t.building_id
    loop
      perform private.enqueue_notification(t, new.id, v_type, 'manager', r.user_id);
    end loop;
    if not found then
      for r in select m.user_id from public.organization_memberships m
               where m.organization_id = t.organization_id and m.status = 'active' and m.role = 'org_admin'
      loop
        perform private.enqueue_notification(t, new.id, v_type, 'manager', r.user_id);
      end loop;
    end if;
  end if;

  if v_assignee then
    for r in
      select p.id as personnel_id, p.kind, p.email, m.user_id
      from public.ticket_assignments a
      join public.maintenance_personnel p on p.id = a.personnel_id
      left join public.organization_memberships m on m.id = p.membership_id and m.status = 'active'
      where a.ticket_id = t.id and a.ended_at is null and p.is_active
    loop
      if r.kind = 'staff' and r.user_id is not null then
        perform private.enqueue_notification(t, new.id, v_type, 'assignee', r.user_id);
      elsif r.kind = 'contractor' and r.email is not null then
        perform private.enqueue_notification(t, new.id, v_type, 'contractor', null, r.personnel_id);
      end if;
    end loop;
  end if;

  if v_occupant then
    if t.reporter_email is not null then
      perform private.enqueue_notification(t, new.id, v_type, 'reporter');
    end if;
    if t.tenant_company_id_at_report is not null then
      for r in select m.user_id from public.organization_memberships m
               where m.organization_id = t.organization_id and m.status = 'active' and m.role = 'tenant_rep'
                 and m.tenant_company_id = t.tenant_company_id_at_report
      loop
        perform private.enqueue_notification(t, new.id, v_type, 'tenant_rep', r.user_id);
      end loop;
    end if;
  end if;
  return new;
end; $$;
create trigger ticket_events_notify after insert on public.ticket_events
  for each row execute function private.notify_for_event();

-- Manager view of a ticket's notification states (no addresses, no content).
create function private.ticket_notifications(p_ticket_id uuid)
returns table (event_type text, recipient_kind text, status text, attempts integer, created_at timestamptz, sent_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.tickets t where t.id = p_ticket_id and private.can_manage_ticket(t.organization_id, t.building_id)) then
    return;
  end if;
  return query select o.event_type, o.recipient_kind, o.status, o.attempts, o.created_at, o.sent_at
    from notify.outbox o where o.ticket_id = p_ticket_id order by o.created_at;
end; $$;

-- ===========================================================================
-- 8. Worker interface (role notify_gateway; a local login is provisioned per run)
-- ===========================================================================
do $$ begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = 'notify_gateway') then
    create role notify_gateway nologin noinherit;
  end if;
end $$;
-- Like intake_gateway: the owner may SET ROLE for tests, but never inherits its privileges.
grant notify_gateway to postgres with inherit false, set true;
grant usage on schema notify to notify_gateway;

-- Claim due work with a lease. SKIP LOCKED lets several workers run safely; an expired lease
-- (worker stopped mid-delivery) makes the row claimable again.
create function notify.claim(p_limit integer, p_lease_seconds integer)
returns table (id uuid, event_type text, recipient_kind text, attempts integer)
language sql security definer set search_path = '' as $$
  update notify.outbox o
     set status = 'sending', attempts = o.attempts + 1,
         locked_until = pg_catalog.now() + pg_catalog.make_interval(secs => greatest(10, least(p_lease_seconds, 600)))
   where o.id in (
     select c.id from notify.outbox c
     where (c.status in ('queued', 'retry') and c.next_attempt_at <= pg_catalog.now())
        or (c.status = 'sending' and c.locked_until < pg_catalog.now())
     order by c.next_attempt_at
     limit greatest(1, least(p_limit, 50))
     for update skip locked)
  returning o.id, o.event_type, o.recipient_kind, o.attempts;
$$;

-- Everything a template may use, resolved at delivery time. Occupant notifications carry only
-- public information; internal notes, reasons and staff names are never included. A retracted
-- public update is reported as `retracted` so it is skipped, not sent.
create function notify.render(p_id uuid)
returns table (
  recipient_email text, event_type text, recipient_kind text, reference text, building_name text,
  location_label text, category_label text, status text, public_body text, retracted boolean
)
language sql stable security definer set search_path = '' as $$
  select
    case o.recipient_kind
      when 'reporter' then k.reporter_email
      when 'contractor' then p.email
      else u.email::text
    end,
    o.event_type, o.recipient_kind, k.reference, b.name, f.label || ' · ' || s.name, c.label, k.status::text,
    case when o.event_type = 'public_update' then e.data ->> 'body' end,
    exists (select 1 from public.ticket_events r where r.ticket_id = k.id and r.event_type = 'ticket.event_retracted'
            and (r.data ->> 'event_id')::bigint = o.source_event_id)
  from notify.outbox o
  join public.tickets k on k.id = o.ticket_id
  join public.buildings b on b.id = k.building_id
  join public.spaces s on s.id = k.space_id
  join public.floors f on f.id = s.floor_id
  join public.issue_categories c on c.id = k.category_id
  join public.ticket_events e on e.id = o.source_event_id
  left join auth.users u on u.id = o.recipient_user_id
  left join public.maintenance_personnel p on p.id = o.recipient_personnel_id
  where o.id = p_id and o.status = 'sending';
$$;

create function notify.mark_sent(p_id uuid)
returns boolean language sql security definer set search_path = '' as $$
  update notify.outbox set status = 'sent', sent_at = pg_catalog.now(), processed_at = pg_catalog.now(),
                           locked_until = null, last_error = null
   where id = p_id and status = 'sending'
  returning true;
$$;

create function notify.mark_skipped(p_id uuid, p_reason text)
returns boolean language sql security definer set search_path = '' as $$
  update notify.outbox set status = 'skipped', processed_at = pg_catalog.now(), locked_until = null,
                           last_error = left(p_reason, 300)
   where id = p_id and status = 'sending'
  returning true;
$$;

-- Failed attempt: exponential backoff (base × 2^(attempts-1), capped) until max_attempts.
create function notify.mark_failed(p_id uuid, p_error text)
returns text language plpgsql security definer set search_path = '' as $$
declare v notify.outbox; pol notify.policy; v_status text;
begin
  select * into pol from notify.policy;
  select * into v from notify.outbox where id = p_id and status = 'sending' for update;
  if not found then return null; end if;
  v_status := case when v.attempts >= pol.max_attempts then 'failed' else 'retry' end;
  update notify.outbox
     set status = v_status, locked_until = null, last_error = left(p_error, 300),
         processed_at = case when v_status = 'failed' then pg_catalog.now() end,
         next_attempt_at = pg_catalog.now() + least(pol.max_backoff, pol.base_backoff * power(2, greatest(v.attempts - 1, 0)))
   where id = p_id;
  return v_status;
end; $$;

-- ===========================================================================
-- 9. Public wrappers and privileges
-- ===========================================================================
create function public.ticket_close_reviewed(p_ticket_id uuid, p_reason text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_close_reviewed(p_ticket_id, p_reason); $$;
create function public.ticket_reject_resolution(p_ticket_id uuid, p_reason text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_reject_resolution(p_ticket_id, p_reason); $$;
create function public.ticket_reopen(p_ticket_id uuid, p_reason text, p_request_id uuid default null) returns void language sql security invoker set search_path = '' as $$ select private.ticket_reopen(p_ticket_id, p_reason, p_request_id); $$;
create function public.ticket_decline_reopen(p_ticket_id uuid, p_request_id uuid, p_reason text) returns void language sql security invoker set search_path = '' as $$ select private.ticket_decline_reopen(p_ticket_id, p_request_id, p_reason); $$;
create function public.ticket_revoke_tracking(p_ticket_id uuid) returns integer language sql security invoker set search_path = '' as $$ select private.ticket_revoke_tracking(p_ticket_id); $$;
create function public.ticket_actor_names(p_ticket_id uuid) returns table (user_id uuid, display_name text) language sql stable security invoker set search_path = '' as $$ select * from private.ticket_actor_names(p_ticket_id); $$;
create function public.ticket_notifications(p_ticket_id uuid) returns table (event_type text, recipient_kind text, status text, attempts integer, created_at timestamptz, sent_at timestamptz) language sql stable security invoker set search_path = '' as $$ select * from private.ticket_notifications(p_ticket_id); $$;
create function public.company_tickets(p_organization_id uuid) returns table (ticket_id uuid, reference text, status text, closure_type text, category_label text, location_label text, reported_at timestamptz, last_activity_at timestamptz) language sql stable security invoker set search_path = '' as $$ select * from private.company_tickets(p_organization_id); $$;
create function public.company_ticket(p_ticket_id uuid) returns table (reference text, location_label text, category_label text, status text, closure_type text, reported_at timestamptz, reopen_pending boolean, events jsonb) language sql stable security invoker set search_path = '' as $$ select * from private.company_ticket(p_ticket_id); $$;
create function public.company_ticket_action(p_ticket_id uuid, p_action text, p_expected_status text, p_reason text default null) returns text language sql security invoker set search_path = '' as $$ select private.company_ticket_action(p_ticket_id, p_action, p_expected_status, p_reason); $$;

-- Internal helpers: nobody but the owner.
do $$
declare f text;
begin
  foreach f in array array[
    'private.append_event(public.tickets, text, public.ticket_event_visibility, text, uuid, jsonb)',
    'private.apply_closure(public.tickets, public.closure_type, text, uuid)',
    'private.apply_reopen(public.tickets, text, uuid, text, jsonb)',
    'private.occupant_action(uuid, text, text, text, text, uuid)',
    'private.public_projection(uuid)',
    'private.tracking_ticket(bytea)',
    'private.enqueue_notification(public.tickets, bigint, text, text, uuid, uuid)',
    'private.notify_for_event()'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
  end loop;
  -- Signed-in operations (the private functions decide who may act).
  foreach f in array array[
    'private.is_company_ticket(uuid)', 'private.company_tickets(uuid)', 'private.company_ticket(uuid)',
    'private.company_ticket_action(uuid, text, text, text)', 'private.ticket_close_reviewed(uuid, text)',
    'private.ticket_reject_resolution(uuid, text)', 'private.ticket_reopen(uuid, text, uuid)',
    'private.ticket_decline_reopen(uuid, uuid, text)', 'private.ticket_revoke_tracking(uuid)',
    'private.ticket_actor_names(uuid)', 'private.ticket_notifications(uuid)',
    'public.ticket_close_reviewed(uuid, text)', 'public.ticket_reject_resolution(uuid, text)',
    'public.ticket_reopen(uuid, text, uuid)', 'public.ticket_decline_reopen(uuid, uuid, text)',
    'public.ticket_revoke_tracking(uuid)', 'public.ticket_actor_names(uuid)', 'public.ticket_notifications(uuid)',
    'public.company_tickets(uuid)', 'public.company_ticket(uuid)', 'public.company_ticket_action(uuid, text, text, text)'
  ] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

revoke execute on all functions in schema intake from public, anon, authenticated, intake_gateway;
grant execute on function intake.resolve_location(bytea) to intake_gateway;
grant execute on function intake.submit_report(bytea, bytea, uuid, bytea, text, text, text, text, text, bytea[], text[], integer[], integer[]) to intake_gateway;
grant execute on function intake.track(bytea) to intake_gateway;
grant execute on function intake.tracking_action(bytea, text, text, text) to intake_gateway;

revoke execute on all functions in schema notify from public, anon, authenticated, intake_gateway;
grant execute on function notify.claim(integer, integer) to notify_gateway;
grant execute on function notify.render(uuid) to notify_gateway;
grant execute on function notify.mark_sent(uuid) to notify_gateway;
grant execute on function notify.mark_skipped(uuid, text) to notify_gateway;
grant execute on function notify.mark_failed(uuid, text) to notify_gateway;

-- Default privileges for future objects in the new schema stay closed.
alter default privileges in schema notify revoke all on tables from public, anon, authenticated;
alter default privileges in schema notify revoke execute on functions from public, anon, authenticated;
