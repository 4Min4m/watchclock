-- Read-only: profile stat counters vs ground truth. Counts only, no user ids.
-- Run any time in the SQL editor; users_drifting should be 0 once 2026-11-29_stats_triggers.sql is live.
with truth as (
  select p.id, p.stat_episodes, p.stat_minutes, p.stat_completed, p.stat_movies, p.stat_movie_minutes,
    (select count(distinct h.episode_id) from public.user_watch_history h where h.user_id = p.id) eps,
    (select coalesce(sum(coalesce(e.runtime_min, 45)), 0) from public.episodes e
      where e.id in (select h.episode_id from public.user_watch_history h where h.user_id = p.id)) mins,
    (select count(*) from public.user_completed_shows c where c.user_id = p.id) completed,
    (select count(distinct w.show_id) from public.user_movie_watches w where w.user_id = p.id) movies,
    (select coalesce(sum(coalesce(s.runtime_min, 0)), 0) from public.user_movie_watches w
       join public.shows s on s.id = w.show_id where w.user_id = p.id) movie_mins
  from public.profiles p)
select json_build_object(
  'users', count(*),
  'users_drifting', count(*) filter (where (stat_episodes, stat_minutes, stat_completed, stat_movies, stat_movie_minutes)
                                       is distinct from (eps, mins, completed, movies, movie_mins)),
  'sum_drift', json_build_object('episodes', sum(stat_episodes - eps), 'minutes', sum(stat_minutes - mins),
                                 'completed', sum(stat_completed - completed), 'movies', sum(stat_movies - movies),
                                 'movie_minutes', sum(stat_movie_minutes - movie_mins)),
  'abs_drift', json_build_object('episodes', sum(abs(stat_episodes - eps)), 'minutes', sum(abs(stat_minutes - mins)),
                                 'movies', sum(abs(stat_movies - movies)), 'movie_minutes', sum(abs(stat_movie_minutes - movie_mins))),
  'new_triggers_installed', (select count(*) from pg_trigger where tgname in ('trg_watch_stats_ins', 'trg_watch_stats_del',
                               'trg_episode_stats_del', 'trg_episode_runtime_stats', 'trg_movie_stats_ins', 'trg_movie_stats_del',
                               'trg_movie_stats_show_del', 'trg_completed_stats_ins', 'trg_completed_stats_del')),
  'old_triggers_installed', (select count(*) from pg_trigger where tgname in ('trg_sync_stats_ins', 'trg_sync_stats_del', 'trg_sync_stats_movie'))
) as stats_drift
from truth;
