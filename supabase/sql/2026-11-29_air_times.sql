-- Calendar in the viewer's local day (handoff 2026-11-03 §5).
--
-- TMDB has release DATES only (origin-country date, no time), so a US evening release is
-- shown a day early anywhere east of the US. This adds an exact release time per episode:
--   1. TVmaze: episodes.air_stamp, filled by enrich-shows ?mode=airtimes, ONLY when TVmaze
--      has a real airtime. (For streaming drops TVmaze leaves airtime empty and puts a
--      placeholder in airstamp, e.g. 12:00 UTC — never stored.)
--   2. Usual release time per streaming service (streaming_release_times), for services
--      TVmaze has no times for. Starts with Disney+ only.
-- get_calendar returns air_at (timestamptz, or null = date only) and the browser files the
-- episode under the viewer's local day. With neither source the calendar is unchanged.
--
-- Idempotent. Run whole in the SQL editor, before deploying enrich-shows.

alter table public.shows add column if not exists tvmaze_id integer;
alter table public.shows add column if not exists tvmaze_checked_at timestamptz;
alter table public.episodes add column if not exists air_stamp timestamptz;

-- ---------------------------------------------------------------------------
-- Usual release time of a streaming service, on the episode's listed (TMDB) date, in the
-- service's own time zone. `network` matches shows.networks entries case-insensitively.
create table if not exists public.streaming_release_times (
  network    text primary key,
  local_time time not null,
  time_zone  text not null check (now() at time zone time_zone is not null),
  note       text
);
alter table public.streaming_release_times enable row level security;
drop policy if exists "release times readable" on public.streaming_release_times;
create policy "release times readable" on public.streaming_release_times for select using (true);
revoke insert, update, delete, truncate on public.streaming_release_times from anon, authenticated;
grant select on public.streaming_release_times to anon, authenticated;

insert into public.streaming_release_times (network, local_time, time_zone, note)
values ('Disney+', '18:00', 'America/Los_Angeles',
        'New episodes at 6pm PT on the listed date (seen with VisionQuest, Nov 2026).')
on conflict (network) do update
  set local_time = excluded.local_time, time_zone = excluded.time_zone, note = excluded.note;

-- ---------------------------------------------------------------------------
-- Shows someone is watching with an episode in the next 30 days, not checked for 12 hours
-- (7 days when TVmaze had no match).
create or replace function public.tvmaze_candidates(p_limit integer default 25)
returns table (id bigint, tvmaze_id integer, imdb_id text, tvdb_id integer)
language sql stable
set search_path = public
as $$
  select s.id, s.tvmaze_id, nullif(btrim(s.imdb_id), ''), s.tvdb_id
    from shows s
   where s.type = 'tv'
     and (s.tvmaze_id is not null or nullif(btrim(s.imdb_id), '') is not null or s.tvdb_id is not null)
     and exists (select 1 from watchlist_items w where w.show_id = s.id and w.status = 'watching')
     and exists (select 1 from episodes e where e.show_id = s.id and e.season_number > 0
                   and e.air_date between current_date - 1 and current_date + 30)
     and (s.tvmaze_checked_at is null
          or s.tvmaze_checked_at < now() - case when s.tvmaze_id is null then interval '7 days'
                                                else interval '12 hours' end)
   order by s.tvmaze_checked_at nulls first, s.id
   limit greatest(1, least(coalesce(p_limit, 25), 50));
$$;

-- p_tvmaze_id: TVmaze show id, or null when TVmaze has no match (stamps checked_at only).
-- p_items: TVmaze episodes as [{"season":1,"number":2,"airdate":"2026-12-01","airtime":"20:00",
--          "airstamp":"2026-12-02T01:00:00+00:00"}]. An episode gets a stamp only when
--          airtime is set and TVmaze's date is within one day of TMDB's (guards against the
--          two sources numbering episodes differently). Returns the number of stamped episodes.
create or replace function public.apply_tvmaze_airtimes(p_show bigint, p_tvmaze_id integer, p_items jsonb)
returns integer
language plpgsql
set search_path = public
as $$
declare v_n integer := 0;
begin
  update shows set tvmaze_id = coalesce(p_tvmaze_id, tvmaze_id), tvmaze_checked_at = now()
   where id = p_show;
  if p_tvmaze_id is null then return 0; end if;

  with tv as (
    select (x->>'season')::int season, (x->>'number')::int number,
           (x->>'airdate')::date airdate,
           case when coalesce(btrim(x->>'airtime'), '') <> '' then (x->>'airstamp')::timestamptz end stamp
      from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) x
     where (x->>'season') ~ '^[0-9]+$' and (x->>'number') ~ '^[0-9]+$'
       and (x->>'airdate') ~ '^\d{4}-\d{2}-\d{2}$'
       and coalesce(x->>'airstamp', '') ~ '^\d{4}-\d{2}-\d{2}T'
  ), m as (
    select distinct on (e.id) e.id,
           case when tv.stamp is not null and abs(tv.airdate - e.air_date) <= 1 then tv.stamp end stamp
      from episodes e
      join tv on tv.season = e.season_number and tv.number = e.episode_number
     where e.show_id = p_show and e.season_number > 0 and e.air_date is not null
     order by e.id, tv.stamp nulls last
  ), upd as (
    update episodes e set air_stamp = m.stamp
      from m where e.id = m.id and e.air_stamp is distinct from m.stamp
    returning 1
  )
  select count(*) into v_n from m where m.stamp is not null;
  return v_n;
