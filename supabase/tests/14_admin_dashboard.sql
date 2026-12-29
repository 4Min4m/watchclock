-- Admin dashboard and announcements (2026-12-29_admin_dashboard.sql).
-- Fixture users a/b/c are back-dated so every number below is exact; 1,200 extra sign-ups are
-- spread over 60 days; watches go through the real triggers, as the app writes them.
set client_min_messages = warning;

\echo '== setup: back-date fixture data, add admin, system account and 1,200 sign-ups'
alter table public.user_watch_history disable trigger user;
alter table public.user_movie_watches disable trigger user;
alter table public.watchlist_items   disable trigger user;
alter table public.activities        disable trigger user;
alter table public.ratings           disable trigger user;
update public.user_watch_history set created_at = now() - interval '90 days', watched_at = now() - interval '90 days';
update public.user_movie_watches set created_at = now() - interval '90 days', watched_at = now() - interval '90 days';
update public.watchlist_items   set updated_at = now() - interval '90 days', added_at = now() - interval '90 days';
update public.activities        set created_at = now() - interval '90 days';
update public.ratings           set rated_at   = now() - interval '90 days';
alter table public.user_watch_history enable trigger user;
alter table public.user_movie_watches enable trigger user;
alter table public.watchlist_items   enable trigger user;
alter table public.activities        enable trigger user;
alter table public.ratings           enable trigger user;
update public.profiles set created_at = now() - interval '90 days';

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000ad'), ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-0000000000ee') on conflict do nothing;
insert into public.profiles (id, username, created_at) values
  ('00000000-0000-0000-0000-0000000000ad', 'admin1',     now() - interval '90 days'),
  ('00000000-0000-0000-0000-000000000001', 'watchclock', now() - interval '90 days'),
  ('00000000-0000-0000-0000-0000000000ee', 'newbie',     now() - interval '1 minute')
on conflict (id) do update set created_at = excluded.created_at;
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');

