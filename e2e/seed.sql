-- Smoke-test catalog: one fully aired TV show (Browse, show page, library), as enrichment
-- would have left it. The import test brings its own show (TVDB 999002), created by the importer.
insert into public.shows (name, type, tmdb_id, tvdb_id, status, needs_enrichment, poster_path,
                          overview, first_air_date, genres)
values ('Smoke Test Show', 'tv', 999001, 999001, 'Ended', false, '/smoke.jpg',
        'A show that exists only in the smoke tests.', date '2020-01-01', '{Drama}')
on conflict do nothing;
insert into public.seasons (show_id, season_number, name)
select id, 1, 'Season 1' from public.shows where tmdb_id = 999001 and type = 'tv'
on conflict do nothing;
insert into public.episodes (show_id, season_id, season_number, episode_number, name, air_date, runtime_min)
select s.show_id, s.id, 1, e, 'Episode ' || e, date '2020-01-01' + 7 * e, 30
  from public.seasons s
  join public.shows sh on sh.id = s.show_id
 cross join generate_series(1, 3) e
 where sh.tmdb_id = 999001 and s.season_number = 1
on conflict do nothing;
