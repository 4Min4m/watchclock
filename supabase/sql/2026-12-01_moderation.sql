-- Audit 2026-11-30 M6 (moderation) + M7 (abuse limits). Idempotent; run whole in the SQL editor.
--
-- M6
--   * user_blocks: you no longer see a blocked user's comments or feed cards; follows between you
--     are removed both ways; they can't follow you or comment on your feed cards.
--   * content_reports: report a comment (episode or feed) or a profile.
--   * user_suspensions: a suspended user can't comment, follow or edit their profile.
--   * Admin RPCs (platform_admins only): report queue, remove content / dismiss, suspend.
--   * Comments on a feed card are visible only to people who can see the card
--     (get_activity_comments now runs with the caller's rights, so RLS decides).
--   * Profiles: display_name at most 50 characters; avatar_url only a built-in preset or a Google
--     profile picture (was: any http URL — tracking pixels, offensive images). Existing values
--     that don't fit are cleared, so nobody is locked out of saving their profile.
-- M7
--   * enforce_user_write_limit(): per-user insert rate limits on ratings, reactions, character
--     votes, favorites, library, reports and blocks (comments and follows already had their own).
--     Inserts without a signed-in user (imports, service role, SQL editor) and writes made by other
--     triggers (e.g. marking an episode watched adds the show to the library) are not limited.
--   * rate_limit_hits purged hourly.

-- ---------------------------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER: policies need to see rows the caller's RLS hides)
create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists user_blocks_blocked_idx on public.user_blocks (blocked_id);

create table if not exists public.user_suspensions (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  reason       text check (reason is null or char_length(reason) <= 500),
  suspended_by uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists user_suspensions_by_idx on public.user_suspensions (suspended_by);

create or replace function public.is_blocked_by(p_blocker uuid, p_blocked uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_blocks where blocker_id = p_blocker and blocked_id = p_blocked)
$$;
create or replace function public.is_suspended(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from user_suspensions where user_id = p_user)
$$;
revoke all on function public.is_blocked_by(uuid, uuid) from public, anon;
revoke all on function public.is_suspended(uuid) from public, anon;
grant execute on function public.is_blocked_by(uuid, uuid) to authenticated, service_role;
grant execute on function public.is_suspended(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Blocks
alter table public.user_blocks enable row level security;
drop policy if exists "own blocks select" on public.user_blocks;
drop policy if exists "own blocks insert" on public.user_blocks;
drop policy if exists "own blocks delete" on public.user_blocks;
create policy "own blocks select" on public.user_blocks for select using ((select auth.uid()) = blocker_id);
create policy "own blocks insert" on public.user_blocks for insert with check ((select auth.uid()) = blocker_id);
create policy "own blocks delete" on public.user_blocks for delete using ((select auth.uid()) = blocker_id);
-- anon needs SELECT because the comment/feed read policies below consult this table for every
-- viewer; RLS returns no rows to a signed-out visitor (blocker_id = auth.uid() is never true).
revoke all on public.user_blocks from anon;
grant select on public.user_blocks to anon;
grant select, insert, delete on public.user_blocks to authenticated;

-- Blocking removes follows in both directions.
create or replace function public.blocks_drop_follows() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from follows
   where (follower_id = new.blocker_id and following_id = new.blocked_id)
      or (follower_id = new.blocked_id and following_id = new.blocker_id);
  return null;
end $$;
revoke all on function public.blocks_drop_follows() from public, anon, authenticated;
drop trigger if exists trg_blocks_drop_follows on public.user_blocks;
create trigger trg_blocks_drop_follows after insert on public.user_blocks
  for each row execute function public.blocks_drop_follows();

-- What a blocker no longer sees: the blocked user's comments and feed cards.
drop policy if exists "comments readable by all" on public.episode_comments;
create policy "comments readable by all" on public.episode_comments for select
  using (not exists (select 1 from public.user_blocks b
                      where b.blocker_id = (select auth.uid()) and b.blocked_id = episode_comments.user_id));

drop policy if exists "activities visible to followers" on public.activities;
create policy "activities visible to followers" on public.activities for select
  using (((actor_id = (select auth.uid())) or is_global or (target_user = (select auth.uid()))
          or exists (select 1 from public.follows f
                      where f.follower_id = (select auth.uid()) and f.following_id = activities.actor_id))
         and not exists (select 1 from public.user_blocks b
                          where b.blocker_id = (select auth.uid()) and b.blocked_id = activities.actor_id));

-- Feed-card comments: visible only with the card itself (activities RLS applies inside the
-- policy), and never from someone you blocked.
drop policy if exists "activity comments readable" on public.activity_comments;
create policy "activity comments readable" on public.activity_comments for select
  using (exists (select 1 from public.activities a where a.id = activity_comments.activity_id)
         and not exists (select 1 from public.user_blocks b
                          where b.blocker_id = (select auth.uid()) and b.blocked_id = activity_comments.user_id));
alter function public.get_activity_comments(bigint) security invoker;

-- ---------------------------------------------------------------------------------------------
-- Suspension + blocks on writes
drop policy if exists "own comments insert" on public.episode_comments;
create policy "own comments insert" on public.episode_comments for insert
  with check ((select auth.uid()) = user_id and not public.is_suspended((select auth.uid())));

drop policy if exists "insert own activity comment" on public.activity_comments;
create policy "insert own activity comment" on public.activity_comments for insert
  with check ((select auth.uid()) = user_id and not public.is_suspended((select auth.uid()))
              and exists (select 1 from public.activities a where a.id = activity_comments.activity_id
                             and not public.is_blocked_by(a.actor_id, (select auth.uid()))));

drop policy if exists "insert own follows" on public.follows;
create policy "insert own follows" on public.follows for insert
  with check ((select auth.uid()) = follower_id and not public.is_suspended((select auth.uid()))
              and not public.is_blocked_by(following_id, (select auth.uid())));

drop policy if exists "users update own profile" on public.profiles;
create policy "users update own profile" on public.profiles for update
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id and not public.is_suspended((select auth.uid())));

alter table public.user_suspensions enable row level security;  -- no policies: admin RPCs only
revoke all on public.user_suspensions from anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Profile field limits (existing values that don't fit are cleared first)
update public.profiles set display_name = left(display_name, 50) where char_length(display_name) > 50;
update public.profiles set avatar_url = null
 where avatar_url is not null
   and not (avatar_url like 'preset:%' or avatar_url ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/');
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_display_name_len_chk') then
    alter table public.profiles add constraint profiles_display_name_len_chk
      check (display_name is null or char_length(display_name) <= 50);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_avatar_url_chk') then
    alter table public.profiles add constraint profiles_avatar_url_chk
      check (avatar_url is null or avatar_url like 'preset:%'
             or avatar_url ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/');
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Reports
create table if not exists public.content_reports (
  id          bigint generated always as identity primary key,
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('episode_comment', 'activity_comment', 'profile')),
  target_id   text not null check (char_length(target_id) between 1 and 64),
  reason      text not null check (reason in ('spam', 'harassment', 'hate', 'sexual', 'spoilers', 'other')),
  details     text check (details is null or char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'removed', 'dismissed')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null,
  unique (reporter_id, target_type, target_id)
);
create index if not exists content_reports_open_idx on public.content_reports (status, created_at);
create index if not exists content_reports_target_idx on public.content_reports (target_type, target_id);
create index if not exists content_reports_resolved_by_idx on public.content_reports (resolved_by);
alter table public.content_reports enable row level security;
drop policy if exists "own reports insert" on public.content_reports;
drop policy if exists "own reports select" on public.content_reports;
create policy "own reports insert" on public.content_reports for insert
  with check ((select auth.uid()) = reporter_id and status = 'open' and resolved_at is null and resolved_by is null);
create policy "own reports select" on public.content_reports for select using ((select auth.uid()) = reporter_id);
revoke all on public.content_reports from anon;
grant select, insert on public.content_reports to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Admin RPCs (callers must be in platform_admins)
create or replace function public.admin_list_reports(p_status text default 'open', p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then
    raise exception 'admins only' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.reports desc, t.last_reported desc)
      from (
        select r.target_type, r.target_id,
               count(*) reports,
               max(r.created_at) last_reported,
               jsonb_agg(jsonb_build_object('reason', r.reason, 'details', r.details,
                                            'reporter', rp.username, 'at', r.created_at) order by r.created_at) items,
               case r.target_type
                 when 'episode_comment' then (select jsonb_build_object('content', c.content, 'deleted', c.deleted_at is not null,
                                                'author', p.username, 'author_id', p.id, 'author_suspended', is_suspended(p.id))
                                                from episode_comments c join profiles p on p.id = c.user_id where c.id::text = r.target_id)
                 when 'activity_comment' then (select jsonb_build_object('content', c.content, 'deleted', c.deleted_at is not null,
                                                'author', p.username, 'author_id', p.id, 'author_suspended', is_suspended(p.id))
                                                from activity_comments c join profiles p on p.id = c.user_id where c.id::text = r.target_id)
                 when 'profile' then (select jsonb_build_object('content', concat_ws(' · ', p.display_name, p.bio), 'deleted', false,
                                                'author', p.username, 'author_id', p.id, 'author_suspended', is_suspended(p.id))
                                                from profiles p where p.id::text = r.target_id)
               end target
          from content_reports r join profiles rp on rp.id = r.reporter_id
         where r.status = coalesce(p_status, 'open')
         group by r.target_type, r.target_id
         order by count(*) desc, max(r.created_at) desc
         limit greatest(1, least(coalesce(p_limit, 100), 500))
      ) t), '[]'::jsonb);
end $$;

-- p_action: 'remove' (soft-delete the comment / clear the profile's name, bio, avatar) or 'dismiss'.
-- Resolves every open report on that target. Returns the number of reports resolved.
create or replace function public.admin_resolve_report(p_target_type text, p_target_id text, p_action text)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not is_platform_admin() then
    raise exception 'admins only' using errcode = 'insufficient_privilege';
  end if;
  if p_action not in ('remove', 'dismiss') then
    raise exception 'action must be remove or dismiss' using errcode = 'check_violation';
  end if;
  if p_action = 'remove' then
    if p_target_type = 'episode_comment' then
      update episode_comments set content = '', deleted_at = coalesce(deleted_at, now()) where id::text = p_target_id;
    elsif p_target_type = 'activity_comment' then
      update activity_comments set content = '[removed]', deleted_at = coalesce(deleted_at, now()) where id::text = p_target_id;
    elsif p_target_type = 'profile' then
      update profiles set display_name = null, bio = null, avatar_url = null where id::text = p_target_id;
    end if;
  end if;
  update content_reports
     set status = case p_action when 'remove' then 'removed' else 'dismissed' end,
         resolved_at = now(), resolved_by = auth.uid()
   where target_type = p_target_type and target_id = p_target_id and status = 'open';
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.admin_set_suspension(p_username text, p_suspended boolean, p_reason text default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if not is_platform_admin() then
    raise exception 'admins only' using errcode = 'insufficient_privilege';
  end if;
  select id into v_user from profiles where username = p_username::citext;
  if v_user is null then
    raise exception 'no user %', p_username using errcode = 'no_data_found';
  end if;
  if v_user = auth.uid() then
    raise exception 'you cannot suspend yourself' using errcode = 'check_violation';
  end if;
  if p_suspended then
    insert into user_suspensions (user_id, reason, suspended_by) values (v_user, p_reason, auth.uid())
    on conflict (user_id) do update set reason = excluded.reason, suspended_by = excluded.suspended_by, created_at = now();
  else
    delete from user_suspensions where user_id = v_user;
  end if;
  return p_suspended;
end $$;

revoke all on function public.admin_list_reports(text, integer) from public, anon;
revoke all on function public.admin_resolve_report(text, text, text) from public, anon;
revoke all on function public.admin_set_suspension(text, boolean, text) from public, anon;
grant execute on function public.admin_list_reports(text, integer) to authenticated, service_role;
grant execute on function public.admin_resolve_report(text, text, text) to authenticated, service_role;
grant execute on function public.admin_set_suspension(text, boolean, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- M7: per-user insert rate limits. Trigger arguments: max inserts, window in seconds.
create or replace function public.enforce_user_write_limit() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_max int := tg_argv[0]::int;
  v_window int := tg_argv[1]::int;
  v_bucket text := 'write:' || tg_table_name;
begin
  if v_user is null then return new; end if;  -- imports, service role, SQL editor
  -- Writes made by another trigger are the database's own (e.g. marking an episode watched adds
  -- the show to the library via watch_event_marks_watching) — only count the user's direct writes.
  if pg_trigger_depth() > 1 then return new; end if;
  if (select count(*) from rate_limit_hits
       where user_id = v_user and bucket = v_bucket
         and created_at > now() - make_interval(secs => v_window)) >= v_max then
    raise exception 'Rate limit: too many changes in a short time. Please slow down.'
      using errcode = 'check_violation';
  end if;
  insert into rate_limit_hits (user_id, bucket) values (v_user, v_bucket);
  return new;
end $$;
revoke all on function public.enforce_user_write_limit() from public, anon, authenticated;

drop trigger if exists trg_write_limit on public.ratings;
create trigger trg_write_limit before insert on public.ratings for each row execute function public.enforce_user_write_limit('30', '60');
drop trigger if exists trg_write_limit on public.episode_reactions;
create trigger trg_write_limit before insert on public.episode_reactions for each row execute function public.enforce_user_write_limit('60', '60');
drop trigger if exists trg_write_limit on public.character_votes;
create trigger trg_write_limit before insert on public.character_votes for each row execute function public.enforce_user_write_limit('30', '60');
drop trigger if exists trg_write_limit on public.favorites;
create trigger trg_write_limit before insert on public.favorites for each row execute function public.enforce_user_write_limit('30', '60');
drop trigger if exists trg_write_limit on public.watchlist_items;
create trigger trg_write_limit before insert on public.watchlist_items for each row execute function public.enforce_user_write_limit('120', '60');
drop trigger if exists trg_write_limit on public.content_reports;
create trigger trg_write_limit before insert on public.content_reports for each row execute function public.enforce_user_write_limit('20', '3600');
drop trigger if exists trg_write_limit on public.user_blocks;
create trigger trg_write_limit before insert on public.user_blocks for each row execute function public.enforce_user_write_limit('30', '3600');

-- Keep rate_limit_hits small: nothing needs hits older than a day.
select cron.schedule('rate-limit-hits-purge', '17 * * * *',
  $$delete from public.rate_limit_hits where created_at < now() - interval '1 day'$$);

select json_build_object(
  'tables', json_build_object('user_blocks', to_regclass('public.user_blocks') is not null,
                              'content_reports', to_regclass('public.content_reports') is not null,
                              'user_suspensions', to_regclass('public.user_suspensions') is not null),
  'get_activity_comments_invoker', (select not prosecdef from pg_proc where oid = 'public.get_activity_comments(bigint)'::regprocedure),
  'write_limit_triggers', (select count(*) from pg_trigger where tgname = 'trg_write_limit'),
  'avatars_cleared_or_invalid_left', (select count(*) from public.profiles where avatar_url is not null
        and not (avatar_url like 'preset:%' or avatar_url ~ '^https://[a-z0-9.-]+\.googleusercontent\.com/')),
  'admins', (select count(*) from public.platform_admins)
) as moderation;
