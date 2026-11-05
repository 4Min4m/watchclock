-- Fresh suggestions for Browse.
--
-- 1. Recommendation refresh. show_recommendations was seeded once (204 edges)
--    and nothing ever wrote to it again, so "For you" never changed. Now
--    enrich-shows?mode=recs_refresh asks TMDB for /recommendations of library
--    titles (oldest-checked first, every title again after 14 days) and
--    apply_tmdb_recommendations replaces that title's TMDB edges. Seeded
--    edges are kept (origin 'seed'). Only titles already in the catalog get
--    edges: creating shells here could add 10+ titles per library entry
--    (15k+ enrichments for one big library). New titles enter the catalog
--    through the weekly trending import below (capped at 40 per type).
-- 2. TMDB trending. enrich-shows?mode=trending_import stores TMDB's weekly
--    trending TV and movies in tmdb_trending (adding missing titles as
--    shells). get_tmdb_trending feeds Browse's "Trending this week" rail in
--    both modes, minus the caller's library.
-- 3. get_movie_picks: personal movie suggestions (Browse had none).
--
-- Apply in the SQL editor, then deploy enrich-shows, then schedule the two
-- cron jobs (supabase/sql/2026-11-03_cron_recs_trending.sql).

alter table public.shows add column if not exists recs_checked_at timestamptz;
alter table public.show_recommendations add column if not exists origin text not null default 'seed';

create index if not exists recs_source_origin_idx on public.show_recommendations (source_show_id, origin);

-- ---------------------------------------------------------------------------
-- Library titles whose TMDB recommendations are missing or older than 14 days.
create or replace function public.recs_refresh_candidates(p_limit integer default 20)
returns table (id bigint, tmdb_id integer, type text)
language sql stable
set search_path = public
as $$
  select s.id, s.tmdb_id, s.type
    from shows s
   where s.tmdb_id is not null
     and s.needs_enrichment = false
     and exists (select 1 from watchlist_items w where w.show_id = s.id)
     and (s.recs_checked_at is null or s.recs_checked_at < now() - interval '14 days')
   order by s.recs_checked_at nulls first, s.id
   limit greatest(1, least(coalesce(p_limit, 20), 50));
$$;

