-- Minimal stand-ins for the Supabase-managed objects the public-schema dump
-- references, so baseline_*.sql loads into a plain local Postgres for testing:
--   createdb test && psql -d test -f supabase/schema/test_shim.sql \
--                 && psql -d test -f supabase/schema/baseline_2026-10-12.sql
-- baseline_*.sql is git-ignored on purpose: download it from the "Schema dump"
-- GitHub Action and place it next to this file.
-- Not for production. auth.uid() reads the request.jwt.claim.sub setting, so a
-- test can impersonate a user with:  set request.jwt.claim.sub = '<uuid>';
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon')          then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role')  then create role service_role nologin bypassrls; end if;
end $$;

create extension if not exists pg_trgm with schema public;
create extension if not exists citext  with schema public;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create or replace function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

-- pg_cron / pg_net stand-ins (only the columns ops queries read).
create schema if not exists cron;
create table if not exists cron.job (jobid bigserial primary key, schedule text, command text,
  jobname text, active boolean default true);
create table if not exists cron.job_run_details (jobid bigint, runid bigserial, status text,
  return_message text, start_time timestamptz, end_time timestamptz);
create schema if not exists net;
create table if not exists net._http_response (id bigserial, status_code int, content_type text,
  headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz default now());

-- cron.schedule / cron.unschedule stand-ins: insert-or-update by job name, like pg_cron.
create or replace function cron.schedule(job_name text, schedule text, command text) returns bigint
language plpgsql as $$
declare v bigint;
begin
  update cron.job j set schedule = $2, command = $3 where j.jobname = $1 returning jobid into v;
  if v is null then
    insert into cron.job (jobname, schedule, command) values ($1, $2, $3) returning jobid into v;
  end if;
  return v;
end $$;
create or replace function cron.unschedule(job_name text) returns boolean
language sql as $$ delete from cron.job where jobname = $1 returning true $$;
