-- Profile stats that can't drift (handoff 2026-11-03 §6).
--
-- The old row-level triggers (sync_stats_on_watch / sync_stats_on_movie_watch) drifted on:
--   * one statement inserting several rows for the same user+episode (import batch with
--     rewatches): every row saw count > 1, so the episode was never counted;
--   * one statement deleting several rows for the same user+episode (Unwatch / unmark season
--     on a rewatched episode): every row saw "none left" and decremented once each;
--   * episode runtimes changed by enrichment (no delta trigger for episodes);
--   * an episode/show deleted by cascade (runtime gone, nothing decremented);
--   * stat_completed not recounted when completions disappear by cascade;
--   * two concurrent transactions watching the same episode (both counted it).
-- Same for movies (rewatch in one statement, delete of all watches, cascaded delete).
--
-- New design: statement-level triggers with transition tables, so a statement is judged as
-- a whole; each one locks the episode/show rows (share) and then the affected profiles
-- (update), always in that order, before counting, so concurrent writers serialise per user.
-- Definitions are unchanged: TV = distinct episodes, runtime or 45; movie minutes = every
-- watch, runtime or 0; movies = distinct titles.
--
-- Idempotent. Run whole in the SQL editor. Ends with a one-time recompute for every user.

-- ---------------------------------------------------------------------------
-- Completion for a set of (user, show) pairs. Same rule as before: the show is over, has
-- aired regular episodes, and the user has watched all of them. p_emit: add a
-- 'completed_show' activity for newly completed shows (watch inserts only).
create or replace function public.stats_refresh_completion(p_users uuid[], p_shows bigint[], p_emit boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  with pairs as (
    select distinct t.u, t.s from unnest(p_users, p_shows) t(u, s) where t.u is not null and t.s is not null
  ), st as (
    -- Driven from the show's aired episodes (index on episodes.show_id, then
    -- (user_id, episode_id) on history), not from the user's whole history.
    select p.u, p.s,
           show_is_over(sh.status) and a.aired > 0 and a.watched >= a.aired as done
      from pairs p
      join shows sh on sh.id = p.s
      cross join lateral (
        select count(*) aired,
               count(*) filter (where exists (select 1 from user_watch_history h
                                               where h.user_id = p.u and h.episode_id = e.id)) watched
          from episodes e
         where e.show_id = p.s and e.season_number > 0
           and (e.air_date is null or e.air_date <= current_date)) a
  ), del as (
    delete from user_completed_shows c using st
     where c.user_id = st.u and c.show_id = st.s and not st.done
  ), ins as (
    insert into user_completed_shows (user_id, show_id)
    select u, s from st where done
    on conflict do nothing
    returning user_id, show_id
  )
  -- clock_timestamp(): the watched_episode card from the same statement used now().
  insert into activities (actor_id, kind, show_id, created_at)
  select user_id, 'completed_show', show_id, clock_timestamp() from ins where p_emit;
end $$;

-- ---------------------------------------------------------------------------
-- TV history: INSERT
create or replace function public.watch_stats_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_users uuid[]; v_shows bigint[];
begin
  perform 1 from episodes where id in (select episode_id from new_rows) order by id for share;
  perform 1 from profiles where id in (select user_id from new_rows) order by id for update;

  -- A (user, episode) is new when every history row for it came from this statement.
  with pairs as (
    select user_id, episode_id, count(*) n from new_rows group by 1, 2
  ), firsts as (
    select p.user_id, coalesce(e.runtime_min, 45) mins
      from pairs p join episodes e on e.id = p.episode_id
     where (select count(*) from user_watch_history h
             where h.user_id = p.user_id and h.episode_id = p.episode_id) = p.n
  ), agg as (
    select user_id, count(*) eps, sum(mins) mins from firsts group by 1
  )
  update profiles pr
     set stat_episodes = pr.stat_episodes + agg.eps,
         stat_minutes  = pr.stat_minutes + agg.mins,
         stats_synced_at = now()
    from agg where pr.id = agg.user_id;

  select array_agg(user_id), array_agg(show_id) into v_users, v_shows
    from (select distinct n.user_id, e.show_id from new_rows n join episodes e on e.id = n.episode_id) x;
  perform stats_refresh_completion(v_users, v_shows, true);
  return null;
