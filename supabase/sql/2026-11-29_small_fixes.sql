-- Small fixes from the 2026-11-03 handoff (§6). Idempotent; run whole in the SQL editor
-- BEFORE deploying enrich-shows and import-tvtime.
--
-- 1. recompute_user_stats(p_user_id) was SECURITY DEFINER and executable by anon and
--    authenticated with no caller check: anyone could trigger a recompute for anyone.
--    Nothing in the app calls it; it's an ops tool (SQL editor, merges). service_role only.
-- 2. imdb_id = '' instead of null (enrichment stored TMDB's empty string): such rows never
--    matched OMDb/TVmaze lookups. Blank -> null, and a constraint so it can't come back
--    (enrich-shows now sends null; until it is redeployed, enriching such a row fails and is
--    retried, which affects only titles TMDB has no IMDb id for).
-- 4. get_user_stats also returns movie counters, so the Profile page can show TV + movie
--    watch time like the Dashboard does. Same callers as before: the public /u/<name> page
--    is signed-out, so anon keeps EXECUTE.
-- (3. movie rows holding a tvdb_id is fixed in import-tvtime; no SQL.)

-- 1 ------------------------------------------------------------------------------------
revoke all on function public.recompute_user_stats(uuid) from public, anon, authenticated;
revoke all on function public.recompute_user_movie_stats(uuid) from public, anon, authenticated;
grant execute on function public.recompute_user_stats(uuid) to service_role;
grant execute on function public.recompute_user_movie_stats(uuid) to service_role;

-- 2 ------------------------------------------------------------------------------------
drop table if exists pg_temp._blank_imdb;
create temp table _blank_imdb as
select id from public.shows where imdb_id is not null and btrim(imdb_id) = '';
update public.shows set imdb_id = null where imdb_id is not null and btrim(imdb_id) = '';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'shows_imdb_id_not_blank'
                    and conrelid = 'public.shows'::regclass) then
    alter table public.shows add constraint shows_imdb_id_not_blank
      check (imdb_id is null or btrim(imdb_id) <> '');
  end if;
end $$;

-- 4 ------------------------------------------------------------------------------------
drop function if exists public.get_user_stats(uuid);
create function public.get_user_stats(p_user_id uuid)
returns table (total_episodes bigint, total_minutes bigint, completed_shows_count bigint,
               followers_count bigint, following_count bigint,
               total_movies bigint, total_movie_minutes bigint)
language sql stable security definer
set search_path = public
as $$
  select p.stat_episodes, p.stat_minutes, p.stat_completed,
         (select count(*) from public.follows where following_id = p_user_id),
         (select count(*) from public.follows where follower_id  = p_user_id),
         p.stat_movies, p.stat_movie_minutes
    from public.profiles p where p.id = p_user_id;
$$;
revoke all on function public.get_user_stats(uuid) from public;
grant execute on function public.get_user_stats(uuid) to anon, authenticated, service_role;

select json_build_object(
  'recompute_executable_by', json_build_object(
     'anon', has_function_privilege('anon', 'public.recompute_user_stats(uuid)', 'execute'),
     'authenticated', has_function_privilege('authenticated', 'public.recompute_user_stats(uuid)', 'execute'),
     'service_role', has_function_privilege('service_role', 'public.recompute_user_stats(uuid)', 'execute')),
  'blank_imdb_fixed', (select count(*) from _blank_imdb),
  'blank_imdb_left', (select count(*) from public.shows where imdb_id is not null and btrim(imdb_id) = ''),
  'imdb_constraint', exists (select 1 from pg_constraint where conname = 'shows_imdb_id_not_blank'),
  'movie_rows_with_tvdb_id', (select json_agg(json_build_object('id', id, 'name', name, 'tvdb_id', tvdb_id,
                                 'tmdb_id', tmdb_id, 'watchers', (select count(*) from public.user_movie_watches w where w.show_id = s.id)) order by id)
                                from public.shows s where s.type = 'movie' and s.tvdb_id is not null),
  'get_user_stats_columns', (select array_agg(n order by o) from unnest(
                                (select proargnames from pg_proc where oid = 'public.get_user_stats(uuid)'::regprocedure))
                                with ordinality t(n, o) where o > 1)
) as small_fixes;
