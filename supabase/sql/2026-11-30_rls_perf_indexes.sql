-- Audit 2026-11-30 M1: database performance at scale. Idempotent; run whole in the SQL editor.
--
-- 1. RLS: 34 policies called auth.uid() once per ROW. Wrapped as (select auth.uid()), Postgres
--    evaluates it once per QUERY (an InitPlan) — what Supabase's Performance Advisor asks for
--    (auth_rls_initplan). The policies are rewritten from their live definitions, so roles,
--    commands and logic stay exactly as they are; only bare auth.uid() calls change, and
--    already-wrapped calls are skipped (so a re-run changes nothing).
-- 2. Indexes on 6 foreign keys that had none (unindexed_foreign_keys). watchlist_items(show_id)
--    is filtered per show by the recs/TVmaze candidate jobs; all six are scanned in full when
--    a show is deleted (merges).

do $$
declare
  r record;
  v_qual text;
  v_check text;
  v_sql text;
begin
  for r in
    select tablename, policyname, qual, with_check
      from pg_policies
     where schemaname = 'public'
       and (coalesce(qual, '') ~ '(?<!SELECT )auth\.uid\(\)'
            or coalesce(with_check, '') ~ '(?<!SELECT )auth\.uid\(\)')
  loop
    v_qual  := regexp_replace(r.qual,       '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
    v_check := regexp_replace(r.with_check, '(?<!SELECT )auth\.uid\(\)', '(select auth.uid())', 'g');
    v_sql := format('alter policy %I on public.%I', r.policyname, r.tablename);
    if v_qual is not null then v_sql := v_sql || format(' using (%s)', v_qual); end if;
    if v_check is not null then v_sql := v_sql || format(' with check (%s)', v_check); end if;
    execute v_sql;
  end loop;
end $$;

create index if not exists watchlist_items_show_id_idx      on public.watchlist_items (show_id);
create index if not exists favorites_show_id_idx            on public.favorites (show_id);
create index if not exists user_completed_shows_show_id_idx on public.user_completed_shows (show_id);
create index if not exists activities_show_id_idx           on public.activities (show_id);
create index if not exists activities_episode_id_idx        on public.activities (episode_id);
create index if not exists tmdb_trending_show_id_idx        on public.tmdb_trending (show_id);

select json_build_object(
  'policies_with_bare_auth_uid', (select count(*) from pg_policies where schemaname = 'public'
       and (coalesce(qual, '') ~ '(?<!SELECT )auth\.uid\(\)' or coalesce(with_check, '') ~ '(?<!SELECT )auth\.uid\(\)')),
  'policies_with_wrapped_auth_uid', (select count(*) from pg_policies where schemaname = 'public'
       and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'SELECT auth\.uid\(\)'),
  'fks_without_index', (select count(*) from pg_constraint c
       where c.contype = 'f' and c.connamespace = 'public'::regnamespace
         and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and (i.indkey::int2[])[0] = c.conkey[1]))
) as rls_perf;
