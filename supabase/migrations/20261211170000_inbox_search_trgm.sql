-- Inbox search optimisation (GEN-010 §8, pg_trgm approved). Measured before/after with
-- scripts/bench/inbox-search.sql (docs/evidence/sprint-008/inbox-search-*.txt).
--
-- The inbox searched a text built at query time from ticket + building + floor + space, so no
-- index could help (sequential scan, RLS per row: ~800 ms at 20k tickets). The same text is now
-- STORED on tickets (kept current by triggers, including renames of locations) with a trigram GIN
-- index. Organisation/building restrictions are unchanged: the view is still security-invoker
-- and RLS still applies to every row the index returns.

create extension if not exists pg_trgm with schema extensions;

alter table public.tickets add column search_text text not null default '';
grant select (search_text) on public.tickets to authenticated;

create function private.ticket_search_text(p_ticket public.tickets)
returns text language sql stable security definer set search_path = '' as $$
  select pg_catalog.lower(p_ticket.reference || ' ' || p_ticket.description || ' ' || b.name || ' ' || f.label || ' ' || s.name)
  from public.spaces s
  join public.floors f on f.id = s.floor_id
  join public.buildings b on b.id = s.building_id
  where s.id = p_ticket.space_id;
$$;

create function private.tickets_set_search_text()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.search_text := coalesce(private.ticket_search_text(new), '');
  return new;
end; $$;
create trigger tickets_set_search_text before insert or update of description, space_id, reference on public.tickets
  for each row execute function private.tickets_set_search_text();

-- Location renames refresh the affected tickets (rare; bounded by the location's tickets).
create function private.locations_refresh_search_text()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Branch on the table FIRST: SQL's AND doesn't short-circuit, and a field that doesn't exist on
  -- this table (e.g. new.label on buildings) would raise an error (caught by pgTAP 96).
  if tg_table_name = 'buildings' then
    if new.name is distinct from old.name then
      update public.tickets t set search_text = coalesce(private.ticket_search_text(t), '') where t.building_id = new.id;
    end if;
  elsif tg_table_name = 'floors' then
    if new.label is distinct from old.label then
      update public.tickets t set search_text = coalesce(private.ticket_search_text(t), '')
       where t.space_id in (select s.id from public.spaces s where s.floor_id = new.id);
    end if;
  elsif tg_table_name = 'spaces' then
    if new.name is distinct from old.name then
      update public.tickets t set search_text = coalesce(private.ticket_search_text(t), '') where t.space_id = new.id;
    end if;
  end if;
  return null;
end; $$;
create trigger buildings_refresh_search_text after update of name on public.buildings
  for each row execute function private.locations_refresh_search_text();
create trigger floors_refresh_search_text after update of label on public.floors
  for each row execute function private.locations_refresh_search_text();
create trigger spaces_refresh_search_text after update of name on public.spaces
  for each row execute function private.locations_refresh_search_text();

update public.tickets t set search_text = coalesce(private.ticket_search_text(t), '');

create index tickets_search_text_trgm on public.tickets using gin (search_text extensions.gin_trgm_ops);

-- Same view, same columns; search_text now comes from the indexed column.
create or replace view public.ticket_inbox with (security_invoker = true) as
select
  t.id, t.organization_id, t.building_id, b.name as building_name, f.label as floor_label,
  s.name as space_name, c.key as category_key, c.label as category_label,
  t.reference, t.status, t.priority, t.description, t.created_at, t.last_activity_at, t.has_contact,
  a.personnel_id as assignee_personnel_id, p.display_name as assignee_name,
  t.search_text
from public.tickets t
join public.buildings b on b.id = t.building_id
join public.spaces s on s.id = t.space_id
join public.floors f on f.id = s.floor_id
join public.issue_categories c on c.id = t.category_id
left join public.ticket_assignments a on a.ticket_id = t.id and a.ended_at is null
left join public.maintenance_personnel p on p.id = a.personnel_id;

revoke execute on function private.ticket_search_text(public.tickets) from public, anon, authenticated;
revoke execute on function private.tickets_set_search_text() from public, anon, authenticated;
revoke execute on function private.locations_refresh_search_text() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Measured result: the index alone is NOT used through RLS — LIKE (~~) is not leakproof, so the
-- planner must evaluate the row-security policy on every row before the search predicate
-- (seq scan ~900 ms at 20k). Search therefore goes through this function, which applies the SAME
-- authorisation explicitly (the caller's accessible buildings, via can_access_building — exactly
-- what tickets_select uses for inbox rows) and then uses the trigram index. Inbox rows for
-- technicians are empty in the view (no building access), and are empty here too.
-- ---------------------------------------------------------------------------
create function private.inbox_search(
  p_organization_id uuid, p_query text,
  p_status text default 'open', p_category text default null, p_building uuid default null,
  p_priority text default null, p_assignee text default null,
  p_offset integer default 0, p_limit integer default 26
)
returns table (
  id uuid, building_id uuid, building_name text, floor_label text, space_name text,
  category_label text, reference text, status public.ticket_status, priority public.ticket_priority,
  description text, created_at timestamptz, last_activity_at timestamptz, assignee_name text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_buildings uuid[];
  v_q text := pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.lower(coalesce(p_query, '')), '[%_*\\]', ' ', 'g'));
