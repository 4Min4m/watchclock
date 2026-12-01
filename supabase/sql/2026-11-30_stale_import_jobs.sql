-- Audit 2026-11-30 H3: a TV Time import whose worker was killed (memory, wall-clock limit,
-- redeploy) stayed 'pending'/'processing' forever, and import-tvtime refuses a new import
-- while one is active, so that user could never import again.
-- The importer bumps import_jobs.updated_at (trigger) on every phase and every 1,000-row
-- batch, so a job silent for 10 minutes is dead: edge functions are stopped after 150 s
-- (Free) / 400 s (paid) of wall-clock time. This marks such jobs failed, every 10 minutes.
-- import-tvtime does the same check itself before refusing a new import.
-- Idempotent; run whole in the SQL editor. Pure SQL cron job, no secret involved.

create or replace function public.expire_stale_import_jobs(p_silent_minutes integer default 10)
returns integer
language sql
security definer
set search_path = public
as $$
  with dead as (
    update import_jobs
       set status = 'failed',
           error_message = 'The import stopped unexpectedly (it may have been too large or '
                           || 'timed out). Nothing more will be added from it. Please try again.',
           finished_at = now()
     where status in ('pending', 'processing')
       and updated_at < now() - make_interval(mins => greatest(p_silent_minutes, 5))
    returning 1
  )
  select count(*)::integer from dead;
$$;
revoke all on function public.expire_stale_import_jobs(integer) from public, anon, authenticated;
grant execute on function public.expire_stale_import_jobs(integer) to service_role;

select cron.schedule('expire-stale-imports', '*/10 * * * *',
  $$select public.expire_stale_import_jobs(10)$$);

drop table if exists pg_temp._expired;
create temp table _expired as select public.expire_stale_import_jobs(10) n;

select json_build_object(
  'expired_now', (select n from _expired),
  'active_jobs', (select count(*) from public.import_jobs where status in ('pending', 'processing')),
  'cron_job', (select json_build_object('schedule', schedule, 'active', active)
                 from cron.job where jobname = 'expire-stale-imports')
) as stale_imports;
