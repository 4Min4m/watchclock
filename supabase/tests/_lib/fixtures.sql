-- Shared fixtures for supabase/tests (loaded once into the template database).
-- 3 users, 40 TV shows (half Ended) x 3 seasons x 12 episodes + specials, 12 movies; catalog
-- inserted as postgres (as enrichment does); watch history goes through the real triggers.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'a@test'),
  ('00000000-0000-0000-0000-00000000000b', 'b@test'),
  ('00000000-0000-0000-0000-00000000000c', 'c@test');
insert into public.profiles (id, username) values
  ('00000000-0000-0000-0000-00000000000a', 'usera'),
  ('00000000-0000-0000-0000-00000000000b', 'userb'),
  ('00000000-0000-0000-0000-00000000000c', 'userc')
on conflict (id) do nothing;

-- 40 TV shows (half Ended), 3 seasons x 12 episodes + 2 specials; 12 movies.
insert into public.shows (id, name, type, tmdb_id, status, needs_enrichment, runtime_min)
overriding system value
select g, 'Show ' || g, 'tv', 100000 + g, case when g % 2 = 0 then 'Ended' else 'Returning Series' end, false, null
  from generate_series(1, 40) g;
insert into public.shows (id, name, type, tmdb_id, status, needs_enrichment, runtime_min)
overriding system value
select g, 'Movie ' || g, 'movie', 200000 + g, 'Released', false,
       case when g % 4 = 0 then null else 80 + g end
  from generate_series(101, 112) g;

insert into public.seasons (show_id, season_number)
select s, n from generate_series(1, 40) s, generate_series(0, 3) n;

insert into public.episodes (show_id, season_id, season_number, episode_number, runtime_min, air_date)
select se.show_id, se.id, se.season_number, e,
       case when (se.show_id + e) % 7 = 0 then null else 20 + ((se.show_id * 3 + e) % 40) end,
       case when se.season_number = 3 and se.show_id % 2 = 1 and e > 8 then current_date + 30
            else date '2020-01-01' + (se.show_id * 10 + se.season_number * 100 + e)::int end
  from public.seasons se,
       generate_series(1, 12) e
 where se.season_number > 0 or e <= 2;

insert into public.watchlist_items (user_id, show_id, status)
select u, s, 'watching'
  from (values ('00000000-0000-0000-0000-00000000000a'::uuid), ('00000000-0000-0000-0000-00000000000b'::uuid),
               ('00000000-0000-0000-0000-00000000000c'::uuid)) v(u),
       generate_series(1, 40) s;

-- Explicit ids above don't advance the identity sequence; new rows must not collide with them.
select setval(pg_get_serial_sequence('public.shows', 'id'), (select max(id) from public.shows));

-- History, one row per statement as the app does it (as the user, through RLS).
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare r record;
begin
  for r in select e.id, e.show_id from public.episodes e
            where e.air_date <= current_date and e.show_id <= 36 order by e.id loop
    insert into public.user_watch_history (user_id, episode_id, watched_at, source)
    values (auth.uid(), r.id, timestamptz '2024-01-01' + r.id * interval '1 hour', 'manual');
  end loop;
end $$;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$
declare r record;
begin
  for r in select e.id from public.episodes e
            where e.air_date <= current_date and e.show_id between 10 and 40 order by e.id loop
    insert into public.user_watch_history (user_id, episode_id, watched_at, source)
    values (auth.uid(), r.id, timestamptz '2024-06-01' + r.id * interval '1 hour', 'manual');
  end loop;
  for r in select id from public.shows where type = 'movie' and id <= 108 loop
    insert into public.user_movie_watches (user_id, show_id, watched_at, source)
    values (auth.uid(), r.id, timestamptz '2024-02-01' + r.id * interval '1 day', 'manual');
  end loop;
end $$;
reset role;

-- Shows fully watched by A or B at this point exercise completion too.
select 'fixture rows' as what,
       (select count(*) from public.user_watch_history) as history,
       (select count(*) from public.user_movie_watches) as movie_watches,
       (select count(*) from public.episodes) as episodes,
       (select count(*) from public.user_completed_shows) as completed;
