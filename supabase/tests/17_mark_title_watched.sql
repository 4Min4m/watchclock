-- One-tap "watched" and its Undo (2027-01-02_mark_title_watched.sql).
set client_min_messages = warning;
delete from public.watchlist_items where user_id = '00000000-0000-0000-0000-00000000000c';
-- C's history elsewhere must survive every undo; episode 1 of show 3 was watched before.
insert into public.user_watch_history (user_id, episode_id, watched_at)
select '00000000-0000-0000-0000-00000000000c', id, timestamptz '2024-01-01' from public.episodes
 where show_id in (3, 5) and season_number = 1 and episode_number = 1;
delete from public.activities where actor_id = '00000000-0000-0000-0000-00000000000c';
create temp table r (k text primary key, j jsonb);
grant all on r to authenticated;
create function pg_temp.undo(p_k text, p_show bigint) returns integer language sql as
  $$ select public.undo_title_watched(p_show, (j->>'marked_at')::timestamptz, j->>'previous_status') from r where k = p_k $$;
create function pg_temp.st(p_show bigint) returns text language sql as
  $$ select status::text from public.watchlist_items where user_id = '00000000-0000-0000-0000-00000000000c' and show_id = p_show $$;
create function pg_temp.acts(p_show bigint) returns bigint language sql as
  $$ select count(*) from public.activities where actor_id = '00000000-0000-0000-0000-00000000000c' and show_id = p_show $$;

-- New functions are private by default here.
grant execute on function pg_temp.undo(text, bigint), pg_temp.st(bigint), pg_temp.acts(bigint) to authenticated;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';

\echo '== a show that is over: every regular episode, completed'
insert into r values ('ended', public.mark_title_watched(2));
select test.eq((select (j->>'count')::int from r where k = 'ended'), 36, '3 x 12 episodes, no specials');
select test.eq((select j->>'previous_status' from r where k = 'ended'), null::text, 'was not in the library');
select test.eq(pg_temp.st(2), 'completed', 'ended show is completed');
insert into r values ('again', public.mark_title_watched(2));
select test.eq((select (j->>'count')::int from r where k = 'again'), 0, 'a second tap logs nothing twice');
select test.eq(pg_temp.undo('again', 2), 0, 'undoing a tap that did nothing changes nothing');
select test.eq(pg_temp.st(2), 'completed', 'library untouched by the empty undo');
reset role;
select test.no_drift('mark ended show');
select test.eq(public.show_is_over('Ended') and exists (select 1 from public.user_completed_shows
  where user_id = '00000000-0000-0000-0000-00000000000c' and show_id = 2), true, 'counted as completed');
select test.ok(pg_temp.acts(2) > 0, 'followers see it');
set role authenticated;
select test.eq(pg_temp.undo('ended', 2), 36, 'undo removes them all');
select test.eq(pg_temp.st(2), null::text, 'and the library entry it created');
reset role;
select test.eq(pg_temp.acts(2), 0::bigint, 'nothing left in the feed');
select test.no_drift('undo ended show');
select test.eq(test.completion_mismatches(), 0::bigint, 'completion set exact');

\echo '== a running show: aired only, stays watching; undo keeps earlier watches and status'
update public.watchlist_items set status = 'on_hold' where user_id = '00000000-0000-0000-0000-00000000000c' and show_id = 3;
set role authenticated;
insert into r values ('running', public.mark_title_watched(3));
select test.eq((select (j->>'count')::int from r where k = 'running'), 31, '36 minus 4 unaired minus 1 already watched');
select test.eq(pg_temp.st(3), 'watching', 'running show stays in Up Next');
select test.eq(pg_temp.undo('running', 3), 31, 'undo removes only what the tap added');
select test.eq(pg_temp.st(3), 'on_hold', 'previous status is back');
select test.eq((select count(*) from public.user_watch_history h join public.episodes e on e.id = h.episode_id
                 where h.user_id = auth.uid() and e.show_id in (3, 5)), 2::bigint, 'earlier watches survive');

\echo '== movie'
insert into r values ('movie', public.mark_title_watched(105));
select test.eq((select j->>'type' || (j->>'count') from r where k = 'movie'), 'movie1', 'one watch');
select test.eq(pg_temp.st(105), 'completed', 'movie completed');
select test.eq((public.mark_title_watched(105)->>'count')::int, 0, 'no second watch');
reset role;
select test.no_drift('mark movie');

\echo '== only your own rows'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select test.eq(pg_temp.undo('movie', 105), 0, 'another user cannot undo it');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select test.eq(pg_temp.undo('movie', 105), 1, 'movie undone');
select test.fails('select public.mark_title_watched(999999)', 'P0002', 'unknown title');
reset role;
select test.eq(pg_temp.acts(105), 0::bigint, 'movie gone from the feed');
select test.no_drift('undo movie');
set role anon;
select test.fails('select public.mark_title_watched(2)', '42501', 'signed out');
select test.fails($$select public.undo_title_watched(2, now(), null)$$, '42501', 'signed out undo');
reset role;

\echo '== the longest show in the catalog (3,461 episodes) stays far below the 8 s API limit'
insert into public.episodes (show_id, season_id, season_number, episode_number, air_date)
select 5, (select id from public.seasons where show_id = 5 and season_number = 1), 1, 100 + g, date '2001-01-01' from generate_series(1, 3461) g;
create temp table t0 as select clock_timestamp() t;
set role authenticated;
insert into r values ('long', public.mark_title_watched(5));
select test.ok((select (j->>'count')::int from r where k = 'long') > 3461, 'all logged');
select pg_temp.undo('long', 5) as undone;
reset role;
select round(extract(epoch from clock_timestamp() - t)::numeric, 2) as seconds_mark_and_undo from t0;
select test.ok((select clock_timestamp() - t < interval '6 seconds' from t0), 'mark + undo under 6 s');
select test.no_drift('long show');
