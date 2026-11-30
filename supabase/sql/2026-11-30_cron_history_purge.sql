-- Audit 2026-11-30 H8: cron.job_run_details was never purged (213,901 rows, 314 MB of a 435 MB
-- database; Free plan limit 500 MB). Keeps 7 days of run history and schedules a daily purge.
-- Idempotent; run whole in the SQL editor.
--
-- DELETE frees the space for reuse but does not shrink the table on disk, so the reported
-- database size only drops after this, run ALONE as its own query afterwards (VACUUM cannot
-- run inside a multi-statement script):
--     vacuum full cron.job_run_details;
-- It locks the table for a few seconds; cron jobs that start meanwhile wait.

drop table if exists pg_temp._purge_before;
create temp table _purge_before as
select count(*) n from cron.job_run_details;

delete from cron.job_run_details where start_time < now() - interval '7 days';

-- Daily at 04:11 UTC. Pure SQL, no secret involved. Re-running updates the job in place.
select cron.schedule('cron-history-purge', '11 4 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '7 days'$$);

select json_build_object(
  'rows_before', (select n from _purge_before),
  'rows_after', (select count(*) from cron.job_run_details),
  'purge_job', (select json_build_object('schedule', schedule, 'active', active)
                  from cron.job where jobname = 'cron-history-purge'),
  'table_mb_before_vacuum', pg_total_relation_size('cron.job_run_details') / 1024 / 1024,
  'next_step', 'run alone: vacuum full cron.job_run_details;'
) as cron_purge;
