-- Schedule enrich-shows ?mode=airtimes (TVmaze release times). Run AFTER deploying
-- enrich-shows. Copies the command of the existing 'enrich-shows-every-minute' job (same
-- URL, auth header and secret) and only changes the URL's ?mode, so no secret is pasted.
-- Nothing is scheduled unless that job's command contains '/functions/v1/enrich-shows'.
-- Re-running updates the job in place.
--   tvmaze-airtimes   every 6 hours at :23, up to 25 shows per run
with src as (
  select command from cron.job where jobname = 'enrich-shows-every-minute'
   and command ~ '/functions/v1/enrich-shows'
)
select json_build_object(
  'template_found', exists (select 1 from src),
  'airtimes_jobid', (select cron.schedule('tvmaze-airtimes', '23 */6 * * *',
      regexp_replace(command, '(/functions/v1/enrich-shows)(\?[^''"]*)?', '\1?mode=airtimes')) from src),
  'jobs', (select json_agg(json_build_object('jobname', jobname, 'schedule', schedule, 'active', active,
             'mode', substring(command from '\?mode=([a-z_]+)')) order by jobid) from cron.job)
) as cron_setup;
