-- "Report a problem": messages from users to the admins. Idempotent; run whole in the SQL editor.
--
--   * app_feedback: one row per message. Signed-in users can only write their own, and only the text,
--     the page and the browser (column grants); nobody can read the table through the API.
--     Separate from content_reports, which is about other people's comments and profiles.
--   * At most 5 messages per user per hour (same trigger as the other user writes).
--   * admin_list_feedback / admin_resolve_feedback: the inbox in /admin -> Moderation.
--   * export_my_data(): also returns the caller's own messages. Otherwise unchanged.
-- Deleting an account deletes its messages.

create table if not exists public.app_feedback (
  id          bigint generated always as identity primary key,
  user_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  message     text not null check (char_length(btrim(message)) >= 1 and char_length(message) <= 2000),
  page        text check (char_length(page) <= 300),
  user_agent  text check (char_length(user_agent) <= 400),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null
);
create index if not exists app_feedback_open_idx on public.app_feedback (created_at desc) where resolved_at is null;
create index if not exists app_feedback_user_idx on public.app_feedback (user_id);
create index if not exists app_feedback_resolved_by_idx on public.app_feedback (resolved_by);

alter table public.app_feedback enable row level security;
drop policy if exists "own feedback insert" on public.app_feedback;
create policy "own feedback insert" on public.app_feedback for insert
  with check ((select auth.uid()) = user_id);
revoke all on public.app_feedback from public, anon, authenticated;
grant insert (message, page, user_agent) on public.app_feedback to authenticated;
grant all on public.app_feedback to service_role;

drop trigger if exists trg_write_limit on public.app_feedback;
create trigger trg_write_limit before insert on public.app_feedback
  for each row execute function public.enforce_user_write_limit('5', '3600');

-- Newest first. "open" is the real number of open messages, even when the list is cut at p_limit.
create or replace function public.admin_list_feedback(p_resolved boolean default false, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_platform_admin() then
    raise exception 'admins only' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'open', (select count(*) from app_feedback where resolved_at is null),
    'items', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.created_at desc, t.id desc)
        from (select m.id, m.message, m.page, m.user_agent, m.created_at, m.resolved_at, p.username
                from app_feedback m join profiles p on p.id = m.user_id
               where (m.resolved_at is not null) = coalesce(p_resolved, false)
               order by m.created_at desc, m.id desc
               limit greatest(1, least(coalesce(p_limit, 100), 500))) t), '[]'::jsonb));
end $$;

-- p_resolved true = done, false = back to the inbox. Returns false if the message no longer exists.
create or replace function public.admin_resolve_feedback(p_id bigint, p_resolved boolean)
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if not is_platform_admin() then
    raise exception 'admins only' using errcode = 'insufficient_privilege';
  end if;
  update app_feedback
     set resolved_at = case when p_resolved then now() end,
         resolved_by = case when p_resolved then auth.uid() end
   where id = p_id;
  return found;
end $$;

revoke all on function public.admin_list_feedback(boolean, integer) from public, anon;
revoke all on function public.admin_resolve_feedback(bigint, boolean) from public, anon;
grant execute on function public.admin_list_feedback(boolean, integer) to authenticated, service_role;
grant execute on function public.admin_resolve_feedback(bigint, boolean) to authenticated, service_role;