end $$;

-- TV history: DELETE
create or replace function public.watch_stats_after_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_users uuid[]; v_shows bigint[];
begin
  perform 1 from episodes where id in (select episode_id from old_rows) order by id for share;
  perform 1 from profiles where id in (select user_id from old_rows) order by id for update;

  -- Rows whose episode no longer exists were removed by an episode delete, which already
  -- adjusted the counters (episode_stats_before_delete); the inner join skips them.
  with gone as (
    select distinct o.user_id, o.episode_id, coalesce(e.runtime_min, 45) mins
      from old_rows o join episodes e on e.id = o.episode_id
     where not exists (select 1 from user_watch_history h
                        where h.user_id = o.user_id and h.episode_id = o.episode_id)
  ), agg as (
    select user_id, count(*) eps, sum(mins) mins from gone group by 1
  )
  update profiles pr
     set stat_episodes = greatest(0, pr.stat_episodes - agg.eps),
         stat_minutes  = greatest(0, pr.stat_minutes - agg.mins),
         stats_synced_at = now()
    from agg where pr.id = agg.user_id;

  select array_agg(user_id), array_agg(show_id) into v_users, v_shows
    from (select distinct o.user_id, e.show_id from old_rows o join episodes e on e.id = o.episode_id) x;
  perform stats_refresh_completion(v_users, v_shows, false);
  return null;
end $$;

-- Episode deleted (directly or by a show delete): take it out of its watchers' counters
-- before the cascade removes the history rows.
create or replace function public.episode_stats_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from profiles
   where id in (select user_id from user_watch_history where episode_id = old.id)
   order by id for update;
  update profiles pr
     set stat_episodes = greatest(0, pr.stat_episodes - 1),
         stat_minutes  = greatest(0, pr.stat_minutes - coalesce(old.runtime_min, 45)),
         stats_synced_at = now()
   where pr.id in (select distinct user_id from user_watch_history where episode_id = old.id);
  return old;
end $$;

-- Episode runtimes changed (enrichment upserts): apply the difference to every watcher.
create or replace function public.episode_runtime_stats_after_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from new_eps n join old_eps o on o.id = n.id
                  where coalesce(n.runtime_min, 45) <> coalesce(o.runtime_min, 45)) then
    return null;
  end if;

  perform 1 from profiles
   where id in (select h.user_id from user_watch_history h
                  join new_eps n on n.id = h.episode_id join old_eps o on o.id = n.id
                 where coalesce(n.runtime_min, 45) <> coalesce(o.runtime_min, 45))
   order by id for update;

  -- Counted after the lock (new statement, new snapshot): a first watch committed by a
  -- concurrent transaction is included, and its own trigger used the old runtime.
  with ch as (
    select n.id, coalesce(n.runtime_min, 45) - coalesce(o.runtime_min, 45) d
      from new_eps n join old_eps o on o.id = n.id
     where coalesce(n.runtime_min, 45) <> coalesce(o.runtime_min, 45)
  ), per_user as (
    select w.user_id, sum(ch.d) d
      from ch join (select distinct h.user_id, h.episode_id
                      from user_watch_history h where h.episode_id in (select id from ch)) w
        on w.episode_id = ch.id
     group by w.user_id
  )
  update profiles pr
     set stat_minutes = greatest(0, pr.stat_minutes + per_user.d), stats_synced_at = now()
    from per_user where pr.id = per_user.user_id;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Movie watches: INSERT
create or replace function public.movie_stats_after_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from shows where id in (select show_id from new_rows) order by id for share;
  perform 1 from profiles where id in (select user_id from new_rows) order by id for update;

  with pairs as (
    select n.user_id, n.show_id, count(*) n, count(*) * coalesce(max(s.runtime_min), 0) mins
      from new_rows n join shows s on s.id = n.show_id group by 1, 2
  ), agg as (
    select user_id,
           count(*) filter (where (select count(*) from user_movie_watches w
                                    where w.user_id = p.user_id and w.show_id = p.show_id) = p.n) movies,
           sum(mins) mins
      from pairs p group by 1
  )
  update profiles pr
     set stat_movies = pr.stat_movies + agg.movies,
         stat_movie_minutes = pr.stat_movie_minutes + agg.mins,
         stats_synced_at = now()
    from agg where pr.id = agg.user_id;
  return null;
