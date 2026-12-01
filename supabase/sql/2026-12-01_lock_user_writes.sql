-- Audit 2026-11-30 M5: users could forge their own stats and feed events. Idempotent; run whole
-- in the SQL editor.
--
-- 1. profiles: the UPDATE policy covers every column, so a user could set stat_episodes /
--    stat_minutes / ... to anything (fake "Cyborg Status"; follow suggestions sort by
--    stat_episodes). Now users may update only the columns the app edits: username,
--    display_name, avatar_url, bio, notify_premieres. Stats are written by the stats triggers,
--    which run as the table owner and are unaffected.
-- 2. activities: an INSERT policy let users insert arbitrary feed cards about themselves
--    ("completed X"). Feed cards are created only by database triggers (SECURITY DEFINER), so the
--    policy and the grant go.
-- 3. user_completed_shows: the policy named "own completed shows" let everyone read every row.
--    Nothing reads other users' rows directly (public profiles get the count through
--    get_user_stats, SECURITY DEFINER), so it now matches its name.

-- 1 ------------------------------------------------------------------------------------
revoke insert, update, delete on public.profiles from anon, authenticated;
grant update (username, display_name, avatar_url, bio, notify_premieres) on public.profiles to authenticated;

-- 2 ------------------------------------------------------------------------------------
drop policy if exists "insert own activities" on public.activities;
revoke insert, update, delete on public.activities from anon, authenticated;

-- 3 ------------------------------------------------------------------------------------
drop policy if exists "own completed shows" on public.user_completed_shows;
create policy "own completed shows" on public.user_completed_shows
  for select using ((select auth.uid()) = user_id);
revoke insert, update, delete on public.user_completed_shows from anon, authenticated;

select json_build_object(
  'profiles_updatable_columns', (select string_agg(column_name, ',' order by column_name)
      from information_schema.column_privileges where table_schema = 'public' and table_name = 'profiles'
       and grantee = 'authenticated' and privilege_type = 'UPDATE'),
  'activities_insert_policy_left', exists (select 1 from pg_policies where tablename = 'activities' and cmd = 'INSERT'),
  'activities_writable_by_users', has_table_privilege('authenticated', 'public.activities', 'insert'),
  'completed_policy', (select qual from pg_policies where tablename = 'user_completed_shows')
) as lock_user_writes;
