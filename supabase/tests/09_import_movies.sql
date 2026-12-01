-- Import movies (2026-12-01_import_movies.sql, audit H4): resolve by TV Time id / name (+year) among
-- movies only, else create the row as a movie; watches save on the first import; movie merges move
-- watches and keep stats exact; merges across types are refused.
set client_min_messages = warning;

insert into public.shows (id, name, type, tmdb_id, status, needs_enrichment, first_air_date) overriding system value values
  (700, 'Remake', 'movie', 700700, 'Released', false, date '2010-05-01');

set role service_role;
create temp table r1 as select * from public.resolve_import_movies(jsonb_build_array(
  jsonb_build_object('key', 'a', 'name', 'Brand New Film (2021)', 'tvtime_id', '9001'),
  jsonb_build_object('key', 'b', 'name', 'Movie 105', 'tvtime_id', null),
  jsonb_build_object('key', 'c', 'name', 'Remake (2010)', 'tvtime_id', '9002'),
  jsonb_build_object('key', 'd', 'name', 'Remake (2020)', 'tvtime_id', null),
  jsonb_build_object('key', 'e', 'name', 'Show 1', 'tvtime_id', null),
  jsonb_build_object('key', 'f', 'name', '', 'tvtime_id', '9003')));
reset role;

\echo '== resolution'
select test.eq((select count(*) from r1), 5::bigint, 'blank names are ignored');
select test.eq((select created from r1 where key = 'a'), true, 'unknown title -> created');
select test.eq((select type from public.shows where id = (select show_id from r1 where key = 'a')), 'movie', 'created as a movie');
select test.eq((select needs_enrichment from public.shows where id = (select show_id from r1 where key = 'a')), true, 'queued for enrichment');
select test.eq((select show_id from r1 where key = 'b'), 105::bigint, 'existing movie matched by name');
select test.eq((select show_id from r1 where key = 'c'), 700::bigint, 'name + year within a year');
select test.ok((select show_id from r1 where key = 'd') <> 700, 'a different year is a different movie');
select test.ok((select show_id from r1 where key = 'e') <> 1, 'never matched to a TV series of the same name');
select test.eq((select show_id from public.movie_external_ids where external_id = '9002'), 700::bigint, 'TV Time id recorded');

set role service_role;
select test.eq((select show_id from public.resolve_import_movies(
                  '[{"key":"x","name":"Renamed Elsewhere","tvtime_id":"9001"}]'::jsonb)),
               (select show_id from r1 where key = 'a'), 'TV Time id wins over the name on a re-import');
select test.eq((select created from public.resolve_import_movies('[{"key":"x","name":"Brand New Film (2021)","tvtime_id":"9001"}]'::jsonb)),
               false, 're-import creates nothing');
reset role;

\echo '== watches save on the first import (as import-tvtime writes them)'
set role service_role;
insert into public.user_movie_watches (user_id, show_id, watched_at, source)
select '00000000-0000-0000-0000-00000000000c', show_id, timestamptz '2024-05-01', 'tvtime_import' from r1 where key in ('a', 'd');
reset role;
select test.no_drift('movie import');
select test.eq((select stat_movies from public.profiles where id = '00000000-0000-0000-0000-00000000000c')::bigint, 2::bigint, 'two movies counted');

\echo '== movie merge: watches move, same-time duplicates drop, ids follow, stats stay exact'
insert into public.shows (id, name, type, tmdb_id, status, needs_enrichment) overriding system value
  values (701, 'Movie 101 duplicate', 'movie', null, 'Released', false);
insert into public.movie_external_ids (source, external_id, show_id) values ('tvtime', '9101', 701);
set role service_role;
insert into public.user_movie_watches (user_id, show_id, watched_at, source)
select '00000000-0000-0000-0000-00000000000b'::uuid, 701, w.watched_at, 'tvtime_import'      -- same time as B's watch of 101
  from public.user_movie_watches w where w.user_id = '00000000-0000-0000-0000-00000000000b' and w.show_id = 101
union all select '00000000-0000-0000-0000-00000000000b'::uuid, 701, timestamptz '2025-01-01', 'tvtime_import'
union all select '00000000-0000-0000-0000-00000000000a'::uuid, 701, timestamptz '2025-02-01', 'tvtime_import';
reset role;
select test.no_drift('before movie merge');
select test.eq((public.preview_show_merge(701, 101)->>'clean')::boolean, true, 'movie merge preview clean');
select test.eq((public.preview_show_merge(701, 101)->>'movie_watch_duplicates_to_drop')::int, 1, 'one duplicate reported');
select public.merge_duplicate_show(701, 101);
select test.ok(not exists (select 1 from public.shows where id = 701), 'duplicate deleted');
select test.eq((select count(*) from public.user_movie_watches where show_id = 101 and user_id = '00000000-0000-0000-0000-00000000000b'),
               2::bigint, 'B: original + moved rewatch, duplicate dropped');
select test.eq((select count(*) from public.user_movie_watches where show_id = 101 and user_id = '00000000-0000-0000-0000-00000000000a'),
               1::bigint, 'A: watch moved');
select test.eq((select show_id from public.movie_external_ids where external_id = '9101'), 101::bigint, 'TV Time id moved');
select test.no_drift('after movie merge');

\echo '== merges across types with user data are refused'
insert into public.shows (id, name, type, status, needs_enrichment) overriding system value
  values (702, 'Movie shell', 'movie', 'Released', false);
set role service_role;
insert into public.user_movie_watches (user_id, show_id, watched_at, source)
values ('00000000-0000-0000-0000-00000000000a', 702, timestamptz '2025-03-01', 'manual');
reset role;
select test.eq((public.preview_show_merge(702, 2)->>'clean')::boolean, false, 'movie -> series preview not clean');
select test.ok((public.preview_show_merge(702, 2)->'blockers')::text like '%type mismatch%', 'type mismatch blocker');
select test.fails('select public.merge_duplicate_show(702, 2)', '23514', 'movie -> series merge refused');
