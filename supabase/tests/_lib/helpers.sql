-- Assertion helpers for supabase/tests (loaded once into the template database).
-- Every helper raises 'FAIL: ...' on failure, which stops psql (ON_ERROR_STOP) and fails the test.
create schema if not exists test;
grant usage on schema test to public;

create or replace function test.ok(cond boolean, msg text) returns void
language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
end $$;

create or replace function test.eq(actual anyelement, expected anyelement, msg text) returns void
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL: % (expected %, got %)', msg, expected, actual;
  end if;
end $$;

-- Runs p_sql as the CURRENT role (security invoker) and requires it to fail with p_state.
create or replace function test.fails(p_sql text, p_state text, msg text) returns void
language plpgsql as $$
begin
  execute p_sql;
  raise exception 'FAIL: % (statement succeeded, expected error %)', msg, p_state;
exception
  when others then
    if sqlstate like 'P0001' and sqlerrm like 'FAIL:%' then raise; end if;
    if sqlstate <> p_state then
      raise exception 'FAIL: % (expected error %, got % %)', msg, p_state, sqlstate, sqlerrm;
    end if;
end $$;

-- Profile counters vs ground truth (definitions of recompute_user_stats / _movie_stats).
create or replace function test.drift() returns table (
  username text, d_eps bigint, d_mins bigint, d_completed bigint, d_movies bigint, d_movie_mins bigint)
language sql as $$
  with truth as (
    select p.id,
      (select count(distinct h.episode_id) from public.user_watch_history h where h.user_id = p.id) eps,
      (select coalesce(sum(coalesce(e.runtime_min, 45)), 0) from public.episodes e
        where e.id in (select h.episode_id from public.user_watch_history h where h.user_id = p.id)) mins,
      (select count(*) from public.user_completed_shows c where c.user_id = p.id) completed,
      (select count(distinct w.show_id) from public.user_movie_watches w where w.user_id = p.id) movies,
      (select coalesce(sum(coalesce(s.runtime_min, 0)), 0) from public.user_movie_watches w
         join public.shows s on s.id = w.show_id where w.user_id = p.id) movie_mins
    from public.profiles p)
  select p.username::text, p.stat_episodes - t.eps, p.stat_minutes - t.mins, p.stat_completed - t.completed,
         p.stat_movies - t.movies, p.stat_movie_minutes - t.movie_mins
    from public.profiles p join truth t on t.id = p.id
   where (p.stat_episodes, p.stat_minutes, p.stat_completed, p.stat_movies, p.stat_movie_minutes)
         is distinct from (t.eps, t.mins, t.completed, t.movies, t.movie_mins)
$$;

-- Fails with the drifting rows listed.
create or replace function test.no_drift(label text) returns void
language plpgsql as $$
declare v text;
begin
  select string_agg(format('%s: episodes %s, minutes %s, completed %s, movies %s, movie minutes %s',
                           username, d_eps, d_mins, d_completed, d_movies, d_movie_mins), '; ')
    into v from test.drift();
  if v is not null then raise exception 'FAIL: stats drift after %: %', label, v; end if;
end $$;

-- Completion rows vs the completion rule.
create or replace function test.completion_mismatches() returns bigint
language sql as $$
  with expected as (
    select u.id user_id, s.id show_id from public.profiles u cross join public.shows s
     where s.type = 'tv' and public.show_is_over(s.status)
       and (select count(*) from public.episodes e where e.show_id = s.id and e.season_number > 0
              and (e.air_date is null or e.air_date <= current_date)) > 0
       and (select count(*) from public.episodes e where e.show_id = s.id and e.season_number > 0
              and (e.air_date is null or e.air_date <= current_date))
        <= (select count(distinct h.episode_id) from public.user_watch_history h join public.episodes e on e.id = h.episode_id
             where h.user_id = u.id and e.show_id = s.id and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date)))
  select (select count(*) from (select * from expected except select user_id, show_id from public.user_completed_shows) a)
       + (select count(*) from (select user_id, show_id from public.user_completed_shows except select * from expected) b)
$$;

grant execute on all functions in schema test to public;