end $$;

-- Movie watches: DELETE (rows of a deleted movie were handled by movie_stats_before_delete)
create or replace function public.movie_stats_after_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from shows where id in (select show_id from old_rows) order by id for share;
  perform 1 from profiles where id in (select user_id from old_rows) order by id for update;

  with pairs as (
    select o.user_id, o.show_id, count(*) * coalesce(max(s.runtime_min), 0) mins
      from old_rows o join shows s on s.id = o.show_id group by 1, 2
  ), agg as (
    select user_id,
           count(*) filter (where not exists (select 1 from user_movie_watches w
                                               where w.user_id = p.user_id and w.show_id = p.show_id)) movies,
           sum(mins) mins
      from pairs p group by 1
  )
  update profiles pr
     set stat_movies = greatest(0, pr.stat_movies - agg.movies),
         stat_movie_minutes = greatest(0, pr.stat_movie_minutes - agg.mins),
         stats_synced_at = now()
    from agg where pr.id = agg.user_id;
  return null;
end $$;

-- Movie deleted: take it out of its watchers' counters before the cascade.
create or replace function public.movie_stats_before_delete()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from profiles
   where id in (select user_id from user_movie_watches where show_id = old.id)
   order by id for update;
  update profiles pr
     set stat_movies = greatest(0, pr.stat_movies - 1),
         stat_movie_minutes = greatest(0, pr.stat_movie_minutes - w.n * coalesce(old.runtime_min, 0)),
         stats_synced_at = now()
    from (select user_id, count(*) n from user_movie_watches where show_id = old.id group by 1) w
   where pr.id = w.user_id;
  return old;
end $$;

-- ---------------------------------------------------------------------------
-- stat_completed follows user_completed_shows, whoever writes it (watch triggers, status
-- change, merges, cascades).
create or replace function public.completed_stats_after_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    perform 1 from profiles where id in (select user_id from new_rows) order by id for update;
    update profiles pr
       set stat_completed = (select count(*) from user_completed_shows c where c.user_id = pr.id)
     where pr.id in (select user_id from new_rows);
  else
    perform 1 from profiles where id in (select user_id from old_rows) order by id for update;
    update profiles pr
       set stat_completed = (select count(*) from user_completed_shows c where c.user_id = pr.id)
     where pr.id in (select user_id from old_rows);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- Triggers (drop old, create new; re-runnable)
drop trigger if exists trg_sync_stats_ins on public.user_watch_history;
drop trigger if exists trg_sync_stats_del on public.user_watch_history;
drop trigger if exists trg_sync_stats_movie on public.user_movie_watches;
drop trigger if exists trg_watch_stats_ins on public.user_watch_history;
drop trigger if exists trg_watch_stats_del on public.user_watch_history;
drop trigger if exists trg_episode_stats_del on public.episodes;
drop trigger if exists trg_episode_runtime_stats on public.episodes;
drop trigger if exists trg_movie_stats_ins on public.user_movie_watches;
drop trigger if exists trg_movie_stats_del on public.user_movie_watches;
drop trigger if exists trg_movie_stats_show_del on public.shows;
drop trigger if exists trg_completed_stats_ins on public.user_completed_shows;
drop trigger if exists trg_completed_stats_del on public.user_completed_shows;

create trigger trg_watch_stats_ins after insert on public.user_watch_history
  referencing new table as new_rows for each statement execute function public.watch_stats_after_insert();
create trigger trg_watch_stats_del after delete on public.user_watch_history
  referencing old table as old_rows for each statement execute function public.watch_stats_after_delete();
create trigger trg_episode_stats_del before delete on public.episodes
  for each row execute function public.episode_stats_before_delete();
create trigger trg_episode_runtime_stats after update on public.episodes
  referencing old table as old_eps new table as new_eps
  for each statement execute function public.episode_runtime_stats_after_update();
create trigger trg_movie_stats_ins after insert on public.user_movie_watches
  referencing new table as new_rows for each statement execute function public.movie_stats_after_insert();
