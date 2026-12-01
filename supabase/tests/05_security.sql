-- Security guards (audit 2026-11-30): C1/H1 lockdowns, RLS invariants, default privileges.
-- The allowlists are deliberate: adding a function to them should be a reviewed decision.
set client_min_messages = warning;

\echo '== SECURITY DEFINER functions callable by signed-out users: only the public-page ones'
select test.eq(
  (select string_agg(p.proname, ',' order by p.proname) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.prorettype <> 'trigger'::regtype
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('get_activity_comments', 'get_follow_suggestions', 'get_followers', 'get_following',
                            'get_platform_telemetry', 'get_profile_by_username', 'get_trending_shows',
                            'get_user_favorites', 'get_user_stats', 'is_platform_admin', 'universal_search')),
  null::text, 'anon-callable SECURITY DEFINER functions outside the allowlist');

\echo '== SECURITY DEFINER functions all have a fixed search_path'
select test.eq((select string_agg(proname, ',') from pg_proc where pronamespace = 'public'::regnamespace and prosecdef
                  and not exists (select 1 from unnest(proconfig) c where c like 'search_path=%')), null::text,
               'definer functions without search_path');

\echo '== service-only functions'
select test.eq((select string_agg(f, ',') from unnest(array[
    'public.check_rate_limit(uuid,text,integer,integer)', 'public.recompute_user_stats(uuid)',
    'public.recompute_user_movie_stats(uuid)', 'public.expire_stale_import_jobs(integer)',
    'public.apply_tvmaze_airtimes(bigint,integer,jsonb)', 'public.tvmaze_candidates(integer)',
    'public.apply_tmdb_recommendations(bigint,jsonb)', 'public.claim_shows_for_enrichment(integer,integer)',
    'public.resolve_import_movies(jsonb)']) f
  where has_function_privilege('anon', f::regprocedure, 'execute')
     or has_function_privilege('authenticated', f::regprocedure, 'execute')), null::text,
  'service-only functions callable by anon/authenticated');

\echo '== C1: global posts are admin-only'
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000ad'), ('00000000-0000-0000-0000-000000000001') on conflict do nothing;
insert into public.profiles (id, username) values ('00000000-0000-0000-0000-0000000000ad', 'admin1'),
  ('00000000-0000-0000-0000-000000000001', 'watchclock') on conflict do nothing;
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');
set role anon;
select test.fails($$select public.post_global_message('spam')$$, '42501', 'anon global post');
reset role;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select test.fails($$select public.post_global_message('spam')$$, '42501', 'non-admin global post');
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
select test.ok(public.post_global_message('  Hello everyone  ') is not null, 'admin can post');
select test.fails($$select public.post_global_message('   ')$$, '23514', 'empty message');
select test.fails($$select public.post_global_message(repeat('x', 501))$$, '23514', '501 characters');
reset role;
select test.eq((select metadata->>'text' from public.activities where is_global order by id desc limit 1),
               'Hello everyone', 'message trimmed');

\echo '== H1: rate limits are service-only and cleanup is scoped to the caller'
insert into public.rate_limit_hits (user_id, bucket, created_at)
select '00000000-0000-0000-0000-00000000000a', 'import-tvtime', now() - interval '10 minutes' from generate_series(1, 3);
set role service_role;
select test.eq((select string_agg(public.check_rate_limit('00000000-0000-0000-0000-00000000000b', 'import-tvtime', 5, 3600)::text, ' ')
                  from generate_series(1, 6)), 'true true true true true false', '5 per hour');
select public.check_rate_limit('00000000-0000-0000-0000-00000000000b', 'x', 1, 1);
reset role;
select test.eq((select count(*) from public.rate_limit_hits where user_id = '00000000-0000-0000-0000-00000000000a'), 3::bigint,
               'a 1-second window does not delete other users'' hits');

\echo '== RLS invariants'
select test.eq((select string_agg(relname, ',') from pg_class where relnamespace = 'public'::regnamespace
                  and relkind = 'r' and not relrowsecurity), null::text, 'tables without RLS');
select test.eq((select string_agg(tablename || '.' || policyname, ',') from pg_policies where schemaname = 'public'
                  and cmd <> 'SELECT' and (qual = 'true' or with_check = 'true')), null::text, 'write policies using (true)');
select test.eq((select string_agg(tablename || '.' || policyname, ',') from pg_policies where schemaname = 'public'
                  and (coalesce(qual, '') || coalesce(with_check, '')) ~ '(?<!SELECT )auth\.uid\(\)'), null::text,
               'policies calling auth.uid() per row');
select test.eq((select string_agg(c.conrelid::regclass::text, ',') from pg_constraint c
                  where c.contype = 'f' and c.connamespace = 'public'::regnamespace
                    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and (i.indkey::int2[])[0] = c.conkey[1])),
               null::text, 'foreign keys without an index');

\echo '== users cannot write each other''s rows'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
create temp table w (n int);
with d as (delete from public.user_watch_history where user_id = '00000000-0000-0000-0000-00000000000b' returning 1)
insert into w select count(*) from d;
with u as (update public.profiles set bio = 'x' where id = '00000000-0000-0000-0000-00000000000b' returning 1)
insert into w select count(*) from u;
select test.eq((select sum(n) from w), 0::bigint, 'cross-user delete/update affected rows');
select test.fails($$insert into public.user_watch_history (user_id, episode_id, watched_at)
                    values ('00000000-0000-0000-0000-00000000000b', (select min(id) from public.episodes), now())$$,
                  '42501', 'insert as another user');
reset role;

\echo '== signed-out users: no table writes, no TRUNCATE for anyone'
select test.eq((select count(*) from information_schema.role_table_grants where table_schema = 'public'
                  and grantee = 'anon' and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')), 0::bigint,
               'anon write grants');
select test.eq((select count(*) from information_schema.role_table_grants where table_schema = 'public'
                  and grantee = 'authenticated' and privilege_type = 'TRUNCATE'), 0::bigint, 'authenticated TRUNCATE');

\echo '== every function in public pins its search_path (advisor: function_search_path_mutable; audit L2)'
select test.eq((select string_agg(p.oid::regprocedure::text, ', ' order by 1)
                  from pg_proc p
                 where p.pronamespace = 'public'::regnamespace
                   and p.prokind in ('f', 'p')
                   and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
                   -- functions owned by extensions (pg_trgm, citext) are the extension's business
                   and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass
                                     and d.objid = p.oid and d.deptype = 'e')),
               null, 'functions without a pinned search_path');

\echo '== default privileges: a new function or table is not exposed until granted'
create function public.zz_new_fn() returns int language sql as 'select 1';
create table public.zz_new_tbl (id int);
select test.ok(not has_function_privilege('anon', 'public.zz_new_fn()', 'execute')
               and not has_function_privilege('authenticated', 'public.zz_new_fn()', 'execute'), 'new function private');
select test.ok(not has_table_privilege('anon', 'public.zz_new_tbl', 'select'), 'new table hidden from anon');
