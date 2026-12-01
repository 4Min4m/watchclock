-- Users can edit only their own profile fields; stats, feed cards and completions are written
-- by the database alone (2026-12-01_lock_user_writes.sql, audit M5).
set client_min_messages = warning;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

\echo '== editable profile fields still work (Settings, Edit profile, OAuth avatar, premiere emails)'
update public.profiles set display_name = 'User A', username = 'user_a', bio = 'hi',
       avatar_url = 'preset:fox', notify_premieres = true where id = auth.uid();
select test.eq((select bio from public.profiles where id = '00000000-0000-0000-0000-00000000000a'), 'hi', 'bio updated');

\echo '== stats and system columns are not writable'
select test.fails($$update public.profiles set stat_episodes = 99999 where id = auth.uid()$$, '42501', 'stat_episodes');
select test.fails($$update public.profiles set stat_minutes = 1, bio = 'x' where id = auth.uid()$$, '42501', 'stats in a mixed update');
select test.fails($$update public.profiles set stats_synced_at = now() where id = auth.uid()$$, '42501', 'stats_synced_at');
select test.fails($$update public.profiles set created_at = now() where id = auth.uid()$$, '42501', 'created_at');

\echo '== users cannot create feed cards'
select test.fails($$insert into public.activities (actor_id, kind, show_id) values (auth.uid(), 'completed_show', 1)$$,
                  '42501', 'insert activity');

\echo '== the database still writes them: a watch updates stats and emits a feed card'
create temp table before as select stat_episodes n, (select count(*) from public.activities where actor_id = auth.uid()) a
  from public.profiles where id = auth.uid();
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select auth.uid(), e.id, now(), 'manual' from public.episodes e
 where e.show_id = 38 and not exists (select 1 from public.user_watch_history h where h.user_id = auth.uid() and h.episode_id = e.id)
 order by e.id limit 1;
select test.eq((select stat_episodes from public.profiles where id = auth.uid()), (select n + 1 from before), 'stat_episodes +1');
select test.ok((select count(*) from public.activities where actor_id = auth.uid()) > (select a from before), 'feed card emitted');

\echo '== completions: own rows only; public profile count still available'
select test.eq((select count(*) from public.user_completed_shows where user_id <> auth.uid()), 0::bigint, 'others'' rows hidden');
select test.ok((select count(*) from public.user_completed_shows) > 0, 'own rows visible');
select test.ok((select completed_shows_count from public.get_user_stats('00000000-0000-0000-0000-00000000000b')) > 0,
               'other user''s completed count via get_user_stats');
select test.fails($$insert into public.user_completed_shows values (auth.uid(), 1)$$, '42501', 'insert completion');
reset role;

set role anon;
select test.ok((select completed_shows_count from public.get_user_stats('00000000-0000-0000-0000-00000000000b')) > 0,
               'public profile stats when signed out');
reset role;