create trigger trg_movie_stats_del after delete on public.user_movie_watches
  referencing old table as old_rows for each statement execute function public.movie_stats_after_delete();
create trigger trg_movie_stats_show_del before delete on public.shows
  for each row when (old.type = 'movie') execute function public.movie_stats_before_delete();
create trigger trg_completed_stats_ins after insert on public.user_completed_shows
  referencing new table as new_rows for each statement execute function public.completed_stats_after_change();
create trigger trg_completed_stats_del after delete on public.user_completed_shows
  referencing old table as old_rows for each statement execute function public.completed_stats_after_change();

drop function if exists public.sync_stats_on_watch();
drop function if exists public.sync_stats_on_movie_watch();

-- Trigger functions are never called directly; nobody needs EXECUTE.
revoke all on function public.stats_refresh_completion(uuid[], bigint[], boolean) from public, anon, authenticated;
revoke all on function public.watch_stats_after_insert() from public, anon, authenticated;
revoke all on function public.watch_stats_after_delete() from public, anon, authenticated;
revoke all on function public.episode_stats_before_delete() from public, anon, authenticated;
revoke all on function public.episode_runtime_stats_after_update() from public, anon, authenticated;
revoke all on function public.movie_stats_after_insert() from public, anon, authenticated;
revoke all on function public.movie_stats_after_delete() from public, anon, authenticated;
revoke all on function public.movie_stats_before_delete() from public, anon, authenticated;
revoke all on function public.completed_stats_after_change() from public, anon, authenticated;
grant execute on function public.stats_refresh_completion(uuid[], bigint[], boolean) to service_role;

-- ---------------------------------------------------------------------------
-- One-time recompute for every user, reporting what changed.
drop table if exists pg_temp._stats_before;
create temp table _stats_before as
select id, stat_episodes, stat_minutes, stat_completed, stat_movies, stat_movie_minutes from public.profiles;

do $$
declare r record;
begin
  for r in select id from public.profiles order by id loop
    perform public.recompute_user_stats(r.id);
    perform public.recompute_user_movie_stats(r.id);
  end loop;
end $$;

select json_build_object(
  'triggers', (select json_agg(t.tgname order by t.tgname) from pg_trigger t
                where not t.tgisinternal and t.tgname ~ '^trg_(watch|episode|movie|completed)_.*stats'),
  'old_triggers_left', (select count(*) from pg_trigger where tgname in ('trg_sync_stats_ins', 'trg_sync_stats_del', 'trg_sync_stats_movie')),
  'users', (select count(*) from public.profiles),
  'users_changed', (select count(*) from public.profiles p join _stats_before b using (id)
                     where (p.stat_episodes, p.stat_minutes, p.stat_completed, p.stat_movies, p.stat_movie_minutes)
                           is distinct from (b.stat_episodes, b.stat_minutes, b.stat_completed, b.stat_movies, b.stat_movie_minutes)),
  'total_delta', (select json_build_object(
                     'episodes', sum(p.stat_episodes - b.stat_episodes),
                     'minutes', sum(p.stat_minutes - b.stat_minutes),
                     'completed', sum(p.stat_completed - b.stat_completed),
                     'movies', sum(p.stat_movies - b.stat_movies),
                     'movie_minutes', sum(p.stat_movie_minutes - b.stat_movie_minutes))
                    from public.profiles p join _stats_before b using (id)),
  'largest_changes', (select json_agg(x) from (
                     select json_build_object('episodes', p.stat_episodes - b.stat_episodes,
                                              'minutes', p.stat_minutes - b.stat_minutes,
                                              'completed', p.stat_completed - b.stat_completed,
                                              'movies', p.stat_movies - b.stat_movies,
                                              'movie_minutes', p.stat_movie_minutes - b.stat_movie_minutes) x
                       from public.profiles p join _stats_before b using (id)
                      where (p.stat_episodes, p.stat_minutes, p.stat_completed, p.stat_movies, p.stat_movie_minutes)
                            is distinct from (b.stat_episodes, b.stat_minutes, b.stat_completed, b.stat_movies, b.stat_movie_minutes)
                      order by abs(p.stat_minutes - b.stat_minutes) + abs(p.stat_movie_minutes - b.stat_movie_minutes) desc
                      limit 10) t)
) as stats_fix;
