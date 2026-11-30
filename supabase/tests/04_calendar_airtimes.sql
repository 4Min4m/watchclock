-- Calendar release times (2026-11-29_air_times.sql): TVmaze stamps only where TVmaze has a
-- real airtime and its date is within a day of TMDB's; Disney+ usual release time; get_calendar
-- returns air_at/air_time_source; TVmaze candidates and checked stamps.
set client_min_messages = warning;

insert into public.shows (id, name, type, tmdb_id, status, needs_enrichment, imdb_id, networks) overriding system value values
  (900, 'Broadcast Show', 'tv', 990900, 'Returning Series', false, 'tt0000900', '{CBS}'),
  (902, 'Disney Show',    'tv', 990902, 'Returning Series', false, 'tt0000902', '{Disney+}'),
  (903, 'Plain Show',     'tv', 990903, 'Returning Series', false, null,        '{Hulu}');
insert into public.seasons (show_id, season_number) values (900, 1), (902, 1), (903, 1);
insert into public.episodes (show_id, season_id, season_number, episode_number, air_date)
select s.show_id, s.id, 1, e, current_date + e
  from public.seasons s, generate_series(1, 3) e where s.show_id in (900, 902, 903);
insert into public.watchlist_items (user_id, show_id, status)
select '00000000-0000-0000-0000-00000000000a', id, 'watching' from public.shows where id in (900, 902, 903);

\echo '== TVmaze candidates: shows with an id to look up and an upcoming episode'
set role service_role;
select test.eq((select count(*) from public.tvmaze_candidates(50) where id in (900, 902)), 2::bigint, 'candidates 900 and 902');
select test.ok(not exists (select 1 from public.tvmaze_candidates(50) where id = 903), 'no lookup id -> not a candidate');

\echo '== apply: real airtime stamped, date mismatch rejected, empty airtime (placeholder stamp) ignored'
select test.eq(public.apply_tvmaze_airtimes(900, 60, jsonb_build_array(
  jsonb_build_object('season', 1, 'number', 1, 'airdate', current_date + 1, 'airtime', '20:00',
                     'airstamp', to_char(current_date + 2, 'YYYY-MM-DD') || 'T01:00:00+00:00'),
  jsonb_build_object('season', 1, 'number', 2, 'airdate', current_date + 7, 'airtime', '20:00',
                     'airstamp', to_char(current_date + 8, 'YYYY-MM-DD') || 'T01:00:00+00:00'),
  jsonb_build_object('season', 1, 'number', 3, 'airdate', current_date + 3, 'airtime', '',
                     'airstamp', to_char(current_date + 3, 'YYYY-MM-DD') || 'T12:00:00+00:00'))), 1,
  'only E1 gets a stamp');
select test.eq(public.apply_tvmaze_airtimes(902, null, '[]'), 0, 'no TVmaze match');
select test.ok(not exists (select 1 from public.tvmaze_candidates(50) where id in (900, 902)),
               'checked shows are not candidates again (12 h / 7 days)');
reset role;
select test.eq((select tvmaze_id from public.shows where id = 900), 60, 'tvmaze id stored');

\echo '== get_calendar as the user'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
create temp table cal as select * from public.get_calendar(current_date, current_date + 10) where show_id >= 900;
select test.eq((select count(*) from cal), 9::bigint, '9 episodes in range');
select test.eq((select air_at from cal where show_id = 900 and episode_number = 1),
               ((current_date + 2)::timestamp at time zone 'UTC') + interval '1 hour', 'E1 exact time');
select test.eq((select air_time_source from cal where show_id = 900 and episode_number = 1), 'tvmaze', 'E1 source');
select test.ok((select air_at is null from cal where show_id = 900 and episode_number = 2), 'mismatched date -> date only');
select test.ok((select air_at is null from cal where show_id = 900 and episode_number = 3), 'placeholder stamp -> date only');
select test.eq((select air_at from cal where show_id = 902 and episode_number = 1),
               ((current_date + 1) + time '18:00') at time zone 'America/Los_Angeles', 'Disney+ 18:00 PT');
select test.eq((select air_time_source from cal where show_id = 902 and episode_number = 1), 'usual', 'Disney+ source');
select test.ok((select bool_and(air_at is null) from cal where show_id = 903), 'no rule, no stamp -> date only');
reset role;

\echo '== a stamp more than a day from a since-moved TMDB date is ignored'
update public.episodes set air_date = current_date + 6 where show_id = 900 and episode_number = 1;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select test.ok((select air_at is null from public.get_calendar(current_date, current_date + 10)
                 where show_id = 900 and episode_number = 1), 'stale stamp ignored');
reset role;

\echo '== signed-out callers cannot read the calendar'
set role anon;
select test.fails('select * from public.get_calendar(current_date, current_date + 1)', '42501', 'anon get_calendar');
reset role;
