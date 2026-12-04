-- Read-only: which indexes in public are used, how big they are, and which duplicate another.
-- One row of JSON. `scans` counts index scans since stats were last reset (`stats_since`): an
-- index with 0 scans over several weeks is a candidate to drop. Indexes that back a primary key
-- or unique constraint are never candidates (they enforce correctness), even with 0 scans.
-- `duplicate_of`: another index on the same table with the same columns and predicate; the
-- non-unique one is pure overhead (slower writes, more disk) and can go.
with ix as (
  select i.indexrelid, i.indrelid, c.relname as idx, t.relname as tbl,
         pg_relation_size(i.indexrelid) as bytes,
         coalesce(s.idx_scan, 0) as scans,
         i.indisunique or i.indisprimary as is_unique,
         exists (select 1 from pg_constraint k where k.conindid = i.indexrelid) as backs_constraint,
         i.indkey::text as cols, coalesce(pg_get_expr(i.indexprs, i.indrelid), '') as exprs,
         coalesce(pg_get_expr(i.indpred, i.indrelid), '') as pred
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
    join pg_class t on t.oid = i.indrelid
    left join pg_stat_user_indexes s on s.indexrelid = i.indexrelid
   where t.relnamespace = 'public'::regnamespace
)
select json_build_object(
  'stats_since', (select stats_reset from pg_stat_database where datname = current_database()),
  'index_mb_total', round((select sum(bytes) from ix) / 1048576.0, 1),
  'duplicates', (select json_agg(json_build_object('table', a.tbl, 'index', a.idx, 'mb', round(a.bytes / 1048576.0, 1),
                                  'duplicate_of', b.idx, 'scans', a.scans) order by a.bytes desc)
                   from ix a join ix b on a.indrelid = b.indrelid and a.indexrelid <> b.indexrelid
                    and a.cols = b.cols and a.exprs = b.exprs and a.pred = b.pred
                  where not a.is_unique and not a.backs_constraint
                    and (b.is_unique or b.backs_constraint or b.indexrelid < a.indexrelid)),
  'unused_candidates', (select json_agg(json_build_object('table', tbl, 'index', idx, 'mb', round(bytes / 1048576.0, 1),
                                         'definition', pg_get_indexdef(indexrelid)) order by bytes desc)
                          from ix where scans = 0 and not is_unique and not backs_constraint),
  'largest', (select json_agg(x) from (select json_build_object('table', tbl, 'index', idx, 'mb', round(bytes / 1048576.0, 1),
                                          'scans', scans, 'unique', is_unique) x
                                         from ix order by bytes desc limit 15) y)
) as index_usage;
