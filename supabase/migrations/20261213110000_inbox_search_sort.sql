-- GEN-013C (2): sorting within inbox search results. Adds ONE optional parameter, p_sort, to
-- inbox_search; everything else (authorisation, filters, wildcard neutralisation, offset/limit
-- caps, result columns) is unchanged.
--
-- Whitelisted sorts, each ending on id so pages are deterministic:
--   activity (default, today's exact order): last_activity_at desc, id desc
--   newest:                                  created_at desc, id desc
--   priority:                                priority desc (urgent first), last_activity_at desc, id desc
-- NULL means 'activity'; anything else is refused (TK005). The sort is a bound parameter used in
-- CASE expressions inside the same constant statement text: no SQL is built from input. The
-- statement stays under EXECUTE (constant text, values bound with USING) as before, so each call
-- is planned with its actual search pattern and the trigram index is used (DEC-057).
--
-- Indexes: none added. The trigram index selects the matching rows first; the sort then works
-- on that (bounded) match set. Measured at 20,000 tickets for every sort (docs/PERFORMANCE.md).
--
-- Changing the signature needs drop and recreate (an added parameter would otherwise create an
-- overload). Grants are restored exactly as before: EXECUTE revoked from PUBLIC and anon, granted
-- to authenticated, on both the private definer function and the public invoker wrapper.

drop function public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer);
drop function private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer);

create function private.inbox_search(
  p_organization_id uuid, p_query text,
  p_status text default 'open', p_category text default null, p_building uuid default null,
  p_priority text default null, p_assignee text default null,
  p_offset integer default 0, p_limit integer default 26,
  p_sort text default 'activity'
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
  v_sort text := coalesce(p_sort, 'activity');
begin
  if v_sort not in ('activity', 'newest', 'priority') then
    raise exception 'invalid sort' using errcode = 'TK005';
  end if;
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
    order by
      case when $10 = 'priority' then t.priority end desc nulls last,
      case when $10 = 'newest' then t.created_at end desc nulls last,
      case when $10 <> 'newest' then t.last_activity_at end desc nulls last,
      t.id desc
    offset $8 limit $9 $q$
  using p_organization_id, v_buildings, '%' || v_q || '%', coalesce(p_status, 'open'), p_category, p_priority, p_assignee,
        greatest(0, least(coalesce(p_offset, 0), 10000)), greatest(1, least(coalesce(p_limit, 26), 51)), v_sort;
end; $$;

create function public.inbox_search(
  p_organization_id uuid, p_query text,
  p_status text default 'open', p_category text default null, p_building uuid default null,
  p_priority text default null, p_assignee text default null,
  p_offset integer default 0, p_limit integer default 26,
  p_sort text default 'activity'
)
returns table (
  id uuid, building_id uuid, building_name text, floor_label text, space_name text,
  category_label text, reference text, status public.ticket_status, priority public.ticket_priority,
  description text, created_at timestamptz, last_activity_at timestamptz, assignee_name text
)
language sql stable security invoker set search_path = '' as $$
  select * from private.inbox_search(p_organization_id, p_query, p_status, p_category, p_building, p_priority, p_assignee, p_offset, p_limit, p_sort);
$$;

revoke execute on function private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text) from public, anon;
revoke execute on function public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text) from public, anon;
grant execute on function private.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text) to authenticated;
grant execute on function public.inbox_search(uuid, text, text, text, uuid, text, text, integer, integer, text) to authenticated;
