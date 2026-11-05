-- Movie mode for the Calendar.
--
-- get_movie_calendar(start, end): movies in the caller's library (any status
-- except dropped/archived) whose release date falls in the range, with whether
-- the caller has logged a watch. The date is TMDB's primary release date
-- (usually the first theatrical release), not a streaming date.
--
-- refuel_reenrichment: also re-queues movies that are unreleased (or released
-- in the last 30 days, or undated), so slipping release dates are picked up by
-- the existing weekly 'reenrichment-refuel-weekly' job. TV logic unchanged.

create or replace function public.get_movie_calendar(p_start date, p_end date)
returns table (show_id bigint, show_name text, slug text, poster_path text, release_date date,
               library_status public.watchlist_status, movie_status text, is_watched boolean)
language sql stable
set search_path = public
as $$
  select s.id, s.name, s.slug, s.poster_path, s.first_air_date, w.status, s.status,
         exists (select 1 from user_movie_watches m where m.show_id = s.id and m.user_id = auth.uid())
    from watchlist_items w
    join shows s on s.id = w.show_id
   where w.user_id = auth.uid()
     and w.status not in ('dropped', 'archived')
     and s.type = 'movie'
     and s.first_air_date between p_start and p_end
   order by s.first_air_date, s.name, s.id
   limit 500;
$$;

revoke all on function public.get_movie_calendar(date, date) from public, anon;
grant execute on function public.get_movie_calendar(date, date) to authenticated, service_role;

CREATE OR REPLACE FUNCTION "public"."refuel_reenrichment"("p_stale_days" integer DEFAULT 7, "p_limit" integer DEFAULT 500) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_count integer;
begin
  with due as (
    select id
      from public.shows
     where (
             -- TV: only shows that can gain new seasons.
             (type = 'tv' and (status is null or status = 'Continuing'))
             -- Movies: release date can still move (unreleased, just
             -- released, or not dated yet).
          or (type = 'movie' and (first_air_date is null or first_air_date >= current_date - 30))
           )
       -- Only rows that have SUCCEEDED before: retired never-matched shells
       -- (enriched_at IS NULL) stay retired, which is what makes resetting
       -- attempts below safe.
       and enriched_at is not null
       -- Not already queued (don't disturb an in-flight enrichment).
       and needs_enrichment = false
       -- Due for a check; first run anchors staleness to enriched_at.
       and coalesce(last_refresh_check, enriched_at)
             < now() - make_interval(days => p_stale_days)
     order by coalesce(last_refresh_check, enriched_at) asc, enriched_at asc
     limit greatest(1, p_limit)
  )
  update public.shows s
     set needs_enrichment = true,
         enrichment_attempts = 0,
         enrichment_error = null,
         last_refresh_check = now()
    from due
   where s.id = due.id;

  get diagnostics v_count = row_count;
  return v_count;
end $$;
