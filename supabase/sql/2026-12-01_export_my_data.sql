-- Audit 2026-11-30 H7 (GDPR access / portability): "Download my data" in Settings.
-- export_my_data() returns everything WatchClock holds about the CALLER as one JSON document
-- (one value, so PostgREST's 1,000-row cap does not apply). SECURITY DEFINER so it can include
-- rows RLS hides from clients (e.g. sent premiere emails), but every part is filtered to
-- auth.uid() explicitly and signed-out callers are refused. The email address comes from the
-- signed-in session in the browser, not from here. Idempotent; run whole in the SQL editor.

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
     where n.user_id = me), '[]'::jsonb)
  );
end $$;
revoke all on function public.export_my_data() from public, anon;
grant execute on function public.export_my_data() to authenticated;

select json_build_object(
  'anon_can_call', has_function_privilege('anon', 'public.export_my_data()', 'execute'),
  'authenticated_can_call', has_function_privilege('authenticated', 'public.export_my_data()', 'execute')
) as export_my_data;
