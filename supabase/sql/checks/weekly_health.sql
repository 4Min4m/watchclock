-- =================================================================================================
-- WatchClock weekly health check  (read-only)
-- =================================================================================================
--
-- WHAT IT IS
--   One SELECT that looks at the production database and returns one row per check:
--
--     section | check_name | status | value | detail
--
--   status is one of:
--     ok     - fine, nothing to do
--     info   - a number worth seeing (product use, sizes); never needs action on its own
--     warn   - look at it this week (not urgent, but it will not fix itself)
--     alert  - something is broken or close to a hard limit; look today
--
-- WHO RUNS IT
--   * Automatically: .github/workflows/health.yml runs it every Monday morning. The workflow
--     fails (and GitHub emails you) when any row is `warn` or `alert`. Its run page shows the
--     whole table under "Summary".
--   * By hand: paste this whole file into the Supabase SQL editor and press Run. You get the
--     same table.
--
-- SAFETY
--   * It only reads. It changes nothing, and the workflow also runs it in a read-only session,
--     so even a mistake in this file cannot write.
--   * It returns counts, sizes, timestamps and cron job NAMES only: no emails, no user ids, no
--     usernames, and never cron.job.command (it contains a secret) or cron error text (which can
--     quote that command). The workflow's output is therefore safe to keep in GitHub.
--
-- CHANGING A THRESHOLD
--   All limits are in the `cfg` block right below, each with the reason it has that value.
--   Change the number there; nothing else needs to change. A test (supabase/tests/13_weekly_health.sql)
--   runs this file against the real schema on every push, so a typo or a renamed column fails CI
--   instead of failing silently on Monday.
--
-- WHY "STALLED" CHECKS LOOK THE WAY THEY DO
--   Background jobs (enrich-shows and its modes) are started by pg_cron through pg_net. pg_cron
--   records "succeeded" as soon as the HTTP request is QUEUED, even if the edge function then
--   crashes. So a green cron history alone proves little. The checks in the "background work"
--   section instead ask: "is there work waiting, and has anything been done recently?" Work
--   waiting + no progress = the job is stalled, whatever cron says.
-- =================================================================================================

with cfg as (
  select
    -- Supabase Free plan: the database is limited to 500 MB (then it goes read-only).
    -- warn at 350 MB = time to plan the move to Pro ($25/month, 8 GB); alert at 450 MB = do it now.
    350::numeric as db_warn_mb,
    450::numeric as db_alert_mb,

    -- pg_cron keeps 7 days of run history (cron-history-purge job), so every check about cron
    -- looks at that same 7-day window.
    interval '7 days' as cron_window,

    -- A job counts as "stalled" when work is waiting and nothing was done for this long.
    -- The jobs run every 1-30 minutes, so a day without progress is far outside normal.
    interval '1 day' as stalled_after,

    -- OMDb allows 1,000 requests/day; ratings are filled slowly on purpose, so allow 2 days.
    interval '2 days' as omdb_stalled_after,

    -- The trending list is refreshed weekly (Monday 03:41 UTC); 8 days = one run was missed.
    interval '8 days' as trending_max_age,

    -- Imports normally finish in minutes. expire-stale-imports (every 10 minutes) marks an import
    -- that made no progress for 10 minutes as failed, so one still open with no progress for an
    -- hour means that cleanup job is not working.
    interval '1 hour' as import_stuck_after,

    -- Cleanup tables. Normal size: rate_limit_hits holds 1 day of rows (hundreds with 11 users),
    -- cron.job_run_details holds 7 days (about 1,600 rows). 10x normal = the purge job stopped.
    50000 as rate_limit_rows_warn,
    20000 as cron_history_rows_warn,

    -- More than this many titles waiting for enrichment = more than a few hours of work queued.
    500 as enrich_backlog_warn
),

-- ------------------------------------------------------------------------------------------------
-- Cron jobs: runs in the last 7 days, per job. Only names and counts leave this CTE.
-- ------------------------------------------------------------------------------------------------
jobs as (
  select j.jobname,
         j.active,
         count(d.*) filter (where d.status = 'succeeded') as ok_runs,
         count(d.*) filter (where d.status = 'failed') as failed_runs,
         max(d.start_time) filter (where d.status = 'succeeded') as last_ok
    from cron.job j
    left join cron.job_run_details d
      on d.jobid = j.jobid
     and d.start_time > now() - (select cron_window from cfg)
   group by j.jobname, j.active
),

