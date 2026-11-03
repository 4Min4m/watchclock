-- Browse (/shows) server-side paging. Replaces downloading the whole postered
-- catalog with select("*") and filtering the caller's library out client-side.
--
-- browse_catalog(mode, genre, sort, query, limit, offset) -> jsonb
--   { "total": n, "hidden_matches": n, "rows": [{id, slug, name, poster_path,
--     first_air_date, status}, ...] }
-- One page of postered titles of one type, excluding anything in the caller's
-- library (watchlist_items in any status, plus logged movie watches), filtered
-- by genre and a case-insensitive name substring, sorted 'name' (A-Z) or
-- 'recent' (newest first_air_date first, undated last; ties A-Z).
--   total           titles matching all filters (drives "Load more")
--   hidden_matches  titles matching the text filter that are hidden because
--                   they're already in the library; 0 without a query. Always
--                   returned, also when the page is empty (the empty state
--                   needs it most).
-- Columns are exactly what ShowCard reads. SECURITY INVOKER: shows is
-- world-readable under RLS and the library is read by auth.uid(), so a caller
-- can only ever exclude their own titles.
create or replace function public.browse_catalog(
  p_mode   text,
  p_genre  text default null,
  p_sort   text default 'name',
  p_query  text default null,
  p_limit  integer default 60,
  p_offset integer default 0
) returns jsonb
language sql stable
set search_path = public
as $$
  with lib as (
    select w.show_id from watchlist_items w where w.user_id = auth.uid()
    union
    select m.show_id from user_movie_watches m where m.user_id = auth.uid()
  ),
  q as (  -- LIKE pattern with the user's text taken literally
    select case when nullif(btrim(p_query), '') is null then null
                else '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
           end as pat
  ),
  base as (
    select s.id, s.slug, s.name, s.poster_path, s.first_air_date, s.status, s.genres,
           exists (select 1 from lib where lib.show_id = s.id) as in_lib
      from shows s, q
     where s.type = p_mode
       and s.poster_path is not null
       and (q.pat is null or s.name ilike q.pat)
  ),
  visible as (
    select * from base
     where not in_lib
       and (p_genre is null or p_genre = any (genres))
  ),
  page as (
    select row_number() over (order by case when p_sort = 'recent' then v.first_air_date end desc nulls last,
                                       v.name, v.id) as rn,
           v.id, v.slug, v.name, v.poster_path, v.first_air_date, v.status
      from visible v
     order by rn
     limit greatest(1, least(coalesce(p_limit, 60), 200))
    offset greatest(0, coalesce(p_offset, 0))
  )
  select jsonb_build_object(
    'total',          (select count(*) from visible),
    'hidden_matches', (select count(*) from base, q where q.pat is not null and base.in_lib),
    'rows',           coalesce((select jsonb_agg(to_jsonb(p) - 'rn' order by p.rn) from page p), '[]'::jsonb)
  );
$$;

-- Genre chips: the first 12 genres (alphabetical) across the postered
-- catalog of one type — same vocabulary the client used to derive.
create or replace function public.browse_catalog_genres(p_mode text)
returns text[]
language sql stable
set search_path = public
as $$
  select coalesce(array_agg(g order by g), '{}')
    from (select distinct unnest(s.genres) g
            from shows s
           where s.type = p_mode and s.poster_path is not null
           order by 1 limit 12) x;
$$;

revoke all on function public.browse_catalog(text, text, text, text, integer, integer) from public, anon;
revoke all on function public.browse_catalog_genres(text) from public, anon;
grant execute on function public.browse_catalog(text, text, text, text, integer, integer) to authenticated, service_role;
grant execute on function public.browse_catalog_genres(text) to authenticated, service_role;
