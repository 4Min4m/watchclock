-- Read-only: where the database space goes (Free plan limit: 500 MB).
select json_build_object(
  'db_size_mb', pg_database_size(current_database()) / 1024 / 1024,
  'by_schema_mb', (select json_object_agg(nspname, mb) from (
      select n.nspname, sum(pg_total_relation_size(c.oid)) / 1024 / 1024 mb
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('r', 'm') group by 1 having sum(pg_total_relation_size(c.oid)) > 1024 * 1024
       order by 2 desc) t),
  'largest_relations_mb', (select json_object_agg(name, mb) from (
      select n.nspname || '.' || c.relname name, pg_total_relation_size(c.oid) / 1024 / 1024 mb
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('r', 'm') order by pg_total_relation_size(c.oid) desc limit 12) t),
  'cron_run_details', (select json_build_object('rows', count(*),
       'older_than_7d', count(*) filter (where start_time < now() - interval '7 days')) from cron.job_run_details)
) as db_size;
