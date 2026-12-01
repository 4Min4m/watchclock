-- Profile stats triggers (2026-11-29_stats_triggers.sql): every way history is written in
-- production, then counters must equal ground truth. Before the fix, S1-S5 and M1-M3 drifted.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

\echo '== S1 import batch (service role, 1 statement, ON CONFLICT DO NOTHING) with rewatches: user C'
set role service_role;
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select '00000000-0000-0000-0000-00000000000c', e.id, timestamptz '2023-01-01' + e.id * interval '1 hour' + k * interval '400 days', 'tvtime_import'
  from public.episodes e, generate_series(0, 1) k
 where e.air_date <= current_date and e.show_id <= 30 and (k = 0 or e.id % 3 = 0)
on conflict (user_id, episode_id, watched_at) do nothing;
reset role;
select test.no_drift('S1');

\echo '== S2 unwatch an episode that has a rewatch (app: delete by user_id + episode_id): user A'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select auth.uid(), e.id, now(), 'manual' from public.episodes e where e.show_id = 4 and e.season_number = 1 and e.episode_number = 1;
delete from public.user_watch_history
 where user_id = auth.uid() and episode_id = (select id from public.episodes where show_id = 4 and season_number = 1 and episode_number = 1);
reset role;
select test.no_drift('S2');

\echo '== S3 rewatch 3 episodes of a season, then unmark_season_watched: user A'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select auth.uid(), e.id, now() + e.episode_number * interval '1 min', 'manual'
  from public.episodes e where e.show_id = 6 and e.season_number = 2 and e.episode_number <= 3;
select public.unmark_season_watched((select id from public.seasons where show_id = 6 and season_number = 2)) as unmarked_rows;
reset role;
select test.no_drift('S3');

\echo '== S3b mark_season_watched on a partly watched season: user B (show 12 S1: unwatch 4 first)'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
delete from public.user_watch_history h using public.episodes e
 where e.id = h.episode_id and h.user_id = auth.uid() and e.show_id = 12 and e.season_number = 1 and e.episode_number <= 4;
select public.mark_season_watched((select id from public.seasons where show_id = 12 and season_number = 1)) as marked_rows;
reset role;
select test.no_drift('S3b');

\echo '== S4 enrichment upsert changes runtimes (500-row batch, ON CONFLICT DO UPDATE): shows 1-14'
set role service_role;
insert into public.episodes (show_id, season_id, season_number, episode_number, runtime_min)
select e.show_id, e.season_id, e.season_number, e.episode_number,
       case when e.runtime_min is null then 50 when e.id % 2 = 0 then e.runtime_min + 5 else null end
  from public.episodes e where e.show_id <= 14 order by e.id limit 500
on conflict (season_id, episode_number) do update set runtime_min = excluded.runtime_min;
reset role;
select test.no_drift('S4');

\echo '== S5 a TV show is deleted (cascade to episodes and history): show 20'
delete from public.shows where id = 20;
select test.no_drift('S5');

\echo '== M1 movie import batch with a rewatch in the same statement: user C'
set role service_role;
insert into public.user_movie_watches (user_id, show_id, watched_at, source)
values ('00000000-0000-0000-0000-00000000000c', 109, '2024-03-01', 'tvtime_import'),
       ('00000000-0000-0000-0000-00000000000c', 109, '2025-03-01', 'tvtime_import'),
       ('00000000-0000-0000-0000-00000000000c', 110, '2025-03-01', 'tvtime_import')
on conflict (user_id, show_id, watched_at) do nothing;
reset role;
select test.no_drift('M1');

\echo '== M2 delete all watches of a rewatched movie in one statement: user B, movie 101'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
insert into public.user_movie_watches (user_id, show_id, watched_at, source) values (auth.uid(), 101, now(), 'manual');
delete from public.user_movie_watches where user_id = auth.uid() and show_id = 101;
reset role;
select test.no_drift('M2');

\echo '== M3 a movie is deleted (cascade): movie 102'
delete from public.shows where id = 102;
select test.no_drift('M3');

\echo '== M4 movie runtime corrected by enrichment: movie 103 (existing delta trigger)'
update public.shows set runtime_min = 150 where id = 103;
select test.no_drift('M4');

\echo '== completion rows match the rule, feed cards per user unchanged in kind'
select test.eq(test.completion_mismatches(), 0::bigint, 'completion rows vs rule');
select test.ok((select count(*) from public.activities where kind = 'completed_show') > 0, 'completed_show cards emitted');

\echo '== recompute changes nothing on correct counters'
select public.recompute_user_stats(id), public.recompute_user_movie_stats(id) from public.profiles;
select test.no_drift('recompute');