-- p_items: TMDB's recommendation list for p_source, in TMDB's order, as
-- [{"tmdb_id": 123, "name": "..."}]. Same media type as the source.
create or replace function public.apply_tmdb_recommendations(p_source bigint, p_items jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_src record;
  v_item record;
  v_id bigint;
  v_n integer := 0;
begin
  select id, name, type into v_src from shows where id = p_source;
  if v_src.id is null then return 0; end if;

  delete from show_recommendations where source_show_id = p_source and origin = 'tmdb';

  for v_item in
    select (e->>'tmdb_id')::int as tmdb_id, btrim(e->>'name') as name, o::int as rank
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality x(e, o)
     where (e->>'tmdb_id') ~ '^[0-9]+$' and coalesce(btrim(e->>'name'), '') <> ''
     order by o
     limit 20
  loop
    v_id := null;
    select id into v_id from shows where type = v_src.type and tmdb_id = v_item.tmdb_id;
    continue when v_id is null or v_id = p_source;
    -- a seeded edge for the same pair already says it; don't duplicate
    continue when exists (select 1 from show_recommendations r
                           where r.source_show_id = p_source and r.recommended_show_id = v_id);
    insert into show_recommendations (source_show_id, recommended_show_id, confidence_score, reason, origin)
    values (p_source, v_id, round(greatest(0.30, 0.95 - (v_item.rank - 1) * 0.035), 2),
            left(format('Viewers of %s also watched this', v_src.name), 500), 'tmdb');
    v_n := v_n + 1;
  end loop;

  update shows set recs_checked_at = now() where id = p_source;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
create table if not exists public.tmdb_trending (
  type       text not null check (type in ('tv', 'movie')),
  rank       integer not null,
  show_id    bigint not null references public.shows (id) on delete cascade,
  fetched_at timestamptz not null default now(),
  primary key (type, rank)
);
alter table public.tmdb_trending enable row level security;
drop policy if exists "trending readable" on public.tmdb_trending;
create policy "trending readable" on public.tmdb_trending for select using (true);
revoke insert, update, delete, truncate on public.tmdb_trending from anon, authenticated;

-- p_items: TMDB trending list for one type, in order, [{"tmdb_id":..,"name":..}].
-- Replaces that type's list; adds missing titles as shells for enrichment.
create or replace function public.apply_tmdb_trending(p_type text, p_items jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_item record;
  v_id bigint;
  v_rank integer := 0;
begin
  if p_type not in ('tv', 'movie') then raise exception 'Invalid type %', p_type; end if;
  delete from tmdb_trending where type = p_type;
  for v_item in
    select (e->>'tmdb_id')::int as tmdb_id, btrim(e->>'name') as name
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) with ordinality x(e, o)
     where (e->>'tmdb_id') ~ '^[0-9]+$' and coalesce(btrim(e->>'name'), '') <> ''
     order by o
     limit 40
  loop
    v_id := null;
    select id into v_id from shows where type = p_type and tmdb_id = v_item.tmdb_id;
    if v_id is null then
      begin
        insert into shows (name, tmdb_id, type, needs_enrichment, metadata_source)
        values (v_item.name, v_item.tmdb_id, p_type, true, 'tmdb_trending')
        returning id into v_id;
      exception when unique_violation then
        select id into v_id from shows where type = p_type and tmdb_id = v_item.tmdb_id;
      end;
    end if;
    continue when exists (select 1 from tmdb_trending t where t.type = p_type and t.show_id = v_id);
    v_rank := v_rank + 1;
    insert into tmdb_trending (type, rank, show_id) values (p_type, v_rank, v_id);
  end loop;
  return v_rank;
end $$;

-- Trending titles of one type that are enriched (postered) and not in the
-- caller's library, in TMDB's order.
create or replace function public.get_tmdb_trending(p_type text, p_limit integer default 12)
returns table (id bigint, slug text, name text, poster_path text, first_air_date date, status text)
language sql stable
set search_path = public
as $$
  select s.id, s.slug, s.name, s.poster_path, s.first_air_date, s.status
    from tmdb_trending t
    join shows s on s.id = t.show_id
   where t.type = p_type
     and s.poster_path is not null
     and not exists (select 1 from watchlist_items w where w.show_id = s.id and w.user_id = auth.uid())
     and not exists (select 1 from user_movie_watches m where m.show_id = s.id and m.user_id = auth.uid())
   order by t.rank
   limit greatest(1, least(coalesce(p_limit, 12), 40));
$$;

-- ---------------------------------------------------------------------------
-- Personal movie picks. Seeds: movies the caller logged a watch for, or has
-- in their library as completed/watching. Candidates: postered movies not in
-- the library. Score:
--   TMDB edge from a seed      2 x confidence      reason "Because you watched X"
--   same director as a seed    1.5 per seed        reason "More from <director>"
--   genre affinity             share of seeds with each of its genres
--   quality                    vote_average / 20
-- Same row shape as get_personal_recommendations (RecommendationCard).
create or replace function public.get_movie_picks(p_limit integer default 12)
returns table (rec_show_id bigint, rec_show_name text, poster_path text, first_air_date date,
               source_show_id bigint, source_show_name text, reason text, confidence_score numeric)
language sql stable
set search_path = public
-- The plan's cost estimate trips JIT, which spent ~1.4 s compiling a ~60 ms query.
set jit = off
as $$
  with lib as (
    select w.show_id, w.status from watchlist_items w where w.user_id = auth.uid()
  ),
  seeds as (
    select s.id, s.name, s.director, s.genres
      from shows s
     where s.type = 'movie'
       and (exists (select 1 from user_movie_watches m where m.show_id = s.id and m.user_id = auth.uid())
            or exists (select 1 from lib where lib.show_id = s.id and lib.status in ('completed', 'watching')))
  ),
  n_seeds as (select greatest(count(*), 1)::numeric as n from seeds),
  genre_w as (
    select g, count(*)::numeric / (select n from n_seeds) as w
      from seeds, unnest(seeds.genres) g group by g
  ),
  cand as (
    select s.id, s.name, s.poster_path, s.first_air_date, s.director, s.genres, s.vote_average
      from shows s
     where s.type = 'movie' and s.poster_path is not null
       and not exists (select 1 from lib where lib.show_id = s.id)
       and not exists (select 1 from user_movie_watches m where m.show_id = s.id and m.user_id = auth.uid())
  ),
  edge as (  -- best TMDB/seed edge into each candidate from a seed
    select distinct on (r.recommended_show_id) r.recommended_show_id as id, r.confidence_score, sd.id as src_id, sd.name as src_name
      from show_recommendations r join seeds sd on sd.id = r.source_show_id
     order by r.recommended_show_id, r.confidence_score desc
  ),
  dir as (
    select c.id, count(*) as n, min(sd.id) as src_id, min(sd.name) as src_name
      from cand c join seeds sd on sd.director is not null and sd.director = c.director
     group by c.id
  ),
  scored as (
    select c.*,
           coalesce(2 * e.confidence_score, 0) as s_edge,
           coalesce(1.5 * d.n, 0) as s_dir,
           coalesce((select sum(gw.w) from unnest(c.genres) cg(genre) join genre_w gw on gw.g = cg.genre), 0) as s_genre,
           coalesce(c.vote_average, 6) / 20 as s_quality,
           e.src_id as e_src, e.src_name as e_src_name, d.src_id as d_src, d.src_name as d_src_name,
           (select cg.genre from unnest(c.genres) cg(genre) join genre_w gw on gw.g = cg.genre
             order by gw.w desc, cg.genre limit 1) as top_genre
      from cand c
      left join edge e on e.id = c.id
      left join dir d on d.id = c.id
  )
  select id, name, poster_path, first_air_date,
         coalesce(e_src, d_src),
         coalesce(e_src_name, d_src_name, ''),
         case when s_edge > 0 then format('Because you watched %s', e_src_name)
              when s_dir > 0 then format('More from %s', director)
              when top_genre is not null then format('Because you like %s', top_genre)
              else 'Highly rated' end,
         round(least(1, (s_edge + s_dir + s_genre + s_quality) / 4), 2)
    from scored
   where exists (select 1 from seeds)
     and (s_edge > 0 or s_dir > 0 or s_genre > 0)
   order by s_edge + s_dir + s_genre + s_quality desc, id
   limit greatest(1, least(coalesce(p_limit, 12), 24));
$$;

revoke all on function public.recs_refresh_candidates(integer) from public, anon, authenticated;
revoke all on function public.apply_tmdb_recommendations(bigint, jsonb) from public, anon, authenticated;
revoke all on function public.apply_tmdb_trending(text, jsonb) from public, anon, authenticated;
grant execute on function public.recs_refresh_candidates(integer) to service_role;
grant execute on function public.apply_tmdb_recommendations(bigint, jsonb) to service_role;
grant execute on function public.apply_tmdb_trending(text, jsonb) to service_role;
revoke all on function public.get_tmdb_trending(text, integer) from public, anon;
revoke all on function public.get_movie_picks(integer) from public, anon;
grant execute on function public.get_tmdb_trending(text, integer) to authenticated, service_role;
grant execute on function public.get_movie_picks(integer) to authenticated, service_role;
