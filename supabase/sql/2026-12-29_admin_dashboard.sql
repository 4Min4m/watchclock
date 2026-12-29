-- Admin dashboard + simpler announcements. Idempotent; run the whole file in the SQL editor.
--
-- 1. get_admin_dashboard(): every number the /admin page shows, in one call (one JSON object).
--    Counts and dates only, plus the public usernames of the newest sign-ups. No emails, no
--    auth.users rows.
-- 2. admin_list_global_posts(): the announcements already posted, newest first, so the admin
--    page can show them.
-- 3. delete_global_message(): remove an announcement (its comments go with it: FK cascade).
--
-- All three are SECURITY DEFINER (they read across users) and refuse anyone who is not in
-- platform_admins. Executable by authenticated only; never anon.
--
-- "Active" = did something in the app in that window: a feed activity (watch, rating, comment,
-- follow...), a watch logged by hand (not a TV Time import, which back-fills old history), a
-- rating, or a watchlist change. Imports are left out so one big import doesn't look like use.

create or replace function public.get_admin_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if not public.is_platform_admin() then
    raise exception 'Access denied: admin only' using errcode = 'insufficient_privilege';
  end if;

  with
  -- one row per (user, time) the user did something; the windows below filter it
  acts as (
    select actor_id as user_id, created_at as at from activities
     where kind <> 'posted_global' and created_at > now() - interval '30 days'
    union all
    select user_id, created_at from user_watch_history
     where source is distinct from 'tvtime_import' and created_at > now() - interval '30 days'
    union all
    select user_id, created_at from user_movie_watches
     where source is distinct from 'tvtime_import' and created_at > now() - interval '30 days'
    union all
    select user_id, rated_at from ratings where rated_at > now() - interval '30 days'
    union all
    select user_id, updated_at from watchlist_items where updated_at > now() - interval '30 days'
  ),
  days as (
    select generate_series((now() at time zone 'utc')::date - 29, (now() at time zone 'utc')::date, interval '1 day')::date as day
  )
  select jsonb_build_object(
    'generated_at', now(),

    'users', jsonb_build_object(
      'total',      (select count(*) from profiles),
      'new_24h',    (select count(*) from profiles where created_at > now() - interval '24 hours'),
      'new_7d',     (select count(*) from profiles where created_at > now() - interval '7 days'),
      'new_30d',    (select count(*) from profiles where created_at > now() - interval '30 days'),
      'active_24h', (select count(distinct user_id) from acts where at > now() - interval '24 hours'),
      'active_7d',  (select count(distinct user_id) from acts where at > now() - interval '7 days'),
      'active_30d', (select count(distinct user_id) from acts),
      'imported',   (select count(distinct user_id) from import_jobs where status = 'completed'),
      'suspended',  (select count(*) from user_suspensions)
    ),

    -- last 30 days, oldest first, UTC days; days with nothing are 0
    'daily', (
      select jsonb_agg(jsonb_build_object(
               'day', d.day,
               'signups', (select count(*) from profiles p where (p.created_at at time zone 'utc')::date = d.day),
               'active',  (select count(distinct a.user_id) from acts a where (a.at at time zone 'utc')::date = d.day))
             order by d.day)
        from days d
    ),

    'last_7d', jsonb_build_object(
      'episodes_watched', (select count(*) from user_watch_history
                            where source is distinct from 'tvtime_import' and created_at > now() - interval '7 days'),
      'movies_watched',   (select count(*) from user_movie_watches
                            where source is distinct from 'tvtime_import' and created_at > now() - interval '7 days'),
      'ratings',          (select count(*) from ratings where rated_at > now() - interval '7 days'),
      'comments',         (select count(*) from episode_comments where deleted_at is null and created_at > now() - interval '7 days')
                        + (select count(*) from activity_comments where deleted_at is null and created_at > now() - interval '7 days'),
      'follows',          (select count(*) from follows where created_at > now() - interval '7 days'),
      'watchlist_adds',   (select count(*) from watchlist_items where added_at > now() - interval '7 days'),
      'imports_completed',(select count(*) from import_jobs where status = 'completed' and created_at > now() - interval '7 days'),
      'imports_failed',   (select count(*) from import_jobs where status = 'failed' and created_at > now() - interval '7 days')
    ),

    'totals', jsonb_build_object(
      'episodes_logged', (select count(*) from user_watch_history),
      'movies_logged',   (select count(*) from user_movie_watches),
      'watchlist_items', (select count(*) from watchlist_items),
      'ratings',         (select count(*) from ratings),
      'comments',        (select count(*) from episode_comments where deleted_at is null)
                       + (select count(*) from activity_comments where deleted_at is null),
      'follows',         (select count(*) from follows),
      'catalog_shows',   (select count(*) from shows where type = 'tv'),
      'catalog_movies',  (select count(*) from shows where type = 'movie')
    ),

    -- most-watched titles this week by distinct people (hand-logged watches only)
    'top_titles_7d', coalesce((
      select jsonb_agg(t order by t.people desc, t.name)
        from (select s.id, s.name, s.type, s.poster_path, count(distinct w.user_id) as people
                from (select h.user_id, e.show_id from user_watch_history h join episodes e on e.id = h.episode_id
                       where h.source is distinct from 'tvtime_import' and h.created_at > now() - interval '7 days'
                      union all
                      select m.user_id, m.show_id from user_movie_watches m
                       where m.source is distinct from 'tvtime_import' and m.created_at > now() - interval '7 days') w
                join shows s on s.id = w.show_id
               group by s.id
               order by people desc, s.name
               limit 5) t), '[]'::jsonb),

    'newest_users', coalesce((
      select jsonb_agg(u order by u.created_at desc)
        from (select p.username::text as username, p.display_name, p.created_at,
                     exists (select 1 from import_jobs j where j.user_id = p.id and j.status = 'completed') as imported
                from profiles p
               where p.id <> '00000000-0000-0000-0000-000000000001'::uuid   -- the WatchClock system account
               order by p.created_at desc
               limit 8) u), '[]'::jsonb),

    'open_reports', (select count(*) from content_reports where status = 'open'),
    'database_mb',  round(pg_database_size(current_database()) / 1024.0 / 1024.0, 1),
    'database_limit_mb', 500
  ) into v;

  return v;
