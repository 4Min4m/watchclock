-- Schedule the two new enrich-shows modes. Run AFTER deploying enrich-shows.
-- Both jobs copy the command of the existing 'enrich-shows-every-minute' job
-- (same URL, auth header and secret) and only change the URL's ?mode, so no
-- secret has to be pasted here. Nothing is scheduled unless that job's command
-- contains '/functions/v1/enrich-shows'. Re-running updates the jobs in place.
--   recs-refresh          twice an hour, 20 library titles per run
--   tmdb-trending-weekly  Mondays 03:41 UTC
with src as (
  select command from cron.job where jobname = 'enrich-shows-every-minute'
   and command ~ '/functions/v1/enrich-shows'
)
select json_build_object(
  'template_found', exists (select 1 from src),
  'recs_refresh_jobid', (select cron.schedule('recs-refresh', '7,37 * * * *',
      regexp_replace(command, '(/functions/v1/enrich-shows)(\?[^''"]*)?', '\1?mode=recs_refresh')) from src),
  'trending_jobid', (select cron.schedule('tmdb-trending-weekly', '41 3 * * 1',
      regexp_replace(command, '(/functions/v1/enrich-shows)(\?[^''"]*)?', '\1?mode=trending_import')) from src),
  'jobs_before_this_run', (select json_agg(json_build_object('jobname', jobname, 'schedule', schedule, 'active', active,
             'mode', substring(command from '\?mode=([a-z_]+)')) order by jobid) from cron.job)
) as cron_setup;