create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare me uuid := auth.uid();
begin
  if me is null then
    raise exception 'sign in to export your data' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'format', 'watchclock-export-v1',
    'exported_at', now(),
    'profile', (select to_jsonb(p) - 'id' from profiles p where p.id = me),
    'watch_history', coalesce((select jsonb_agg(jsonb_build_object(
        'show', s.name, 'season', e.season_number, 'episode', e.episode_number, 'episode_name', e.name,
        'watched_at', h.watched_at, 'source', h.source) order by h.watched_at, h.id)
      from user_watch_history h join episodes e on e.id = h.episode_id join shows s on s.id = e.show_id
     where h.user_id = me), '[]'::jsonb),
    'movie_watches', coalesce((select jsonb_agg(jsonb_build_object(
        'movie', s.name, 'watched_at', w.watched_at, 'source', w.source) order by w.watched_at, w.id)
      from user_movie_watches w join shows s on s.id = w.show_id where w.user_id = me), '[]'::jsonb),
    'library', coalesce((select jsonb_agg(jsonb_build_object(
        'title', s.name, 'type', s.type, 'status', w.status, 'added_at', w.added_at) order by w.added_at)
      from watchlist_items w join shows s on s.id = w.show_id where w.user_id = me), '[]'::jsonb),
    'completed_shows', coalesce((select jsonb_agg(s.name order by s.name)
      from user_completed_shows c join shows s on s.id = c.show_id where c.user_id = me), '[]'::jsonb),
    'ratings', coalesce((select jsonb_agg(jsonb_build_object(
        'title', s.name, 'season', e.season_number, 'episode', e.episode_number,
        'rating', r.rating, 'rated_at', r.rated_at) order by r.rated_at)
      from ratings r join shows s on s.id = r.show_id left join episodes e on e.id = r.episode_id
     where r.user_id = me), '[]'::jsonb),
    'favorites', coalesce((select jsonb_agg(jsonb_build_object('title', s.name, 'position', f.position) order by f.position)
      from favorites f join shows s on s.id = f.show_id where f.user_id = me), '[]'::jsonb),
    'following', coalesce((select jsonb_agg(jsonb_build_object('username', p.username, 'since', f.created_at) order by f.created_at)
      from follows f join profiles p on p.id = f.following_id where f.follower_id = me), '[]'::jsonb),
    'followers', coalesce((select jsonb_agg(jsonb_build_object('username', p.username, 'since', f.created_at) order by f.created_at)
      from follows f join profiles p on p.id = f.follower_id where f.following_id = me), '[]'::jsonb),
    'episode_comments', coalesce((select jsonb_agg(jsonb_build_object(
        'show', s.name, 'season', e.season_number, 'episode', e.episode_number,
        'content', c.content, 'created_at', c.created_at, 'deleted_at', c.deleted_at) order by c.created_at)
      from episode_comments c join episodes e on e.id = c.episode_id join shows s on s.id = e.show_id
     where c.user_id = me), '[]'::jsonb),
    'activity_comments', coalesce((select jsonb_agg(jsonb_build_object(
        'content', c.content, 'created_at', c.created_at, 'deleted_at', c.deleted_at) order by c.created_at)
      from activity_comments c where c.user_id = me), '[]'::jsonb),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object(
        'show', s.name, 'season', e.season_number, 'episode', e.episode_number, 'reaction', x.reaction,
        'created_at', x.created_at) order by x.created_at)
      from episode_reactions x join episodes e on e.id = x.episode_id join shows s on s.id = e.show_id
     where x.user_id = me), '[]'::jsonb),
    'character_votes', coalesce((select jsonb_agg(jsonb_build_object(
        'show', s.name, 'season', e.season_number, 'episode', e.episode_number, 'character', v.character_name,
        'created_at', v.created_at) order by v.created_at)
      from character_votes v join episodes e on e.id = v.episode_id join shows s on s.id = e.show_id
     where v.user_id = me), '[]'::jsonb),
    'feed_activity', coalesce((select jsonb_agg(jsonb_build_object(
        'kind', a.kind, 'title', s.name, 'created_at', a.created_at) order by a.created_at)
      from activities a left join shows s on s.id = a.show_id where a.actor_id = me), '[]'::jsonb),
    'imports', coalesce((select jsonb_agg(jsonb_build_object(
        'file', j.file_name, 'status', j.status, 'rows_parsed', j.rows_parsed, 'watches_imported', j.watches_imported,
        'rows_failed', j.rows_failed, 'created_at', j.created_at) order by j.created_at)
      from import_jobs j where j.user_id = me), '[]'::jsonb),
    'premiere_emails_sent', coalesce((select jsonb_agg(jsonb_build_object('show', s.name, 'season', e.season_number,
        'episode', e.episode_number, 'sent_at', n.sent_at) order by n.sent_at)
      from premiere_notifications_sent n join episodes e on e.id = n.episode_id join shows s on s.id = e.show_id
     where n.user_id = me), '[]'::jsonb),
    'problem_reports', coalesce((select jsonb_agg(jsonb_build_object(
        'message', m.message, 'page', m.page, 'browser', m.user_agent, 'sent_at', m.created_at) order by m.created_at)
      from app_feedback m where m.user_id = me), '[]'::jsonb)
  );
end $$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

select json_build_object(
  'table_ready', to_regclass('public.app_feedback') is not null,
  'rls_on', (select relrowsecurity from pg_class where oid = 'public.app_feedback'::regclass),
  'users_can_send', has_column_privilege('authenticated', 'public.app_feedback', 'message', 'insert'),
  'users_can_read', has_table_privilege('authenticated', 'public.app_feedback', 'select'),
  'signed_out_can_send', has_any_column_privilege('anon', 'public.app_feedback', 'insert'),
  'admins', (select count(*) from public.platform_admins)
) as user_feedback;