begin
  if v_q = '' or char_length(v_q) > 100 then return; end if;
  select coalesce(array_agg(b.id), '{}') into v_buildings from public.buildings b
   where b.organization_id = p_organization_id and private.can_access_building(b.organization_id, b.id)
     and (p_building is null or b.id = p_building);
  if cardinality(v_buildings) = 0 then return; end if;
  return query execute $q$
    select t.id, t.building_id, b.name, f.label, s.name, c.label, t.reference, t.status, t.priority,
           t.description, t.created_at, t.last_activity_at, p.display_name
    from public.tickets t
    join public.buildings b on b.id = t.building_id
    join public.spaces s on s.id = t.space_id
    join public.floors f on f.id = s.floor_id
    join public.issue_categories c on c.id = t.category_id
    left join public.ticket_assignments a on a.ticket_id = t.id and a.ended_at is null
    left join public.maintenance_personnel p on p.id = a.personnel_id
    where t.organization_id = $1 and t.building_id = any($2) and t.search_text like $3
      and ($4 = 'all' or ($4 = 'open' and t.status not in ('resolved', 'closed', 'cancelled')) or t.status::text = $4)
      and ($5::text is null or c.key = $5)
      and ($6::text is null or t.priority::text = $6)
      and ($7::text is null or ($7 = 'none' and a.id is null) or a.personnel_id::text = $7)
    order by t.last_activity_at desc, t.id desc
    offset $8 limit $9 $q$
  using p_organization_id, v_buildings, '%' || v_q || '%', coalesce(p_status, 'open'), p_category, p_priority, p_assignee,
        greatest(0, least(coalesce(p_offset, 0), 10000)), greatest(1, least(coalesce(p_limit, 26), 51));
end; $$;

create function public.inbox_search(
  p_organization_id uuid, p_query text,
  p_status text default 'open', p_category text default null, p_building uuid default null,
  p_priority text default null, p_assignee text default null,
  p_offset integer default 0, p_limit integer default 26
)
returns table (
  id uuid, building_id uuid, building_name text, floor_label text, space_name text,
  category_label text, reference text, status public.ticket_status, priority public.ticket_priority,
  description text, created_at timestamptz, last_activity_at timestamptz, assignee_name text
)
language sql stable security invoker set search_path = '' as $$
  select * from private.inbox_search(p_organization_id, p_query, p_status, p_category, p_building, p_priority, p_assignee, p_offset, p_limit);
$$;

revoke execute on function private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer) from public, anon;
revoke execute on function public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer) from public, anon;
grant execute on function private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer) to authenticated;
grant execute on function public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer) to authenticated;