end $$;

revoke all on function public.tvmaze_candidates(integer) from public, anon, authenticated;
revoke all on function public.apply_tvmaze_airtimes(bigint, integer, jsonb) from public, anon, authenticated;
grant execute on function public.tvmaze_candidates(integer) to service_role;
grant execute on function public.apply_tvmaze_airtimes(bigint, integer, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- get_calendar gains air_at (exact release time or null) and air_time_source
-- ('tvmaze' | 'usual' | null). The return type changes, so drop and recreate.
-- Callers pass a range one day wider on each side and group by local day.
-- A stamp more than a day away from TMDB's date (date moved since) is ignored.
drop function if exists public.get_calendar(date, date);
create function public.get_calendar(p_start date, p_end date)
returns table (episode_id bigint, show_id bigint, show_name text, poster_path text,
               season_number integer, episode_number integer, episode_name text, air_date date,
               air_at timestamptz, air_time_source text,
               is_watched boolean, is_series_premiere boolean, is_season_premiere boolean,
               is_season_finale boolean)
language sql stable
set search_path = public
as $$
  with mine as (
    select s.id, s.name, s.poster_path, s.networks
      from watchlist_items wi join shows s on s.id = wi.show_id
     where wi.user_id = auth.uid() and wi.status = 'watching' and s.type = 'tv'
  ), eps as (
    select e.*, m.name show_name, m.poster_path, m.networks
      from mine m join episodes e on e.show_id = m.id
     where e.season_number > 0 and e.air_date between p_start and p_end
  ), season_bounds as materialized (
    -- only the seasons on screen, not the whole catalog; materialized, or the planner
    -- re-runs it for every calendar row (measured: 1.8 s instead of 15 ms)
    select e.show_id, e.season_number, max(e.episode_number) max_ep
      from episodes e
     where (e.show_id, e.season_number) in (select distinct show_id, season_number from eps)
     group by 1, 2
  )
  select e.id, e.show_id, e.show_name, e.poster_path, e.season_number, e.episode_number, e.name,
         e.air_date,
         coalesce(st.stamp, usual.stamp),
         case when st.stamp is not null then 'tvmaze' when usual.stamp is not null then 'usual' end,
         exists (select 1 from user_watch_history h where h.user_id = auth.uid() and h.episode_id = e.id),
         (e.season_number = 1 and e.episode_number = 1),
         (e.episode_number = 1),
         (e.episode_number = sb.max_ep)
    from eps e
    left join season_bounds sb on sb.show_id = e.show_id and sb.season_number = e.season_number
    left join lateral (
      select case when e.air_stamp is not null
                   and abs((e.air_stamp at time zone 'UTC')::date - e.air_date) <= 1
                  then e.air_stamp end stamp
    ) st on true
    left join lateral (
      select (e.air_date + r.local_time) at time zone r.time_zone stamp
        from streaming_release_times r
       where lower(r.network) = any (select lower(n) from unnest(e.networks) n)
       limit 1
    ) usual on true
   order by coalesce(st.stamp, usual.stamp, e.air_date::timestamp at time zone 'UTC'), e.show_name,
            e.season_number, e.episode_number
   limit 500;
$$;

revoke all on function public.get_calendar(date, date) from public, anon;
grant execute on function public.get_calendar(date, date) to authenticated, service_role;

select json_build_object(
  'columns', json_build_object(
     'shows.tvmaze_id', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'shows' and column_name = 'tvmaze_id'),
     'episodes.air_stamp', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'episodes' and column_name = 'air_stamp')),
  'release_rules', (select json_agg(json_build_object('network', network, 'local_time', local_time, 'tz', time_zone)) from public.streaming_release_times),
  'disney_shows', (select count(*) from public.shows where 'disney+' = any (select lower(n) from unnest(networks) n)),
  'candidates_now', (select count(*) from public.tvmaze_candidates(50))
) as air_times_setup;
