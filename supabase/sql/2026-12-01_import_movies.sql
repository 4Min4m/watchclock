-- Audit 2026-11-30 H4: movies from a TV Time import (2026-12-01). Idempotent; run whole in the
-- SQL editor BEFORE deploying import-tvtime and enrich-shows.
--
-- Until now movie rows were dropped silently by the parser, or rejected unless the title already
-- existed as a movie, and titles were matched by shows.tvdb_id, whose numbers belong to TVDB's
-- *series* (a movie id can collide with an unrelated series). Now:
--   1. movie_external_ids: TV Time's movie id -> show, kept apart from shows.tvdb_id.
--   2. resolve_import_movies(items): by TV Time id, else by name (+ year) among movies, else a new
--      row created as type 'movie' straight away, so the watch is saved on the first import.
--   3. Movie merges: merge_duplicate_show moves movie watches (duplicates by user + watched_at are
--      dropped and logged), moves the TV Time ids and recomputes movie stats; preview_show_merge
--      now blocks only merges across types (it used to block every merge with movie watches).

-- 1 ------------------------------------------------------------------------------------
create table if not exists public.movie_external_ids (
  source      text   not null check (source in ('tvtime')),
  external_id text   not null check (external_id <> ''),
  show_id     bigint not null references public.shows (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (source, external_id)
);
create index if not exists movie_external_ids_show_id_idx on public.movie_external_ids (show_id);
alter table public.movie_external_ids enable row level security;  -- no policies: service role only
revoke all on public.movie_external_ids from anon, authenticated;

-- 2 ------------------------------------------------------------------------------------
-- p_items: [{"key": "<caller's key>", "name": "Movie Title (2017)", "tvtime_id": "12345" | null}]
-- Returns one row per input key with the movie's show id.
create or replace function public.resolve_import_movies(p_items jsonb)
returns table (key text, show_id bigint, created boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  it record;
  v_id bigint;
  v_created boolean;
  v_base text;
  v_year int;
begin
  for it in
    select x->>'key' k, btrim(x->>'name') nm, nullif(btrim(x->>'tvtime_id'), '') tid
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
     where coalesce(btrim(x->>'name'), '') <> '' and coalesce(x->>'key', '') <> ''
  loop
    v_id := null; v_created := false;
    -- "Death Note (2017)" -> base "death note", year 2017
    v_year := (regexp_match(it.nm, '\((\d{4})\)\s*$'))[1]::int;
    v_base := lower(btrim(regexp_replace(it.nm, '\s*\(\d{4}\)\s*$', '')));
    -- one resolver per title at a time, so two imports can't both create it
    perform pg_advisory_xact_lock(hashtext('import-movie:' || v_base));

    if it.tid is not null then
      select m.show_id into v_id from movie_external_ids m where m.source = 'tvtime' and m.external_id = it.tid;
    end if;
    if v_id is null then
      select s.id into v_id from shows s
       where s.type = 'movie' and s.name_normalized in (v_base, lower(it.nm))
         and (v_year is null or s.first_air_date is null
              or abs(extract(year from s.first_air_date)::int - v_year) <= 1)
       order by (s.tmdb_id is not null) desc, (v_year is not null and s.first_air_date is not null) desc, s.id
       limit 1;
    end if;
    if v_id is null then
      insert into shows (name, type, needs_enrichment, metadata_source)
      values (it.nm, 'movie', true, 'tvtime_import')
      returning id into v_id;
      v_created := true;
    end if;
    if it.tid is not null then
      insert into movie_external_ids (source, external_id, show_id) values ('tvtime', it.tid, v_id)
      on conflict do nothing;
    end if;
    key := it.k; show_id := v_id; created := v_created;
    return next;
  end loop;
end $$;
revoke all on function public.resolve_import_movies(jsonb) from public, anon, authenticated;
grant execute on function public.resolve_import_movies(jsonb) to service_role;

-- 3 ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.preview_show_merge(p_dup bigint, p_canonical bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
declare
  d record;
  c record;
  v jsonb;
  v_blockers text[] := '{}';
begin
  select id, name, type, tvdb_id, tmdb_id into d from shows where id = p_dup;
  select id, name, type, tvdb_id, tmdb_id, status into c from shows where id = p_canonical;

  if d.id is null then v_blockers := array_append(v_blockers, 'dup show does not exist'::text); end if;
  if c.id is null then v_blockers := array_append(v_blockers, 'canonical show does not exist'::text); end if;
  if p_dup = p_canonical then v_blockers := array_append(v_blockers, 'dup and canonical are the same row'::text); end if;
  if d.id is null or c.id is null or p_dup = p_canonical then
    return jsonb_build_object('clean', false, 'blockers', to_jsonb(v_blockers));
  end if;

  with ep_map as (
    select de.id as dup_ep, ce.id as canon_ep, de.season_number as s, de.episode_number as e
      from episodes de
      left join episodes ce
        on ce.show_id = p_canonical
       and ce.season_number = de.season_number
       and ce.episode_number = de.episode_number
     where de.show_id = p_dup
  ),
  ep_deps as (
    select m.*,
           (select count(*) from user_watch_history h where h.episode_id = m.dup_ep) as history,
           (select count(*) from ratings r where r.episode_id = m.dup_ep)            as ratings,
           (select count(*) from episode_comments x where x.episode_id = m.dup_ep)   as comments,
           (select count(*) from episode_reactions x where x.episode_id = m.dup_ep)  as reactions,
           (select count(*) from character_votes x where x.episode_id = m.dup_ep)    as votes
      from ep_map m
  ),
  blocking as (
    select * from ep_deps where history + ratings + comments + reactions + votes > 0
  )
  select jsonb_build_object(
    'dup',       jsonb_build_object('id', d.id, 'name', d.name, 'type', d.type, 'tvdb_id', d.tvdb_id),
    'canonical', jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'tvdb_id', c.tvdb_id,
                                    'tmdb_id', c.tmdb_id, 'status', c.status),
    'dup_episodes',                 (select count(*) from ep_map),
    'canonical_episodes',           (select count(*) from episodes where show_id = p_canonical),
    'episodes_with_user_data',      (select count(*) from blocking),
    -- Season-0 specials with user data and no match are MOVED onto the
    -- canonical show (see merge_duplicate_show), so only regular episodes block.
    'unmatched_with_user_data',     (select count(*) from blocking where canon_ep is null and s > 0),
    'specials_to_move',             (select count(*) from blocking where canon_ep is null and s = 0),
    'unmatched_sample',             (select jsonb_agg(format('S%sE%s', s, e) order by s, e)
                                       from (select * from blocking where canon_ep is null and s > 0
                                              order by s, e limit 10) u),
    'history_rows',                 (select coalesce(sum(history), 0) from blocking),
    'history_duplicates_to_drop',   (select count(*) from user_watch_history h
                                       join ep_map m on m.dup_ep = h.episode_id
                                      where m.canon_ep is not null
                                        and exists (select 1 from user_watch_history h2
                                                     where h2.user_id = h.user_id
                                                       and h2.episode_id = m.canon_ep
                                                       and h2.watched_at = h.watched_at)),
    'history_users',                (select count(distinct h.user_id) from user_watch_history h
                                       join ep_map m on m.dup_ep = h.episode_id),
    'watchlist_rows',               (select count(*) from watchlist_items where show_id = p_dup),
    'watchlist_users_with_both',    (select count(*) from watchlist_items w
                                      where w.show_id = p_dup
                                        and exists (select 1 from watchlist_items w2
                                                     where w2.user_id = w.user_id and w2.show_id = p_canonical)),
    'favorites_rows',               (select count(*) from favorites where show_id = p_dup),
    'show_ratings_rows',            (select count(*) from ratings where show_id = p_dup and episode_id is null),
    'movie_watch_rows',             (select count(*) from user_movie_watches where show_id = p_dup),
    'movie_watch_duplicates_to_drop', (select count(*) from user_movie_watches dw   -- not d/c: those are record variables here
                                       where dw.show_id = p_dup
                                         and exists (select 1 from user_movie_watches cw where cw.user_id = dw.user_id
                                                       and cw.show_id = p_canonical and cw.watched_at = dw.watched_at))
  ) into v;

  if (v->>'unmatched_with_user_data')::int > 0 then
    v_blockers := array_append(v_blockers, 'episodes with user data have no S/E match on the canonical show'::text);
  end if;
  -- Movie merges are supported since 2026-12-01 (watches move, see merge_duplicate_show), but
  -- only between rows of the same type: movie watches can't live on a series, nor history on a movie.
  if d.type is distinct from c.type
     and ((v->>'movie_watch_rows')::int > 0 or (v->>'history_rows')::int > 0) then
    v_blockers := array_append(v_blockers, format('type mismatch with user data (dup %s, canonical %s)', d.type, c.type));
  end if;
  if (v->>'history_rows')::int > 0 and (v->>'canonical_episodes')::int = 0 then
    v_blockers := array_append(v_blockers, 'canonical has no episodes yet (not enriched?)'::text);
  end if;

  return v || jsonb_build_object('clean', cardinality(v_blockers) = 0,
                                 'blockers', to_jsonb(v_blockers));
end $function$;

CREATE OR REPLACE FUNCTION public.merge_duplicate_show(p_dup bigint, p_canonical bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_preview jsonb;
  v_dup_tvdb int;
  v_canon record;
  n_moved int := 0;
  n_dropped int := 0;
  n int;
begin
  -- Lock both rows for the duration, in id order (deadlock-safe if two merges
  -- ever touch the same canonical concurrently).
  perform 1 from shows where id in (p_dup, p_canonical) order by id for update;

  v_preview := preview_show_merge(p_dup, p_canonical);
  if not (v_preview->>'clean')::boolean then
    raise exception 'merge % -> % refused: %', p_dup, p_canonical, v_preview->'blockers'
      using errcode = 'check_violation';
  end if;

  -- Scratch tables (dropped at commit; truncated so several merges can run in
  -- one transaction, e.g. from merge_queued_shows).
  if to_regclass('pg_temp._merge_ep_map') is null then
    create temp table _merge_ep_map (dup_ep bigint primary key, canon_ep bigint) on commit drop;
  end if;
  if to_regclass('pg_temp._merge_stats') is null then
    create temp table _merge_stats (
      user_id uuid primary key, prof_eps int, prof_mins int, rel_eps_before int, rel_mins_before int
    ) on commit drop;
  end if;
  if to_regclass('pg_temp._merge_movie_users') is null then
    create temp table _merge_movie_users (user_id uuid primary key) on commit drop;
  end if;
  truncate _merge_ep_map, _merge_stats, _merge_movie_users;

  insert into _merge_ep_map
  select de.id, ce.id
    from episodes de
    left join episodes ce
      on ce.show_id = p_canonical and ce.season_number = de.season_number
     and ce.episode_number = de.episode_number
   where de.show_id = p_dup;

  -- ---- unmatched specials with user data: re-parent the episode itself ----
  -- TV Time numbers some specials TMDB doesn't list (e.g. S0E1-8 on
  -- Adolescence). Their ids stay the same, so history/comments/etc. follow
  -- without being touched, and progress is unaffected (aired_count and
  -- completion only count season_number > 0).
  if to_regclass('pg_temp._merge_movers') is null then
    create temp table _merge_movers (ep bigint primary key) on commit drop;
  end if;
  truncate _merge_movers;
  insert into _merge_movers
  select m.dup_ep
    from _merge_ep_map m join episodes e on e.id = m.dup_ep
   where m.canon_ep is null and e.season_number = 0
     and (exists (select 1 from user_watch_history x where x.episode_id = m.dup_ep)
       or exists (select 1 from ratings x where x.episode_id = m.dup_ep)
       or exists (select 1 from episode_comments x where x.episode_id = m.dup_ep)
       or exists (select 1 from episode_reactions x where x.episode_id = m.dup_ep)
       or exists (select 1 from character_votes x where x.episode_id = m.dup_ep));

  if exists (select 1 from _merge_movers) then
    insert into seasons (show_id, season_number)
    values (p_canonical, 0)
    on conflict (show_id, season_number) do nothing;

    insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
    select p_dup, p_canonical, 'episodes', 'moved_special', to_jsonb(e)
      from episodes e where e.id in (select ep from _merge_movers);

    update episodes e
       set show_id   = p_canonical,
           season_id = (select s.id from seasons s
                         where s.show_id = p_canonical and s.season_number = 0)
     where e.id in (select ep from _merge_movers);

    delete from _merge_ep_map where dup_ep in (select ep from _merge_movers);
  end if;

  -- Stats snapshot for everyone with history on either show: their profile
  -- counters now, and what these two shows currently contribute to them
  -- (same definition as sync_stats_on_watch: distinct episodes, runtime or 45).
  insert into _merge_stats
  select u.user_id, p.stat_episodes, p.stat_minutes,
         count(distinct e.id), coalesce(sum(coalesce(e.runtime_min, 45)), 0)
    from (select distinct h.user_id
            from user_watch_history h join episodes e on e.id = h.episode_id
           where e.show_id in (p_dup, p_canonical)) u
    join profiles p on p.id = u.user_id
    left join lateral (
      select distinct e2.id, e2.runtime_min
        from user_watch_history h2 join episodes e2 on e2.id = h2.episode_id
       where h2.user_id = u.user_id and e2.show_id in (p_dup, p_canonical)
    ) e on true
   group by u.user_id, p.stat_episodes, p.stat_minutes;

  -- ---- watch history ------------------------------------------------------
  with gone as (
    delete from user_watch_history h
     using _merge_ep_map m
     where h.episode_id = m.dup_ep and m.canon_ep is not null
       and exists (select 1 from user_watch_history h2
                    where h2.user_id = h.user_id and h2.episode_id = m.canon_ep
                      and h2.watched_at = h.watched_at)
    returning h.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'user_watch_history', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;

  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'user_watch_history', 'moved', to_jsonb(h)
    from user_watch_history h join _merge_ep_map m on m.dup_ep = h.episode_id;
  update user_watch_history h set episode_id = m.canon_ep
    from _merge_ep_map m where h.episode_id = m.dup_ep;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- ratings (episode-level, then show-level) ----------------------------
  with gone as (
    delete from ratings r using _merge_ep_map m
     where r.episode_id = m.dup_ep
       and exists (select 1 from ratings r2 where r2.user_id = r.user_id
                     and r2.show_id = p_canonical and r2.episode_id = m.canon_ep)
    returning r.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'ratings', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;

  with gone as (
    delete from ratings r
     where r.show_id = p_dup and r.episode_id is null
       and exists (select 1 from ratings r2 where r2.user_id = r.user_id
                     and r2.show_id = p_canonical and r2.episode_id is null)
    returning r.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'ratings', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;

  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'ratings', 'moved', to_jsonb(r) from ratings r where r.show_id = p_dup;
  update ratings r
     set show_id = p_canonical,
         episode_id = case when r.episode_id is null then null
                           else (select m.canon_ep from _merge_ep_map m where m.dup_ep = r.episode_id) end
   where r.show_id = p_dup;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- episode comments (one statement: replies move with their parents) ---
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'episode_comments', 'moved', to_jsonb(x)
    from episode_comments x join _merge_ep_map m on m.dup_ep = x.episode_id;
  update episode_comments x set episode_id = m.canon_ep
    from _merge_ep_map m where x.episode_id = m.dup_ep;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- reactions / character votes ----------------------------------------
  with gone as (
    delete from episode_reactions x using _merge_ep_map m
     where x.episode_id = m.dup_ep
       and exists (select 1 from episode_reactions y where y.user_id = x.user_id
                     and y.episode_id = m.canon_ep and y.reaction = x.reaction)
    returning x.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'episode_reactions', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'episode_reactions', 'moved', to_jsonb(x)
    from episode_reactions x join _merge_ep_map m on m.dup_ep = x.episode_id;
  update episode_reactions x set episode_id = m.canon_ep
    from _merge_ep_map m where x.episode_id = m.dup_ep;

  with gone as (
    delete from character_votes x using _merge_ep_map m
     where x.episode_id = m.dup_ep
       and exists (select 1 from character_votes y where y.user_id = x.user_id and y.episode_id = m.canon_ep)
    returning x.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'character_votes', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'character_votes', 'moved', to_jsonb(x)
    from character_votes x join _merge_ep_map m on m.dup_ep = x.episode_id;
  update character_votes x set episode_id = m.canon_ep
    from _merge_ep_map m where x.episode_id = m.dup_ep;

  -- ---- activities (history of what happened: re-point, never delete) -------
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'activities', 'moved', to_jsonb(a)
    from activities a
   where a.show_id = p_dup or a.episode_id in (select dup_ep from _merge_ep_map);
  update activities a
     set episode_id = (select m.canon_ep from _merge_ep_map m where m.dup_ep = a.episode_id)
   where a.episode_id in (select dup_ep from _merge_ep_map);
  update activities set show_id = p_canonical where show_id = p_dup;

  -- ---- watchlist: one row per user; the more recently updated status wins,
  --      the earliest added_at is kept ------------------------------------
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'watchlist_items', 'merged_into_existing', to_jsonb(c)
    from watchlist_items c
    join watchlist_items d on d.user_id = c.user_id and d.show_id = p_dup
   where c.show_id = p_canonical;
  update watchlist_items c
     set status   = case when d.updated_at > c.updated_at then d.status else c.status end,
         added_at = least(c.added_at, d.added_at)
    from watchlist_items d
   where c.show_id = p_canonical and d.show_id = p_dup and d.user_id = c.user_id;
  with gone as (
    delete from watchlist_items d
     where d.show_id = p_dup
       and exists (select 1 from watchlist_items c where c.user_id = d.user_id and c.show_id = p_canonical)
    returning d.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'watchlist_items', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'watchlist_items', 'moved', to_jsonb(w) from watchlist_items w where w.show_id = p_dup;
  update watchlist_items set show_id = p_canonical where show_id = p_dup;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- favorites -----------------------------------------------------------
  with gone as (
    delete from favorites d
     where d.show_id = p_dup
       and exists (select 1 from favorites c where c.user_id = d.user_id and c.show_id = p_canonical)
    returning d.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'favorites', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'favorites', 'moved', to_jsonb(f) from favorites f where f.show_id = p_dup;
  update favorites set show_id = p_canonical where show_id = p_dup;

  -- ---- recommendations: drop pairs that would collide or become self-pairs -
  with gone as (
    delete from show_recommendations r
     where (r.source_show_id = p_dup
            and (r.recommended_show_id = p_canonical
                 or exists (select 1 from show_recommendations r2
                             where r2.source_show_id = p_canonical
                               and r2.recommended_show_id = r.recommended_show_id)))
        or (r.recommended_show_id = p_dup
            and (r.source_show_id = p_canonical
                 or exists (select 1 from show_recommendations r2
                             where r2.recommended_show_id = p_canonical
                               and r2.source_show_id = r.source_show_id)))
    returning r.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'show_recommendations', 'deleted_duplicate', to_jsonb(g) from gone g;
  update show_recommendations set source_show_id = p_canonical where source_show_id = p_dup;
  update show_recommendations set recommended_show_id = p_canonical where recommended_show_id = p_dup;

  -- ---- movie watches (movie merges): one row per user and watched_at --------
  insert into _merge_movie_users
  select distinct user_id from user_movie_watches where show_id in (p_dup, p_canonical)
  on conflict do nothing;
  with gone as (
    delete from user_movie_watches d
     where d.show_id = p_dup
       and exists (select 1 from user_movie_watches c where c.user_id = d.user_id
                     and c.show_id = p_canonical and c.watched_at = d.watched_at)
    returning d.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'user_movie_watches', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'user_movie_watches', 'moved', to_jsonb(w) from user_movie_watches w where w.show_id = p_dup;
  update user_movie_watches set show_id = p_canonical where show_id = p_dup;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- TV Time movie ids follow the movie (the importer resolves them through this table)
  update movie_external_ids set show_id = p_canonical where show_id = p_dup;

  -- ---- completion rows on the dup are recomputed below ---------------------
  delete from user_completed_shows where show_id = p_dup;

  -- ---- tvdb_id: hand it to the canonical row so future imports land there --
  -- Only between rows of the same type: a TV-series tvdb_id on a movie row
  -- would make a future import try to attach episodes to that movie, which
  -- trg_episodes_not_movie rejects (breaking the whole import).
  select d.tvdb_id into v_dup_tvdb
    from shows d join shows c on c.id = p_canonical
   where d.id = p_dup and d.type = c.type;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'shows', 'deleted_dup_show', to_jsonb(s) from shows s where s.id = p_dup;
  update shows set tvdb_id = null where id = p_dup;
  if v_dup_tvdb is not null then
    update shows set tvdb_id = v_dup_tvdb where id = p_canonical and tvdb_id is null;
    -- Canonical already had its own tvdb_id: keep the dup's as an alias so
    -- the importer resolves it here instead of recreating the shell.
    if not found then
      insert into show_tvdb_aliases (tvdb_id, show_id)
      values (v_dup_tvdb, p_canonical)
      on conflict (tvdb_id) do update set show_id = excluded.show_id;
    end if;
  end if;
  -- Aliases that pointed at the dup move with it (same type only; otherwise
  -- they'd cascade away with the dup row, which is the safe outcome).
  update show_tvdb_aliases a
     set show_id = p_canonical
   where a.show_id = p_dup
     and exists (select 1 from shows d join shows c on c.id = p_canonical
                  where d.id = p_dup and d.type = c.type);

  -- Everything with user data has been moved; the rest (shell seasons and
  -- episodes nobody touched) goes with the row.
  delete from shows where id = p_dup;

  -- ---- completion + stats for affected users -------------------------------
  select id, status into v_canon from shows where id = p_canonical;

  with agg as (
    select s.user_id,
           (select count(*) from episodes e
             where e.show_id = p_canonical and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date)) as aired,
           (select count(distinct h.episode_id) from user_watch_history h join episodes e on e.id = h.episode_id
             where h.user_id = s.user_id and e.show_id = p_canonical and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date)) as done
      from _merge_stats s
  )
  insert into user_completed_shows (user_id, show_id)
  select user_id, p_canonical from agg
   where show_is_over(v_canon.status) and aired > 0 and done >= aired
  on conflict do nothing;

  delete from user_completed_shows u
   where u.show_id = p_canonical
     and u.user_id in (select user_id from _merge_stats)
     and not (
       show_is_over(v_canon.status)
       and (select count(*) from episodes e where e.show_id = p_canonical and e.season_number > 0
              and (e.air_date is null or e.air_date <= current_date)) > 0
       and (select count(distinct h.episode_id) from user_watch_history h join episodes e on e.id = h.episode_id
             where h.user_id = u.user_id and e.show_id = p_canonical and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date))
           >= (select count(*) from episodes e where e.show_id = p_canonical and e.season_number > 0
                 and (e.air_date is null or e.air_date <= current_date))
     );

  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'profiles', 'stats_before', to_jsonb(p)
    from profiles p where p.id in (select user_id from _merge_stats);

  update profiles p
     set stat_episodes   = greatest(0, s.prof_eps  - s.rel_eps_before  + a.eps_after),
         stat_minutes    = greatest(0, s.prof_mins - s.rel_mins_before + a.mins_after),
         stat_completed  = (select count(*) from user_completed_shows c where c.user_id = p.id),
         stats_synced_at = now()
    from _merge_stats s
    cross join lateral (
      select count(*) as eps_after, coalesce(sum(coalesce(x.runtime_min, 45)), 0) as mins_after
        from (select distinct e.id, e.runtime_min
                from user_watch_history h join episodes e on e.id = h.episode_id
               where h.user_id = s.user_id and e.show_id = p_canonical) x
    ) a
   where p.id = s.user_id;

  -- movie counters: recomputed from scratch for everyone who watched either row
  perform recompute_user_movie_stats(u.user_id) from _merge_movie_users u;

  update show_merge_queue
     set status = 'merged', resolved_at = now(), note = v_preview
   where dup_id = p_dup and canonical_id = p_canonical;

  return jsonb_build_object('dup', p_dup, 'canonical', p_canonical,
                            'rows_moved', n_moved, 'duplicates_dropped', n_dropped,
                            'preview', v_preview);
end $function$;


select json_build_object(
  'movie_external_ids', to_regclass('public.movie_external_ids') is not null,
  'resolve_import_movies_service_only', not has_function_privilege('authenticated', 'public.resolve_import_movies(jsonb)', 'execute'),
  'merge_moves_movie_watches', (select prosrc ~ 'user_movie_watches set show_id' from pg_proc where proname = 'merge_duplicate_show'),
  'movie_merge_blocker_removed', (select prosrc !~ 'movie merges are not supported' from pg_proc where proname = 'preview_show_merge')
) as import_movies;
