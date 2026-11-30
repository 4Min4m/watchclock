-- Stale import jobs (2026-11-30_stale_import_jobs.sql): jobs silent for 10+ minutes are failed,
-- live and finished jobs are untouched, and the function is service-only.
set client_min_messages = warning;

alter table public.import_jobs disable trigger trg_import_jobs_updated_at;
insert into public.import_jobs (user_id, status, phase, updated_at, created_at) values
  ('00000000-0000-0000-0000-00000000000a', 'processing', 'watch_history', now() - interval '30 minutes', now() - interval '31 minutes'),
  ('00000000-0000-0000-0000-00000000000a', 'pending',    null,            now() - interval '2 hours',    now() - interval '2 hours'),
  ('00000000-0000-0000-0000-00000000000b', 'processing', 'episodes',      now() - interval '2 minutes',  now() - interval '3 minutes'),
  ('00000000-0000-0000-0000-00000000000c', 'processing', 'shows',         now() - interval '9 minutes',  now() - interval '9 minutes'),
  ('00000000-0000-0000-0000-00000000000c', 'completed',  'done',          now() - interval '3 days',     now() - interval '3 days');
alter table public.import_jobs enable trigger trg_import_jobs_updated_at;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select test.fails('select public.expire_stale_import_jobs(10)', '42501', 'users cannot call it');
reset role;

set role service_role;
select test.eq(public.expire_stale_import_jobs(10), 2, 'two dead jobs expired');
select test.eq(public.expire_stale_import_jobs(10), 0, 'second run expires nothing');
reset role;
select test.eq((select count(*) from public.import_jobs where user_id = '00000000-0000-0000-0000-00000000000a'
                  and status = 'failed' and error_message like 'The import stopped unexpectedly%'), 2::bigint, 'user A jobs failed with message');
select test.eq((select count(*) from public.import_jobs where status in ('pending', 'processing')), 2::bigint, 'live jobs untouched');
select test.eq((select status::text from public.import_jobs where phase = 'done'), 'completed', 'finished job untouched');
select test.eq((select count(*) from cron.job where jobname = 'expire-stale-imports'), 1::bigint, 'cron job scheduled once');
