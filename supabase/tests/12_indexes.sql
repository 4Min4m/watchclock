-- No index in public duplicates another (same table, columns, expressions and predicate).
-- 2026-12-04_drop_duplicate_indexes.sql; checks/index_usage.sql reports the same thing in production.
set client_min_messages = warning;
select test.eq((select string_agg(a.indexrelid::regclass::text || ' = ' || b.indexrelid::regclass::text, ', ')
                  from pg_index a
                  join pg_index b on a.indrelid = b.indrelid and a.indexrelid <> b.indexrelid
                   and a.indkey::text = b.indkey::text
                   and coalesce(pg_get_expr(a.indexprs, a.indrelid), '') = coalesce(pg_get_expr(b.indexprs, b.indrelid), '')
                   and coalesce(pg_get_expr(a.indpred, a.indrelid), '') = coalesce(pg_get_expr(b.indpred, b.indrelid), '')
                 where a.indrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)
                   and not a.indisunique and (b.indisunique or b.indexrelid < a.indexrelid)),
               null, 'duplicate indexes');
