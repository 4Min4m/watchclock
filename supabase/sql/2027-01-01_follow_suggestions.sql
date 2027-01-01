-- "People to follow": works for new users, and respects blocks and suspensions. Idempotent; run
-- whole in the SQL editor.
--
-- Before: only people sharing >= 2 TV shows with the caller's library, so an empty library got
-- nothing. Blocked and suspended users could be suggested.
-- Now: the same taste matches first, then active members fill the remaining places. For those,
-- shared_shows = 0 and sample_show is null (the app shows "Active on WatchClock").
-- Never suggested: yourself, the system account, people you follow, users without a username,
-- blocks in either direction, suspended users.
-- The signature is unchanged. Signed-out callers never got any rows; they now lose EXECUTE too.

create or replace function public.get_follow_suggestions(p_limit integer default 5)
returns table (user_id uuid, username text, display_name text, avatar_url text,
               shared_shows bigint, sample_show text, stat_episodes bigint)
language sql stable security definer set search_path = public as $$
  with eligible as (
    select p.id, p.username::text as username, p.display_name, p.avatar_url, p.stat_episodes, p.stat_movies
      from profiles p
     where p.id <> (select auth.uid())
       and p.id <> '00000000-0000-0000-0000-000000000001'::uuid
       and p.username is not null
       and not exists (select 1 from follows f
                        where f.follower_id = (select auth.uid()) and f.following_id = p.id)
       and not exists (select 1 from user_blocks b
                        where (b.blocker_id = (select auth.uid()) and b.blocked_id = p.id)
                           or (b.blocker_id = p.id and b.blocked_id = (select auth.uid())))
       and not exists (select 1 from user_suspensions s where s.user_id = p.id)
  ),
  matches as (
    select wi.user_id, count(*) as shared_shows, (array_agg(s.name order by s.name))[1] as sample_show
      from watchlist_items mine
      join watchlist_items wi on wi.show_id = mine.show_id
      join shows s on s.id = wi.show_id and s.type = 'tv'
     where mine.user_id = (select auth.uid()) and wi.user_id <> (select auth.uid())
     group by wi.user_id
    having count(*) >= 2   -- one shared show is noise; two is a signal
  ),
  ranked as (
    select e.*, coalesce(m.shared_shows, 0) as shared, m.sample_show,
           exists (select 1 from activities a
                    where a.actor_id = e.id and a.created_at > now() - interval '30 days') as recent,
           (select count(*) from follows f where f.following_id = e.id) as followers
      from eligible e
      left join matches m on m.user_id = e.id
     where m.user_id is not null or e.stat_episodes + e.stat_movies > 0
  )
  select r.id, r.username, coalesce(nullif(trim(r.display_name), ''), r.username), r.avatar_url,
         r.shared, r.sample_show, r.stat_episodes
    from ranked r
   order by r.shared desc,
            case when r.shared = 0 then r.recent end desc nulls last,
            case when r.shared = 0 then r.followers end desc nulls last,
            r.stat_episodes desc, r.id
   limit greatest(1, least(coalesce(p_limit, 5), 10));
$$;
revoke all on function public.get_follow_suggestions(integer) from public, anon;
grant execute on function public.get_follow_suggestions(integer) to authenticated, service_role;

select json_build_object(
  'excludes_blocked_and_suspended',
    pg_get_functiondef('public.get_follow_suggestions(integer)'::regprocedure) like '%user_blocks%user_suspensions%',
  'anon_can_call', has_function_privilege('anon', 'public.get_follow_suggestions(integer)', 'execute'),
  'authenticated_can_call', has_function_privilege('authenticated', 'public.get_follow_suggestions(integer)', 'execute')
) as follow_suggestions;
