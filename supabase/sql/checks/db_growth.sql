-- Read-only: what the database is made of and what drives its growth. One row of JSON.
-- bytes_per_row includes indexes and TOAST (long text), i.e. the real cost of one more row.
with t as (
  select c.relname as tbl,
         greatest(c.reltuples, 0)::bigint as est_rows,
         pg_total_relation_size(c.oid) as total_bytes,
         pg_indexes_size(c.oid) as index_bytes
    from pg_class c
   where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
)
select json_build_object(
  'db_size_mb', pg_database_size(current_database()) / 1048576,
  'public_schema_mb', (select sum(total_bytes) / 1048576 from t),
  'outside_public_mb', (pg_database_size(current_database()) - (select sum(total_bytes) from t)) / 1048576,
  'tables', (select json_agg(json_build_object(
                'table', tbl, 'rows', est_rows, 'mb', round(total_bytes / 1048576.0, 1),
                'index_mb', round(index_bytes / 1048576.0, 1),
                'bytes_per_row', case when est_rows > 0 then total_bytes / est_rows end)
              order by total_bytes desc)
               from t where total_bytes > 256 * 1024),
  'catalog', json_build_object(
     'tv_shows', (select count(*) from public.shows where type = 'tv'),
     'movies', (select count(*) from public.shows where type = 'movie'),
     'episodes', (select count(*) from public.episodes),
     'avg_episodes_per_tv_show', (select round(avg(n)) from (select count(*) n from public.episodes group by show_id) x),
     'recommendation_rows_per_title', (select round(count(*)::numeric / nullif(count(distinct source_show_id), 0)) from public.show_recommendations)),
  'per_user', json_build_object(
     'users', (select count(*) from public.profiles),
     'watch_rows_avg', (select round(avg(n)) from (select count(*) n from public.user_watch_history group by user_id) x),
     'watch_rows_max', (select max(n) from (select count(*) n from public.user_watch_history group by user_id) x),
     'library_rows_avg', (select round(avg(n)) from (select count(*) n from public.watchlist_items group by user_id) x),
     'activities_total', (select count(*) from public.activities)),
  'largest_outside_public', (select json_agg(json_build_object('table', n.nspname || '.' || c.relname,
                                'mb', round(pg_total_relation_size(c.oid) / 1048576.0, 1)) order by pg_total_relation_size(c.oid) desc)
                               from (select c.oid, c.relname, c.relnamespace from pg_class c
                                      join pg_namespace n on n.oid = c.relnamespace
                                     where c.relkind = 'r' and n.nspname not in ('public', 'pg_catalog', 'information_schema')
                                     order by pg_total_relation_size(c.oid) desc limit 6) c
                               join pg_namespace n on n.oid = c.relnamespace)
) as db_growth;