end $$;

revoke all on function public.get_admin_dashboard() from public, anon;
grant execute on function public.get_admin_dashboard() to authenticated, service_role;


create or replace function public.admin_list_global_posts(p_limit integer default 20)
returns table (id bigint, text text, show_id bigint, show_name text, created_at timestamptz,
               posted_by text, comments bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Access denied: admin only' using errcode = 'insufficient_privilege';
  end if;
  return query
  select a.id, a.metadata->>'text', a.show_id, s.name, a.created_at,
         (select p.username::text from profiles p where p.id = (a.metadata->>'posted_by')::uuid),
         (select count(*) from activity_comments c where c.activity_id = a.id and c.deleted_at is null)
    from activities a
    left join shows s on s.id = a.show_id
   where a.kind = 'posted_global'
   order by a.created_at desc
   limit greatest(1, least(coalesce(p_limit, 20), 100));
end $$;

revoke all on function public.admin_list_global_posts(integer) from public, anon;
grant execute on function public.admin_list_global_posts(integer) to authenticated, service_role;


create or replace function public.delete_global_message(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Access denied: admin only' using errcode = 'insufficient_privilege';
  end if;
  -- only announcements; this can never delete a user's own feed card
  delete from activities where id = p_id and kind = 'posted_global';
  if not found then
    raise exception 'no announcement with id %', p_id using errcode = 'no_data_found';
  end if;
end $$;

revoke all on function public.delete_global_message(bigint) from public, anon;
grant execute on function public.delete_global_message(bigint) to authenticated, service_role;


-- Check: the result should show anon = false for all three.
select json_build_object(
  'get_admin_dashboard_anon',     has_function_privilege('anon', 'public.get_admin_dashboard()', 'execute'),
  'admin_list_global_posts_anon', has_function_privilege('anon', 'public.admin_list_global_posts(integer)', 'execute'),
  'delete_global_message_anon',   has_function_privilege('anon', 'public.delete_global_message(bigint)', 'execute'),
  'admins', (select count(*) from public.platform_admins)
) as admin_dashboard;
