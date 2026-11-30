-- Read-only facts for the launch audit (docs/audit-2026-11-30.md). Counts only, no user data.
select json_build_object(
  'db_size_mb', pg_database_size(current_database()) / 1024 / 1024,
  'largest_tables_mb', (select json_object_agg(relname, mb) from (
      select c.relname, pg_total_relation_size(c.oid) / 1024 / 1024 mb from pg_class c
       where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       order by pg_total_relation_size(c.oid) desc limit 6) t),
  'users', json_build_object('auth_users', (select count(*) from auth.users), 'profiles', (select count(*) from public.profiles)),
  'global_posts', (select json_build_object('total', count(*), 'by_system_actor', count(*) filter (where actor_id = '00000000-0000-0000-0000-000000000001'),
                     'last_7_days', count(*) filter (where created_at > now() - interval '7 days'))
                     from public.activities where kind = 'posted_global' or is_global),
  'rate_limit_hits_rows', (select count(*) from public.rate_limit_hits),
  'import_jobs', (select json_object_agg(status, n) from (select status, count(*) n from public.import_jobs group by 1) t),
  'imports_stuck_over_1h', (select count(*) from public.import_jobs where status in ('pending', 'processing') and created_at < now() - interval '1 hour'),
  'largest_import_mb', (select round(max(file_size_bytes) / 1024.0 / 1024, 1) from public.import_jobs),
  'shows_over_1000_episodes', (select count(*) from (select show_id from public.episodes group by 1 having count(*) > 1000) t),
  'max_episodes_one_show', (select max(n) from (select count(*) n from public.episodes group by show_id) t),
  'omdb_unchecked_enriched_titles', (select count(*) from public.shows where needs_enrichment = false and imdb_id is not null and omdb_checked_at is null),
  'cron_run_details', (select json_build_object('rows', count(*), 'oldest', min(start_time)) from cron.job_run_details),
  'cron_failures_7d', (select json_object_agg(j.jobname, n) from (select d.jobid, count(*) n from cron.job_run_details d
                         where d.status <> 'succeeded' and d.start_time > now() - interval '7 days' group by 1) f
                         join cron.job j on j.jobid = f.jobid)
) as launch_audit;