-- ------------------------------------------------------------------------------------------------
-- Ground truth for the profile stat counters (same logic as checks/stats_drift.sql).
-- Profiles store running totals (episodes, minutes, ...) kept up to date by triggers. If a
-- trigger ever misses a case, the stored number "drifts" from the real one. Expected: 0 users.
-- ------------------------------------------------------------------------------------------------
drift as (
  select count(*) filter (
           where (p.stat_episodes, p.stat_minutes, p.stat_completed, p.stat_movies, p.stat_movie_minutes)
                 is distinct from (t.eps, t.mins, t.completed, t.movies, t.movie_mins)) as users_drifting
    from public.profiles p
    cross join lateral (
      select (select count(distinct h.episode_id) from public.user_watch_history h where h.user_id = p.id) as eps,
             (select coalesce(sum(coalesce(e.runtime_min, 45)), 0) from public.episodes e
               where e.id in (select h.episode_id from public.user_watch_history h where h.user_id = p.id)) as mins,
             (select count(*) from public.user_completed_shows c where c.user_id = p.id) as completed,
             (select count(distinct w.show_id) from public.user_movie_watches w where w.user_id = p.id) as movies,
             (select coalesce(sum(coalesce(s.runtime_min, 0)), 0) from public.user_movie_watches w
                join public.shows s on s.id = w.show_id where w.user_id = p.id) as movie_mins
    ) t
),