-- 1,200 sign-ups: 20 per day, from 1 hour ago back to 59 days ago
insert into auth.users (id)
select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 1200) g;
insert into public.profiles (id, username, created_at)
select ('00000000-0000-0000-0001-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g,
       now() - make_interval(days => g % 60) - interval '1 hour'
  from generate_series(1, 1200) g
on conflict (id) do update set created_at = excluded.created_at;

-- newbie imported a TV Time history (old watches, written as the importer does): not "active"
insert into public.import_jobs (user_id, source, status) values ('00000000-0000-0000-0000-0000000000ee', 'tvtime', 'completed');
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select '00000000-0000-0000-0000-0000000000ee', id, now() - interval '400 days', 'tvtime_import'
  from public.episodes where show_id = 9 order by id limit 30;

\echo '== activity this week, as the users (through RLS and the real triggers)'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
delete from public.user_watch_history where user_id = auth.uid()
   and episode_id in (select id from public.episodes where show_id = 5 and season_number = 1 and episode_number in (1, 2));
insert into public.user_watch_history (user_id, episode_id, watched_at)
select auth.uid(), id, now() from public.episodes where show_id = 5 and season_number = 1 and episode_number = 1;
insert into public.user_watch_history (user_id, episode_id, watched_at)
select auth.uid(), id, now() from public.episodes where show_id = 5 and season_number = 1 and episode_number = 2;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
delete from public.user_watch_history where user_id = auth.uid()
   and episode_id in (select id from public.episodes where show_id = 5 and season_number = 1 and episode_number = 1);
insert into public.user_watch_history (user_id, episode_id, watched_at)
select auth.uid(), id, now() from public.episodes where show_id = 5 and season_number = 1 and episode_number = 1;
insert into public.user_movie_watches (user_id, show_id, watched_at) values (auth.uid(), 106, now());
reset role;

\echo '== only admins can read the dashboard'
reset request.jwt.claim.sub;
set role anon;
select test.fails($$select public.get_admin_dashboard()$$, '42501', 'anon: dashboard');
select test.fails($$select * from public.admin_list_global_posts()$$, '42501', 'anon: list');
select test.fails($$select public.delete_global_message(1)$$, '42501', 'anon: delete');
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select test.fails($$select public.get_admin_dashboard()$$, '42501', 'non-admin: dashboard');
select test.fails($$select * from public.admin_list_global_posts()$$, '42501', 'non-admin: list');
select test.fails($$select public.delete_global_message(1)$$, '42501', 'non-admin: delete');
reset role;

\echo '== dashboard numbers'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
create temp table d as select public.get_admin_dashboard() as j;
reset role;

-- users: 3 fixture + admin + system + newbie + 1,200
select test.eq((select (j->'users'->>'total')::int from d), 1206, 'users.total');
select test.eq((select (j->'users'->>'new_24h')::int from d), 21, 'users.new_24h (20 bulk + newbie)');
select test.eq((select (j->'users'->>'new_7d')::int from d), 141, 'users.new_7d');
select test.eq((select (j->'users'->>'new_30d')::int from d), 601, 'users.new_30d');
-- b and c watched by hand; newbie only imported; posting announcements is not activity
select test.eq((select (j->'users'->>'active_24h')::int from d), 2, 'users.active_24h');
select test.eq((select (j->'users'->>'active_7d')::int from d), 2, 'users.active_7d');
select test.eq((select (j->'users'->>'active_30d')::int from d), 2, 'users.active_30d');
select test.eq((select (j->'users'->>'imported')::int from d), 1, 'users.imported');

select test.eq((select jsonb_array_length(j->'daily') from d), 30, '30 days');
select test.eq((select j->'daily'->29->>'day' from d), (now() at time zone 'utc')::date::text, 'last day is today (UTC)');
select test.eq((select sum((x->>'signups')::int)::int from d, jsonb_array_elements(j->'daily') x),
               (select count(*)::int from public.profiles
                 where (created_at at time zone 'utc')::date >= (now() at time zone 'utc')::date - 29),
               'daily sign-ups add up to the 30-day window');
select test.eq((select (j->'daily'->29->>'active')::int from d), 2, 'active today');

select test.eq((select (j->'last_7d'->>'episodes_watched')::int from d), 3, 'last_7d.episodes_watched (import excluded)');
select test.eq((select (j->'last_7d'->>'movies_watched')::int from d), 1, 'last_7d.movies_watched');
select test.eq((select (j->'last_7d'->>'imports_completed')::int from d), 1, 'last_7d.imports_completed');
select test.eq((select j->'top_titles_7d'->0->>'name' from d), 'Show 5', 'top title this week');
select test.eq((select (j->'top_titles_7d'->0->>'people')::int from d), 2, 'top title: 2 people');
select test.eq((select jsonb_array_length(j->'newest_users') from d), 8, 'newest_users: 8');
select test.eq((select j->'newest_users'->0->>'username' from d), 'newbie', 'newest user first');
select test.eq((select (j->'newest_users'->0->>'imported')::boolean from d), true, 'newest user imported');
select test.ok((select not (j->'newest_users' @> '[{"username":"watchclock"}]') from d), 'system account not listed');
select test.ok((select j::text not like '%@%' from d), 'no email addresses in the output');
select test.ok((select (j->>'database_mb')::numeric > 0 from d), 'database size');

\echo '== announcements: post, list, comment, delete'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
select public.post_global_message('First announcement');
select public.post_global_message('Second, about a show', 7);
select test.eq((select count(*)::int from public.admin_list_global_posts()), 2, 'two announcements listed');
select test.eq((select text from public.admin_list_global_posts() limit 1), 'Second, about a show', 'newest first');
select test.eq((select show_name from public.admin_list_global_posts() limit 1), 'Show 7', 'attached show');
select test.eq((select posted_by from public.admin_list_global_posts() limit 1), 'admin1', 'posted_by');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
insert into public.activity_comments (activity_id, user_id, content)
select id, auth.uid(), 'nice' from public.activities where kind = 'posted_global' and metadata->>'text' = 'Second, about a show';
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
select test.eq((select comments::int from public.admin_list_global_posts() limit 1), 1, 'comment counted');
-- a user's own feed card can never be deleted through this function
reset role;
create temp table b_card as select max(id) as id from public.activities where actor_id = '00000000-0000-0000-0000-00000000000b';
grant select on b_card to authenticated;
set role authenticated;
select test.fails(format('select public.delete_global_message(%s)', (select id from b_card)), 'P0002', 'cannot delete a user''s card');
select public.delete_global_message((select id from public.admin_list_global_posts() limit 1));
select test.eq((select count(*)::int from public.admin_list_global_posts()), 1, 'deleted');
reset role;
select test.ok(exists (select 1 from public.activities where id = (select id from b_card)), 'user card untouched');
select test.eq((select count(*)::int from public.activity_comments where content = 'nice'), 0, 'its comments went with it');
select test.no_drift('after admin dashboard');
