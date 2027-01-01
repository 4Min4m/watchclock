-- Read-only: which supabase/sql change files are live in this database. Each file leaves a
-- fingerprint; "pending" lists the files still to run, in the order to run them.
with f(file, live) as (values
  ('2026-11-29_stats_triggers.sql',            exists (select 1 from pg_trigger where tgname = 'trg_watch_stats_ins')),
  ('2026-11-29_air_times.sql',                 exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'episodes' and column_name = 'air_stamp')),
  ('2026-11-29_cron_airtimes.sql',             exists (select 1 from cron.job where jobname = 'tvmaze-airtimes')),
  ('2026-11-29_small_fixes.sql',               exists (select 1 from pg_constraint where conname = 'shows_imdb_id_not_blank')),
  ('2026-11-30_cron_history_purge.sql',        exists (select 1 from cron.job where jobname = 'cron-history-purge')),
  ('2026-11-30_default_privileges.sql',        not has_table_privilege('anon', 'public.shows', 'insert')),
  ('2026-11-30_lockdown_global_post_rate_limit.sql', not has_function_privilege('authenticated', 'public.check_rate_limit(uuid,text,integer,integer)', 'execute')),
  ('2026-11-30_rls_perf_indexes.sql',          exists (select 1 from pg_indexes where indexname = 'watchlist_items_show_id_idx')),
  ('2026-11-30_stale_import_jobs.sql',         exists (select 1 from pg_proc where proname = 'expire_stale_import_jobs')),
  ('2026-12-01_export_my_data.sql',            exists (select 1 from pg_proc where proname = 'export_my_data')),
  ('2026-12-01_import_movies.sql',             to_regclass('public.movie_external_ids') is not null),
  ('2026-12-01_lock_user_writes.sql',          not exists (select 1 from pg_policies where tablename = 'activities' and cmd = 'INSERT')),
  ('2026-12-01_moderation.sql',                to_regclass('public.user_blocks') is not null),
  ('2027-01-01_follow_suggestions.sql',        not has_function_privilege('anon', 'public.get_follow_suggestions(integer)', 'execute'))
)
select json_build_object(
  'pending_in_order', coalesce((select json_agg(file order by file) from f where not live), '[]'::json),
  'live', (select json_agg(file order by file) from f where live)
) as deploy_state;