checks (sort, section, check_name, status, value, detail) as (

  -- ==============================================================================================
  -- 1. DATABASE
  -- ==============================================================================================

  -- Total size of the database, the number the Free plan limit applies to.
  select 10, 'database', 'size_mb',
         case when mb >= (select db_alert_mb from cfg) then 'alert'
              when mb >= (select db_warn_mb from cfg) then 'warn'
              else 'ok' end,
         mb::text,
         format('Free plan limit 500 MB. warn at %s, alert at %s. Details: checks/db_growth.sql',
                (select db_warn_mb from cfg), (select db_alert_mb from cfg))
    from (select round(pg_database_size(current_database()) / 1024.0 / 1024, 1) as mb) s

  union all
  -- The three biggest tables, to see where growth comes from. Information only.
  select 11, 'database', 'largest_tables_mb', 'info',
         (select string_agg(format('%s %s', relname, mb), ', ' order by mb desc)
            from (select c.relname, round(pg_total_relation_size(c.oid) / 1024.0 / 1024, 1) as mb
                    from pg_class c
                   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
                   order by pg_total_relation_size(c.oid) desc
                   limit 3) t),
         'table + its indexes'

  -- ==============================================================================================
  -- 2. CRON (scheduled jobs inside the database)
  -- ==============================================================================================

  union all
  -- Any run that failed in the last 7 days, per job. pg_cron marks a run failed when the SQL of
  -- the job raised an error. Look in the SQL editor:
  --   select start_time, status, return_message from cron.job_run_details
  --    where jobid = (select jobid from cron.job where jobname = '<name>') order by start_time desc limit 20;
  select 20, 'cron', 'failed_runs_7d',
         case when coalesce(sum(failed_runs), 0) > 0 then 'alert' else 'ok' end,
         coalesce(sum(failed_runs), 0)::text,
         coalesce(string_agg(format('%s: %s failed', jobname, failed_runs), ', ' order by jobname)
                    filter (where failed_runs > 0), 'no failed runs')
    from jobs

  union all
  -- An active job with no successful run in 7 days has stopped running (or always fails).
  -- Every job runs at least weekly, so each one should appear.
  select 21, 'cron', 'jobs_not_running',
         case when count(*) filter (where active and ok_runs = 0) > 0 then 'alert' else 'ok' end,
         count(*) filter (where active and ok_runs = 0)::text,
         coalesce(string_agg(jobname, ', ' order by jobname) filter (where active and ok_runs = 0),
                  format('all %s active jobs ran successfully', count(*) filter (where active)))
    from jobs

  union all
  -- Jobs switched off (active = false). Not an error, but you should know they are off.
  select 22, 'cron', 'jobs_paused',
         case when count(*) filter (where not active) > 0 then 'warn' else 'ok' end,
         count(*) filter (where not active)::text,
         coalesce(string_agg(jobname, ', ' order by jobname) filter (where not active), 'none paused')
    from jobs

  union all
  -- The run history itself must stay small (cron-history-purge deletes rows older than 7 days).
  select 23, 'cron', 'history_rows',
         case when n > (select cron_history_rows_warn from cfg) then 'warn' else 'ok' end,
         n::text,
         format('normal about 1,600; warn above %s = cron-history-purge is not working',
                (select cron_history_rows_warn from cfg))
    from (select count(*) as n from cron.job_run_details) s

  -- ==============================================================================================
  -- 3. BACKGROUND WORK (edge function enrich-shows and its modes; see the note at the top)
  -- ==============================================================================================

  union all
  -- Titles waiting for their TMDB details (added by imports and searches). The every-minute
  -- enrich-shows job works through them. Titles that failed 5 times are left out: they are
  -- reported separately below, because retrying will not help them.
  select 30, 'background', 'enrich_backlog',
         case when waiting > 0 and coalesce(last_done, '-infinity') < now() - (select stalled_after from cfg) then 'alert'
              when waiting > (select enrich_backlog_warn from cfg) then 'warn'
              else 'ok' end,
         waiting::text,
         format('titles waiting; last title enriched %s', coalesce(to_char(last_done, 'YYYY-MM-DD HH24:MI "UTC"'), 'never'))
    from (select (select count(*) from public.shows where needs_enrichment and enrichment_attempts < 5) as waiting,
                 (select max(enriched_at) from public.shows) as last_done) s

  union all
  -- Titles that failed enrichment 5 times and are no longer retried (enrich-shows MAX_ATTEMPTS).
  -- They show without details. A handful is normal (titles TMDB deleted); a jump means an API
  -- or code problem. See them with:
  --   select id, name, enrichment_error from shows where needs_enrichment and enrichment_attempts >= 5;
  select 31, 'background', 'enrich_gave_up', 'info',
         count(*)::text,
         'titles that failed 5 times; enrich-shows no longer retries them'
    from public.shows where needs_enrichment and enrichment_attempts >= 5

  union all
  -- OMDb ratings/awards: titles with an IMDb id that were never checked against OMDb.
  select 32, 'background', 'omdb_backlog',
         case when waiting > 0 and coalesce(last_done, '-infinity') < now() - (select omdb_stalled_after from cfg) then 'warn'
              else 'ok' end,
         waiting::text,
         format('titles without OMDb ratings yet (1,000 lookups/day); last check %s',
                coalesce(to_char(last_done, 'YYYY-MM-DD HH24:MI "UTC"'), 'never'))
    from (select count(*) filter (where needs_enrichment = false and imdb_id is not null and omdb_checked_at is null) as waiting,
                 max(omdb_checked_at) as last_done
            from public.shows) s

  union all
  -- "Because you watched" recommendations (recs-refresh job, every 30 minutes). Same rule as
  -- public.recs_refresh_candidates(): titles in someone's library, recs missing or >14 days old.
  select 33, 'background', 'recs_stalled',
         case when due > 0 and coalesce(last_done, '-infinity') < now() - (select stalled_after from cfg) then 'alert'
              else 'ok' end,
         due::text,
         format('titles due for new recommendations; last refresh %s',
                coalesce(to_char(last_done, 'YYYY-MM-DD HH24:MI "UTC"'), 'never'))
    from (select (select count(*) from public.shows s
                   where s.tmdb_id is not null and s.needs_enrichment = false
                     and exists (select 1 from public.watchlist_items w where w.show_id = s.id)
                     and (s.recs_checked_at is null or s.recs_checked_at < now() - interval '14 days')) as due,
                 (select max(recs_checked_at) from public.shows) as last_done) s

  union all
  -- Exact air times from TVmaze (tvmaze-airtimes job, every 6 hours). Same rule as
  -- public.tvmaze_candidates(): shows someone is watching with an episode in the next 30 days.
  select 34, 'background', 'airtimes_stalled',
         case when due > 0 and coalesce(last_done, '-infinity') < now() - (select stalled_after from cfg) then 'alert'
              else 'ok' end,
         due::text,
         format('shows due for an air-time check; last check %s',
                coalesce(to_char(last_done, 'YYYY-MM-DD HH24:MI "UTC"'), 'never'))
    from (select (select count(*) from public.shows s
                   where s.type = 'tv'
                     and (s.tvmaze_id is not null or nullif(btrim(s.imdb_id), '') is not null or s.tvdb_id is not null)
                     and exists (select 1 from public.watchlist_items w where w.show_id = s.id and w.status = 'watching')
                     and exists (select 1 from public.episodes e where e.show_id = s.id and e.season_number > 0
                                   and e.air_date between current_date - 1 and current_date + 30)
                     and (s.tvmaze_checked_at is null
                          or s.tvmaze_checked_at < now() - case when s.tvmaze_id is null then interval '7 days'
                                                                else interval '12 hours' end)) as due,
                 (select max(tvmaze_checked_at) from public.shows) as last_done) s

  union all
  -- Trending lists on Discover (tmdb-trending-weekly job, Mondays 03:41 UTC).
  select 35, 'background', 'trending_age',
         case when last_done is null or last_done < now() - (select trending_max_age from cfg) then 'alert'
              else 'ok' end,
         coalesce(to_char(last_done, 'YYYY-MM-DD HH24:MI "UTC"'), 'never'),
         'last trending refresh; alert when older than 8 days (a weekly run was missed)'
    from (select max(fetched_at) as last_done from public.tmdb_trending) s

  -- ==============================================================================================
  -- 4. IMPORTS (TV Time zip uploads)
  -- ==============================================================================================

  union all
  -- An import still "pending"/"processing" with no progress for an hour. expire-stale-imports
  -- should have marked it failed after 10 minutes, so this means that job is broken and the
  -- user is stuck looking at a spinner.
  select 40, 'imports', 'stuck',
         case when count(*) > 0 then 'alert' else 'ok' end,
         count(*)::text,
         'imports still open with no progress for over an hour'
    from public.import_jobs
   where status in ('pending', 'processing')
     and updated_at < now() - (select import_stuck_after from cfg)

  union all
  -- Imports that ended in "failed" this week. A failed import usually means a real user could
  -- not move their TV Time history: worth reading why. See them with:
  --   select created_at, phase, error_message from import_jobs where status = 'failed' order by created_at desc limit 20;
  select 41, 'imports', 'failed_7d',
         case when count(*) > 0 then 'warn' else 'ok' end,
         count(*)::text,
         'imports that failed in the last 7 days'
    from public.import_jobs
   where status = 'failed' and created_at > now() - interval '7 days'

  union all
  -- All imports this week by outcome. Information only.
  select 42, 'imports', 'by_status_7d', 'info',
         coalesce((select string_agg(format('%s %s', status, n), ', ' order by status)
                     from (select status, count(*) as n from public.import_jobs
                            where created_at > now() - interval '7 days' group by status) t), 'none'),
         'imports started in the last 7 days'

  -- ==============================================================================================
  -- 5. DATA INTEGRITY
  -- ==============================================================================================

  union all
  -- Profile counters (episodes watched, minutes, ...) that no longer match the real data.
  -- Fix and details: checks/stats_drift.sql.
  select 50, 'integrity', 'stats_drift_users',
         case when users_drifting > 0 then 'warn' else 'ok' end,
         users_drifting::text,
         'users whose stored stats differ from their real history (expected 0)'
    from drift

  union all
  -- Rate-limit log (rate-limit-hits-purge job keeps 1 day). Grows without bound if that job stops.
  select 51, 'integrity', 'rate_limit_rows',
         case when n > (select rate_limit_rows_warn from cfg) then 'warn' else 'ok' end,
         n::text,
         format('warn above %s = rate-limit-hits-purge is not working', (select rate_limit_rows_warn from cfg))
    from (select count(*) as n from public.rate_limit_hits) s

  -- ==============================================================================================
  -- 6. MODERATION
  -- ==============================================================================================

  union all
  -- Reports from users waiting for a decision in /admin.
  select 60, 'moderation', 'open_reports',
         case when count(*) > 0 then 'warn' else 'ok' end,
         count(*)::text,
         case when count(*) > 0
              then format('oldest from %s; handle them in /admin', to_char(min(created_at), 'YYYY-MM-DD'))
              else 'nothing to review' end
    from public.content_reports where status = 'open'

  union all
  -- "Report a problem" messages nobody has resolved yet.
  select 61, 'moderation', 'open_messages',
         case when count(*) > 0 then 'warn' else 'ok' end,
         count(*)::text,
         case when count(*) > 0
              then format('oldest from %s; read them in /admin', to_char(min(created_at), 'YYYY-MM-DD'))
              else 'nothing to read' end
    from public.app_feedback where resolved_at is null

  -- ==============================================================================================
  -- 7. PRODUCT (how the app is used; information only, never fails the check)
  -- ==============================================================================================

  union all
  select 70, 'product', 'users_total', 'info',
         count(*)::text, 'accounts (auth.users)'
    from auth.users

  union all
  select 71, 'product', 'signups_7d', 'info',
         count(*)::text, 'new accounts in the last 7 days'
    from auth.users where created_at > now() - interval '7 days'

  union all
  -- "Active" = marked at least one episode or movie as watched with a watch date in the last
  -- 7 days. Imported history keeps its original (old) dates, so imports don't inflate this.
  select 72, 'product', 'active_users_7d', 'info',
         count(*)::text, 'users who logged something watched in the last 7 days'
    from (select user_id from public.user_watch_history where watched_at > now() - interval '7 days'
          union
          select user_id from public.user_movie_watches where watched_at > now() - interval '7 days') u

  union all
  select 73, 'product', 'watched_7d', 'info',
         format('%s episodes, %s movies',
                (select count(*) from public.user_watch_history where watched_at > now() - interval '7 days'),
                (select count(*) from public.user_movie_watches where watched_at > now() - interval '7 days')),
         'logged as watched in the last 7 days'

  union all
  select 74, 'product', 'catalog', 'info',
         format('%s shows, %s movies, %s episodes',
                (select count(*) from public.shows where type = 'tv'),
                (select count(*) from public.shows where type = 'movie'),
                (select count(*) from public.episodes)),
         'titles in the shared catalog'
)

select section, check_name, status, value, detail
  from checks
 order by sort;
