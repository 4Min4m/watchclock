-- One-tap "watched" on Browse cards, with an exact Undo.
-- mark_title_watched(show): a movie gets one watch; a TV show gets every aired regular episode the
-- caller hasn't logged yet (specials are left out, as in the completion rule). A show that is over
-- becomes 'completed'; one still running stays 'watching', so new episodes appear in Up Next.
-- undo_title_watched(...): removes only the rows that tap added, puts the library entry back as it
-- was, and takes the activity out of followers' feeds (clients can't delete activities, hence
-- SECURITY DEFINER; both functions only ever touch the caller's own rows).
-- Idempotent; run whole in the SQL editor.

create or replace function public.mark_title_watched(p_show_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_type text;
  v_status text;
  v_previous text;
  v_count int := 0;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(type, 'tv'), status into v_type, v_status from shows where id = p_show_id;
  if not found then
    raise exception 'Title not found' using errcode = 'no_data_found';
  end if;
  -- Two quick taps must not log everything twice.
  perform pg_advisory_xact_lock(hashtextextended('mark_title_watched:' || me::text, 0));
  select status::text into v_previous from watchlist_items where user_id = me and show_id = p_show_id;

  if v_type = 'movie' then
    insert into user_movie_watches (user_id, show_id, watched_at, source)
    select me, p_show_id, now(), 'manual'
     where not exists (select 1 from user_movie_watches where user_id = me and show_id = p_show_id);
    get diagnostics v_count = row_count;
  else
    insert into user_watch_history (user_id, episode_id, watched_at, source)
    select me, e.id, now(), 'bulk_show'
      from episodes e
     where e.show_id = p_show_id and e.season_number > 0
       and (e.air_date is null or e.air_date <= current_date)
       and not exists (select 1 from user_watch_history h where h.user_id = me and h.episode_id = e.id);
    get diagnostics v_count = row_count;
    if v_count > 0 and show_is_over(v_status) then
      update watchlist_items set status = 'completed' where user_id = me and show_id = p_show_id;
    end if;
  end if;

  -- marked_at identifies the rows for Undo: every row above has watched_at = now().
  return jsonb_build_object('type', v_type, 'count', v_count, 'marked_at', now(), 'previous_status', v_previous);
end $$;

create or replace function public.undo_title_watched(p_show_id bigint, p_marked_at timestamptz, p_previous_status text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_movies int;
  v_episodes int;
begin
  if me is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  delete from user_movie_watches
   where user_id = me and show_id = p_show_id and watched_at = p_marked_at and source = 'manual';
  get diagnostics v_movies = row_count;
  delete from user_watch_history h using episodes e
   where e.id = h.episode_id and e.show_id = p_show_id
     and h.user_id = me and h.watched_at = p_marked_at and h.source = 'bulk_show';
  get diagnostics v_episodes = row_count;
  if v_movies + v_episodes = 0 then return 0; end if;

  if p_previous_status is null then
    delete from watchlist_items where user_id = me and show_id = p_show_id;
  else
    update watchlist_items set status = p_previous_status::watchlist_status where user_id = me and show_id = p_show_id;
  end if;

  delete from activities
   where actor_id = me and show_id = p_show_id
     and ((kind in ('watched_episode', 'watched_movie') and created_at = p_marked_at)
       or (kind = 'completed_show' and created_at >= p_marked_at and created_at < p_marked_at + interval '1 minute'));
  return v_movies + v_episodes;
end $$;

revoke all on function public.mark_title_watched(bigint) from public, anon;
revoke all on function public.undo_title_watched(bigint, timestamptz, text) from public, anon;
grant execute on function public.mark_title_watched(bigint) to authenticated;
grant execute on function public.undo_title_watched(bigint, timestamptz, text) to authenticated;
