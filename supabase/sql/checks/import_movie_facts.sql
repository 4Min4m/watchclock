-- Read-only facts for the import movie gap (audit H4). Aggregates only: counts, file names,
-- column names and type values — no titles, no user ids.
select json_build_object(
  'jobs', (select json_object_agg(status, n) from (select status, count(*) n from public.import_jobs group by 1) t),
  'errors_by_file_and_reason', (select json_agg(json_build_object('file', f, 'reason', r, 'rows', n) order by n desc) from (
      select regexp_replace(coalesce(source_file, '?'), '^.*/', '') f, left(reason, 90) r, count(*) n
        from public.import_row_errors group by 1, 2 order by 3 desc limit 25) t),
  'columns_by_file', (select json_object_agg(f, cols) from (
      select f, array_agg(distinct k order by k) cols
        from (select regexp_replace(coalesce(source_file, '?'), '^.*/', '') f, jsonb_object_keys(raw_row) k
                from public.import_row_errors where jsonb_typeof(raw_row) = 'object') x
       group by f) t),
  'entity_type_values', (select json_object_agg(v, n) from (
      select coalesce(raw_row->>'entity_type', raw_row->>'type', '(none)') v, count(*) n
        from public.import_row_errors group by 1) t),
  'movies', json_build_object(
      'catalog_movies', (select count(*) from public.shows where type = 'movie'),
      'movie_rows_with_tvdb_id', (select count(*) from public.shows where type = 'movie' and tvdb_id is not null),
      'movie_watches_total', (select count(*) from public.user_movie_watches),
      'movie_watches_from_import', (select count(*) from public.user_movie_watches where source = 'tvtime_import'),
      'users_with_imported_movies', (select count(distinct user_id) from public.user_movie_watches where source = 'tvtime_import'))
) as import_movie_facts;
