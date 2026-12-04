-- Audit 2026-11-30: C1 (global posts) and H1 (rate limits). Idempotent; run whole in the SQL
-- editor, then redeploy search-tmdb (it now checks the rate limit with the service role).
--
-- C1. post_global_message was SECURITY DEFINER, executable by anon, with no caller check:
--     anyone holding the public anon key could post to every user's feed as WatchClock.
--     Now: platform admins only (platform_admins table), text 1-500 characters. This is the
--     base for the admin "post to everyone" feature; there is no UI for it yet.
-- H1. check_rate_limit(p_user_id, ...) was executable by anon, and its guard let a signed-out
--     caller pass any user id: anyone could use up another user's import/search allowance.
--     Its cleanup also deleted EVERY user's hits older than the caller's window, so a
--     signed-in user passing a 1-second window reset all rate limits. Now: service_role only
--     (both callers are edge functions), and cleanup is limited to the caller's bucket.

-- C1 -----------------------------------------------------------------------------------
create or replace function public.post_global_message(p_text text, p_show_id bigint default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare v_id bigint; v_text text := btrim(coalesce(p_text, ''));
begin
  if not public.is_platform_admin() then
    raise exception 'only platform admins can post global messages' using errcode = 'insufficient_privilege';
  end if;
  if char_length(v_text) not between 1 and 500 then
    raise exception 'message must be 1-500 characters' using errcode = 'check_violation';
  end if;
  insert into public.activities (actor_id, kind, show_id, is_global, metadata)
  values ('00000000-0000-0000-0000-000000000001'::uuid, 'posted_global', p_show_id, true,
          jsonb_build_object('text', v_text, 'posted_by', auth.uid()))
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.post_global_message(text, bigint) from public, anon;
grant execute on function public.post_global_message(text, bigint) to authenticated, service_role;

-- H1 -----------------------------------------------------------------------------------
create or replace function public.check_rate_limit(p_user_id uuid, p_bucket text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare v_count int;
begin
  -- this caller's own expired hits only (was: everyone's, for any window the caller chose)
  delete from rate_limit_hits
   where user_id = p_user_id and bucket = p_bucket
     and created_at < now() - make_interval(secs => p_window_seconds);

  select count(*) into v_count
    from rate_limit_hits
   where user_id = p_user_id and bucket = p_bucket
     and created_at > now() - make_interval(secs => p_window_seconds);

  if v_count >= p_max then
    return false;
  end if;
  insert into rate_limit_hits (user_id, bucket) values (p_user_id, p_bucket);
  return true;
end $$;
revoke all on function public.check_rate_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.check_rate_limit(uuid, text, integer, integer) to service_role;

-- (An index on rate_limit_hits (user_id, bucket, created_at) used to be created here; production
-- already had the identical rate_limit_hits_lookup_idx, so 2026-12-04_drop_duplicate_indexes.sql
-- drops it. Removed so re-running this file doesn't bring the duplicate back.)

select json_build_object(
  'post_global_message', json_build_object(
     'anon', has_function_privilege('anon', 'public.post_global_message(text, bigint)', 'execute'),
     'authenticated_needs_admin', true,
     'admins', (select count(*) from public.platform_admins)),
  'check_rate_limit', json_build_object(
     'anon', has_function_privilege('anon', 'public.check_rate_limit(uuid, text, integer, integer)', 'execute'),
     'authenticated', has_function_privilege('authenticated', 'public.check_rate_limit(uuid, text, integer, integer)', 'execute'),
     'service_role', has_function_privilege('service_role', 'public.check_rate_limit(uuid, text, integer, integer)', 'execute')),
  'global_posts', (select count(*) from public.activities where is_global)
) as lockdown;
