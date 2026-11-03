


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE TYPE "public"."import_job_status" AS ENUM (
    'pending',
    'processing',
    'completed',
    'completed_with_errors',
    'failed'
);


ALTER TYPE "public"."import_job_status" OWNER TO "postgres";


CREATE TYPE "public"."reaction_type" AS ENUM (
    'funny',
    'shocked',
    'sad',
    'hype'
);


ALTER TYPE "public"."reaction_type" OWNER TO "postgres";


CREATE TYPE "public"."watchlist_status" AS ENUM (
    'watching',
    'plan_to_watch',
    'completed',
    'on_hold',
    'dropped',
    'archived'
);


ALTER TYPE "public"."watchlist_status" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."add_show_from_tmdb"("p_tmdb_id" integer, "p_name" "text", "p_type" "text" DEFAULT 'tv'::"text") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_id bigint;
begin
  if auth.uid() is null then
    raise exception 'Must be signed in' using errcode = 'insufficient_privilege';
  end if;
  if p_tmdb_id is null or p_tmdb_id <= 0 then
    raise exception 'Invalid TMDB id';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Title required';
  end if;
  if p_type is null or p_type not in ('tv', 'movie') then
    raise exception 'Invalid type %', p_type;
  end if;

  select id into v_id from public.shows where tmdb_id = p_tmdb_id and type = p_type;
  if v_id is not null then return v_id; end if;

  -- Partial unique index can't be an ON CONFLICT target; catch the race.
  begin
    insert into public.shows (name, tmdb_id, type, needs_enrichment)
    values (btrim(p_name), p_tmdb_id, p_type, true)
    returning id into v_id;
  exception when unique_violation then
    select id into v_id from public.shows where tmdb_id = p_tmdb_id and type = p_type;
  end;
  return v_id;
end $$;


ALTER FUNCTION "public"."add_show_from_tmdb"("p_tmdb_id" integer, "p_name" "text", "p_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."apply_movie_runtime_delta"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  update profiles p
     set stat_movie_minutes = p.stat_movie_minutes + d.diff
    from (select user_id,
                 count(*) * (coalesce(new.runtime_min, 0) - coalesce(old.runtime_min, 0)) as diff
            from user_movie_watches
           where show_id = new.id
           group by user_id) d
   where p.id = d.user_id;
  return null;
end $$;


ALTER FUNCTION "public"."apply_movie_runtime_delta"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."check_rate_limit"("p_user_id" "uuid", "p_bucket" "text", "p_max" integer, "p_window_seconds" integer) RETURNS boolean
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_count int;
begin
  -- Callers authenticated via a user JWT can only check/consume THEIR OWN
  -- limit — auth.uid() is null when called via the service-role client
  -- (import-tvtime's admin client), which is trusted to pass any user_id.
  -- Without this check, any signed-in user could pass someone else's id
  -- and spam their bucket to lock them out.
  if auth.uid() is not null and auth.uid() <> p_user_id then
    raise exception 'not authorized to check another user''s rate limit';
  end if;

  -- Opportunistic cleanup: cheap because of the index, and means this
  -- table self-trims without a separate scheduled job.
  delete from rate_limit_hits
  where created_at < now() - make_interval(secs => p_window_seconds);

  select count(*) into v_count
  from rate_limit_hits
  where user_id = p_user_id
    and bucket = p_bucket
    and created_at > now() - make_interval(secs => p_window_seconds);

  if v_count >= p_max then
    return false;
  end if;

  insert into rate_limit_hits (user_id, bucket) values (p_user_id, p_bucket);
  return true;
end;
$$;


ALTER FUNCTION "public"."check_rate_limit"("p_user_id" "uuid", "p_bucket" "text", "p_max" integer, "p_window_seconds" integer) OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."shows" (
    "id" bigint NOT NULL,
    "tvdb_id" integer,
    "tmdb_id" integer,
    "imdb_id" "text",
    "name" "text" NOT NULL,
    "name_normalized" "text" GENERATED ALWAYS AS ("lower"("btrim"("name"))) STORED,
    "slug" "text",
    "overview" "text",
    "first_air_date" "date",
    "status" "text",
    "poster_path" "text",
    "backdrop_path" "text",
    "genres" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "metadata_source" "text" DEFAULT 'tvtime_import'::"text" NOT NULL,
    "needs_enrichment" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "enrichment_attempts" integer DEFAULT 0 NOT NULL,
    "enrichment_error" "text",
    "enriched_at" timestamp with time zone,
    "primary_provider" "text",
    "type" "text" DEFAULT 'tv'::"text" NOT NULL,
    "runtime_min" integer,
    "last_refresh_check" timestamp with time zone,
    "awards_summary" "text",
    "external_ratings" "jsonb",
    "vote_average" numeric,
    "tagline" "text",
    "networks" "text"[],
    "created_by" "text"[],
    "director" "text",
    "cast_members" "jsonb",
    "omdb_checked_at" timestamp with time zone,
    CONSTRAINT "shows_type_chk" CHECK (("type" = ANY (ARRAY['tv'::"text", 'movie'::"text"])))
);


ALTER TABLE "public"."shows" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_shows_for_enrichment"("p_batch_size" integer DEFAULT 25, "p_max_attempts" integer DEFAULT 5) RETURNS SETOF "public"."shows"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  update public.shows s
     set enrichment_attempts = s.enrichment_attempts + 1
   where s.id in (
     select id
       from public.shows
      where needs_enrichment
        and enrichment_attempts < p_max_attempts
      order by created_at
        for update skip locked
      limit greatest(1, least(p_batch_size, 200))
   )
  returning s.*;
$$;


ALTER FUNCTION "public"."claim_shows_for_enrichment"("p_batch_size" integer, "p_max_attempts" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."claim_username"("p_base" "text") RETURNS "public"."citext"
    LANGUAGE "plpgsql"
    AS $$
declare base text; candidate text; n int := 0;
begin
  base := left(coalesce(public.slugify_username(p_base), 'user'), 20);
  if length(base) < 3 then base := base || '_tv'; end if;
  candidate := base;
  while exists (select 1 from public.profiles where username = candidate::citext) loop
    n := n + 1;
    candidate := left(base, 20 - length(n::text) - 1) || '_' || n::text;
  end loop;
  return candidate::citext;
end $$;


ALTER FUNCTION "public"."claim_username"("p_base" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."emit_comment_activity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_show bigint;
begin
  select e.show_id into v_show from public.episodes e where e.id = new.episode_id;
  insert into public.activities (actor_id, kind, show_id, episode_id, metadata)
  values (new.user_id, 'commented_episode', v_show, new.episode_id,
          jsonb_build_object('excerpt', left(new.content, 140)));
  return new;
end $$;


ALTER FUNCTION "public"."emit_comment_activity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."emit_favorite_activity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.activities (actor_id, kind, show_id)
  values (new.user_id, 'favorited_show', new.show_id);
  return new;
end $$;


ALTER FUNCTION "public"."emit_favorite_activity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."emit_follow_activity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.activities (actor_id, kind, target_user)
  values (new.follower_id, 'followed_user', new.following_id);
  return new;
end $$;


ALTER FUNCTION "public"."emit_follow_activity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."emit_movie_watch_activity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.source = 'tvtime_import' then return null; end if;
  insert into activities (actor_id, kind, show_id)
  values (new.user_id, 'watched_movie', new.show_id);
  return null;
end $$;


ALTER FUNCTION "public"."emit_movie_watch_activity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."emit_rating_activity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.activities (actor_id, kind, show_id, episode_id, metadata)
  values (new.user_id, 'rated_show', new.show_id, new.episode_id,
          jsonb_build_object('rating', new.rating));
  return new;
end $$;


ALTER FUNCTION "public"."emit_rating_activity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."emit_watch_activity"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_show bigint;
begin
  select e.show_id into v_show from public.episodes e where e.id = new.episode_id;
  if v_show is null then return new; end if;

  insert into public.activities (actor_id, kind, show_id, episode_id)
  values (new.user_id, 'watched_episode', v_show, new.episode_id);

  -- completed_show emission moved into sync_stats_on_watch (0025): this
  -- trigger sorts BEFORE that one and therefore always read the completion
  -- set one write behind.
  return new;
end $$;


ALTER FUNCTION "public"."emit_watch_activity"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_comment_rate_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare recent int;
begin
  select (select count(*) from public.episode_comments c
           where c.user_id = new.user_id
             and c.created_at > now() - interval '1 minute')
       + (select count(*) from public.activity_comments c
           where c.user_id = new.user_id
             and c.created_at > now() - interval '1 minute')
    into recent;

  if recent >= 10 then
    raise exception 'Rate limit: max 10 comments per minute. Please slow down.'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."enforce_comment_rate_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_favorites_cap"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if (select count(*) from public.favorites where user_id = new.user_id) >= 5 then
    raise exception 'Favorites limit reached (max 5)';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_favorites_cap"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_follow_rate_limit"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare recent int; total int;
begin
  select count(*) into recent from public.follows f
   where f.follower_id = new.follower_id
     and f.created_at > now() - interval '1 minute';
  if recent >= 20 then
    raise exception 'Rate limit: max 20 follows per minute.'
      using errcode = 'check_violation';
  end if;

  select count(*) into total from public.follows f
   where f.follower_id = new.follower_id;
  if total >= 2000 then
    raise exception 'Follow limit reached (2000 accounts).'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."enforce_follow_rate_limit"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."enforce_single_level_replies"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.parent_id is not null and exists (
    select 1 from public.episode_comments p
     where p.id = new.parent_id and p.parent_id is not null
  ) then
    raise exception 'Replies to replies are not allowed';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."enforce_single_level_replies"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."forbid_non_movie_watch"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_type text;
begin
  select type into v_type from shows where id = new.show_id for share;
  if v_type is null then
    raise exception 'user_movie_watches: show % does not exist', new.show_id;
  elsif v_type <> 'movie' then
    raise exception 'user_movie_watches: show % is type "%", not a movie', new.show_id, v_type;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."forbid_non_movie_watch"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."forbid_seasons_for_movies"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if exists (select 1 from public.shows s where s.id = new.show_id and s.type = 'movie') then
    raise exception 'Cannot attach seasons/episodes to a movie (show_id=%)', new.show_id;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."forbid_seasons_for_movies"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."forbid_type_flip_with_dependents"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.type = 'movie' and (
       exists (select 1 from seasons  where show_id = new.id) or
       exists (select 1 from episodes where show_id = new.id)) then
    raise exception 'shows: cannot set type=movie on % — seasons/episodes exist', new.id;
  end if;
  if new.type = 'tv'
     and exists (select 1 from user_movie_watches where show_id = new.id) then
    raise exception 'shows: cannot set type=tv on % — movie watches exist', new.id;
  end if;
  return new;
end $$;


ALTER FUNCTION "public"."forbid_type_flip_with_dependents"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_activity_comments"("p_activity_id" bigint) RETURNS TABLE("id" bigint, "user_id" "uuid", "author_name" "text", "author_username" "text", "avatar_url" "text", "content" "text", "created_at" timestamp with time zone, "deleted_at" timestamp with time zone)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select c.id, c.user_id,
         coalesce(nullif(trim(p.display_name),''), p.username::text),
         p.username::text, p.avatar_url,
         case when c.deleted_at is null then c.content else '' end,
         c.created_at, c.deleted_at
    from public.activity_comments c
    join public.profiles p on p.id = c.user_id
   where c.activity_id = p_activity_id
   order by c.created_at asc
   limit 100;
$$;


ALTER FUNCTION "public"."get_activity_comments"("p_activity_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_activity_feed"("p_limit" integer DEFAULT 20, "p_before" timestamp with time zone DEFAULT NULL::timestamp with time zone) RETURNS TABLE("group_key" "text", "activity_id" bigint, "actor_id" "uuid", "actor_name" "text", "actor_username" "text", "actor_avatar" "text", "kind" "text", "show_id" bigint, "show_name" "text", "poster_path" "text", "episode_id" bigint, "episode_name" "text", "season_number" integer, "episode_number" integer, "target_user" "uuid", "target_name" "text", "target_username" "text", "metadata" "jsonb", "event_count" bigint, "comment_count" bigint, "is_global" boolean, "created_at" timestamp with time zone)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with visible as (select a.* from public.activities a),
  grouped as (
    select v.actor_id, v.kind, v.show_id,
           date_trunc('hour', v.created_at) as bucket,
           max(v.created_at) as created_at,
           count(*)          as event_count,
           (array_agg(v.id          order by v.created_at desc))[1] as activity_id,
           (array_agg(v.episode_id  order by v.created_at desc))[1] as episode_id,
           (array_agg(v.target_user order by v.created_at desc))[1] as target_user,
           (array_agg(v.metadata    order by v.created_at desc))[1] as metadata,
           bool_or(v.is_global) as is_global
      from visible v
     group by v.actor_id, v.kind, v.show_id, date_trunc('hour', v.created_at)
  ),
  paged as (
    select * from grouped g
     where p_before is null or g.created_at < p_before
     order by g.created_at desc
     limit greatest(1, least(p_limit, 50))
  )
  select
    g.actor_id::text || ':' || g.kind || ':' || coalesce(g.show_id::text,'-')
      || ':' || extract(epoch from g.bucket)::bigint::text,
    g.activity_id, g.actor_id,
    coalesce(nullif(trim(ap.display_name),''), ap.username::text),
    ap.username::text, ap.avatar_url, g.kind, g.show_id, s.name, s.poster_path,
    g.episode_id, e.name, e.season_number, e.episode_number,
    g.target_user,
    coalesce(nullif(trim(tp.display_name),''), tp.username::text),
    tp.username::text, g.metadata, g.event_count,
    (select count(*) from public.activity_comments c
      where c.activity_id = g.activity_id and c.deleted_at is null),
    g.is_global, g.created_at
    from paged g
    join public.profiles ap on ap.id = g.actor_id
    left join public.profiles tp on tp.id = g.target_user
    left join public.shows    s  on s.id  = g.show_id
    left join public.episodes e  on e.id  = g.episode_id
   order by g.created_at desc;
$$;


ALTER FUNCTION "public"."get_activity_feed"("p_limit" integer, "p_before" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_calendar"("p_start" "date", "p_end" "date") RETURNS TABLE("episode_id" bigint, "show_id" bigint, "show_name" "text", "poster_path" "text", "season_number" integer, "episode_number" integer, "episode_name" "text", "air_date" "date", "is_watched" boolean, "is_series_premiere" boolean, "is_season_premiere" boolean, "is_season_finale" boolean)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with season_bounds as (
    -- Max episode number per (show, season). Filter to season_number > 0
    -- so specials (season 0) don't skew finale detection for real seasons.
    select show_id, season_number, max(episode_number) as max_ep
      from public.episodes
     where season_number > 0
     group by show_id, season_number
  )
  select e.id,
         s.id,
         s.name,
         s.poster_path,
         e.season_number,
         e.episode_number,
         e.name,
         e.air_date,
         exists (
           select 1 from public.user_watch_history h
            where h.user_id = auth.uid() and h.episode_id = e.id
         ) as is_watched,
         (e.season_number = 1 and e.episode_number = 1) as is_series_premiere,
         (e.episode_number = 1) as is_season_premiere,
         (e.episode_number = sb.max_ep) as is_season_finale
    from public.episodes e
    join public.shows s        on s.id  = e.show_id
    join public.watchlist_items wi on wi.show_id = s.id
    left join season_bounds sb on sb.show_id = e.show_id
                             and sb.season_number = e.season_number
   where wi.user_id      = auth.uid()
     and wi.status       = 'watching'
     and s.type          = 'tv'
     and e.season_number > 0
     and e.air_date between p_start and p_end
   order by e.air_date asc, s.name asc, e.season_number asc, e.episode_number asc
   limit 500;
$$;


ALTER FUNCTION "public"."get_calendar"("p_start" "date", "p_end" "date") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_comment_replies"("p_parent_id" "uuid") RETURNS TABLE("id" "uuid", "user_id" "uuid", "author_name" "text", "avatar_url" "text", "content" "text", "created_at" timestamp with time zone, "deleted_at" timestamp with time zone)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select c.id,
         c.user_id,
         coalesce(p.display_name, p.username::text, 'Viewer') as author_name,
         p.avatar_url,
         c.content,
         c.created_at,
         c.deleted_at
    from public.episode_comments c
    join public.profiles p on p.id = c.user_id
   where c.parent_id = p_parent_id
   order by c.created_at asc
   limit 200;
$$;


ALTER FUNCTION "public"."get_comment_replies"("p_parent_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_episode_comments"("p_episode_id" bigint, "p_limit" integer DEFAULT 15, "p_offset" integer DEFAULT 0) RETURNS TABLE("id" "uuid", "user_id" "uuid", "author_name" "text", "avatar_url" "text", "content" "text", "created_at" timestamp with time zone, "deleted_at" timestamp with time zone, "reply_count" bigint, "total_toplevel" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select c.id,
         c.user_id,
         coalesce(p.display_name, p.username::text, 'Viewer') as author_name,
         p.avatar_url,
         c.content,
         c.created_at,
         c.deleted_at,
         (select count(*) from public.episode_comments r where r.parent_id = c.id) as reply_count,
         count(*) over () as total_toplevel
    from public.episode_comments c
    join public.profiles p on p.id = c.user_id
   where c.episode_id = p_episode_id
     and c.parent_id is null
   order by c.created_at desc
   limit greatest(1, least(p_limit, 50))
  offset greatest(0, p_offset);
$$;


ALTER FUNCTION "public"."get_episode_comments"("p_episode_id" bigint, "p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_episode_social"("p_episode_id" bigint) RETURNS "jsonb"
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select jsonb_build_object(
    'reactions', coalesce(
      (select jsonb_object_agg(r.reaction, r.cnt)
         from (select reaction, count(*) as cnt
                 from public.episode_reactions
                where episode_id = p_episode_id
                group by reaction) r),
      '{}'::jsonb),
    'my_reactions', coalesce(
      (select jsonb_agg(reaction)
         from public.episode_reactions
        where episode_id = p_episode_id and user_id = auth.uid()),
      '[]'::jsonb),
    'character_poll', coalesce(
      (select jsonb_agg(jsonb_build_object('name', v.display_name, 'votes', v.cnt)
                        order by v.cnt desc, v.display_name asc)
         from (select max(character_name) as display_name, count(*) as cnt
                 from public.character_votes
                where episode_id = p_episode_id
                group by character_normalized
                order by cnt desc, display_name asc
                limit 12) v),
      '[]'::jsonb),
    'total_character_votes', coalesce(
      (select count(*) from public.character_votes where episode_id = p_episode_id), 0),
    'my_character_vote',
      (select character_name from public.character_votes
        where episode_id = p_episode_id and user_id = auth.uid())
  );
$$;


ALTER FUNCTION "public"."get_episode_social"("p_episode_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_follow_suggestions"("p_limit" integer DEFAULT 5) RETURNS TABLE("user_id" "uuid", "username" "text", "display_name" "text", "avatar_url" "text", "shared_shows" bigint, "sample_show" "text", "stat_episodes" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with me as (
    select show_id from public.watchlist_items where user_id = auth.uid()
  ),
  candidates as (
    select wi.user_id,
           count(*) as shared_shows,
           (array_agg(s.name order by s.name))[1] as sample_show
      from public.watchlist_items wi
      join me on me.show_id = wi.show_id
      join public.shows s on s.id = wi.show_id
     where wi.user_id <> auth.uid()
       and wi.user_id <> '00000000-0000-0000-0000-000000000001'::uuid
       and s.type = 'tv'
       and not exists (
         select 1 from public.follows f
          where f.follower_id = auth.uid() and f.following_id = wi.user_id
       )
     group by wi.user_id
    having count(*) >= 2   -- one shared show is noise; two is a signal
  )
  select c.user_id, p.username::text,
         coalesce(nullif(trim(p.display_name),''), p.username::text),
         p.avatar_url, c.shared_shows, c.sample_show, p.stat_episodes
    from candidates c
    join public.profiles p on p.id = c.user_id
   order by c.shared_shows desc, p.stat_episodes desc
   limit greatest(1, least(p_limit, 10));
$$;


ALTER FUNCTION "public"."get_follow_suggestions"("p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_followers"("p_user_id" "uuid", "p_viewer_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS TABLE("user_id" "uuid", "username" "text", "display_name" "text", "avatar_url" "text", "followed_at" timestamp with time zone, "is_followed_by_viewer" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    p.id as user_id,
    p.username,
    p.display_name,
    p.avatar_url,
    f.created_at as followed_at,
    exists (
      select 1 from follows vf
      where vf.follower_id = p_viewer_id and vf.following_id = p.id
    ) as is_followed_by_viewer
  from follows f
  join profiles p on p.id = f.follower_id
  where f.following_id = p_user_id
  order by f.created_at desc
  limit p_limit offset p_offset;
$$;


ALTER FUNCTION "public"."get_followers"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_following"("p_user_id" "uuid", "p_viewer_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0) RETURNS TABLE("user_id" "uuid", "username" "text", "display_name" "text", "avatar_url" "text", "followed_at" timestamp with time zone, "is_followed_by_viewer" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select
    p.id as user_id,
    p.username,
    p.display_name,
    p.avatar_url,
    f.created_at as followed_at,
    exists (
      select 1 from follows vf
      where vf.follower_id = p_viewer_id and vf.following_id = p.id
    ) as is_followed_by_viewer
  from follows f
  join profiles p on p.id = f.following_id
  where f.follower_id = p_user_id
  order by f.created_at desc
  limit p_limit offset p_offset;
$$;


ALTER FUNCTION "public"."get_following"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_library"("p_limit" integer DEFAULT 18, "p_offset" integer DEFAULT 0) RETURNS TABLE("show_id" bigint, "show_name" "text", "poster_path" "text", "primary_provider" "text", "status" "public"."watchlist_status", "watched_count" bigint, "aired_count" bigint, "total_shows" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select s.id,
         s.name,
         s.poster_path,
         s.primary_provider,
         wi.status,
         (select count(distinct h.episode_id)
            from public.user_watch_history h
            join public.episodes e on e.id = h.episode_id
           where h.user_id = auth.uid()
             and e.show_id = s.id)                                    as watched_count,
         (select count(*)
            from public.episodes e2
           where e2.show_id = s.id
             and e2.season_number > 0
             and (e2.air_date is null or e2.air_date <= current_date)) as aired_count,
         count(*) over ()                                              as total_shows
    from public.watchlist_items wi
    join public.shows s on s.id = wi.show_id
   where wi.user_id = auth.uid()
     and s.type     = 'tv'                        -- NEW
   order by s.name asc
   limit greatest(1, least(p_limit, 200))
  offset greatest(0, p_offset);
$$;


ALTER FUNCTION "public"."get_library"("p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_movie_collection"("p_limit" integer, "p_offset" integer) RETURNS TABLE("item_id" bigint, "added_at" timestamp with time zone, "status" "public"."watchlist_status", "show_id" bigint, "show_name" "text", "poster_path" "text", "runtime_min" integer, "watch_count" bigint, "last_watched_at" timestamp with time zone, "segment" "text", "total_items" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select wi.id,
         wi.added_at,
         wi.status,
         s.id,
         s.name,
         s.poster_path,
         s.runtime_min,
         coalesce(mw.watch_count, 0),
         mw.last_watched_at,
         case when mw.watch_count is not null then 'watched' else 'unwatched' end,
         count(*) over ()
    from watchlist_items wi
    join shows s
      on s.id = wi.show_id
     and s.type = 'movie'
    left join (
      select umw.show_id, count(*) as watch_count, max(umw.watched_at) as last_watched_at
        from user_movie_watches umw
       where umw.user_id = auth.uid()
       group by umw.show_id
    ) mw on mw.show_id = wi.show_id
   where wi.user_id = auth.uid()
   order by wi.added_at desc, wi.id desc
   limit p_limit offset p_offset;
$$;


ALTER FUNCTION "public"."get_movie_collection"("p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_personal_recommendations"("p_limit" integer DEFAULT 12) RETURNS TABLE("rec_show_id" bigint, "rec_show_name" "text", "poster_path" "text", "first_air_date" "date", "source_show_id" bigint, "source_show_name" "text", "reason" "text", "confidence_score" numeric)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with mine as (
    select wi.show_id, s.name
      from public.watchlist_items wi
      join public.shows s on s.id = wi.show_id
     where wi.user_id = auth.uid()
  ),
  edges as (
    select r.recommended_show_id, r.source_show_id, m.name as source_name,
           r.reason, r.confidence_score,
           row_number() over (partition by r.recommended_show_id
                              order by r.confidence_score desc) as rn
      from public.show_recommendations r
      join mine m on m.show_id = r.source_show_id
     where not exists (select 1 from mine m2 where m2.show_id = r.recommended_show_id)
  )
  select e.recommended_show_id, s.name, s.poster_path, s.first_air_date,
         e.source_show_id, e.source_name, e.reason, e.confidence_score
    from edges e
    join public.shows s on s.id = e.recommended_show_id
   where e.rn = 1 and s.type = 'tv'
   order by e.confidence_score desc
   limit greatest(1, least(p_limit, 24));
$$;


ALTER FUNCTION "public"."get_personal_recommendations"("p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_platform_telemetry"() RETURNS TABLE("total_registered_users" bigint, "total_logged_episodes" bigint, "total_comments_written" bigint, "active_users_last_24h" bigint, "new_users_last_7d" bigint, "total_follows" bigint, "shows_in_catalog" bigint)
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  -- The gate. Without this, SECURITY DEFINER hands platform data to anyone.
  if not public.is_platform_admin() then
    raise exception 'Access denied: admin only'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    (select count(*) from public.profiles),
    (select count(*) from public.user_watch_history),
    (select count(*) from public.episode_comments where deleted_at is null)
      + (select count(*) from public.activity_comments where deleted_at is null),
    (select count(distinct a.actor_id) from public.activities a
      where a.created_at > now() - interval '24 hours'),
    (select count(*) from public.profiles p
      where p.created_at > now() - interval '7 days'),
    (select count(*) from public.follows),
    (select count(*) from public.shows);
end $$;


ALTER FUNCTION "public"."get_platform_telemetry"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_profile_by_username"("p_username" "text") RETURNS TABLE("id" "uuid", "username" "text", "display_name" "text", "bio" "text", "avatar_url" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select p.id, p.username::text, p.display_name, p.bio::text, p.avatar_url
    from public.profiles p where p.username = p_username::citext limit 1;
$$;


ALTER FUNCTION "public"."get_profile_by_username"("p_username" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_show_recommendations"("p_show_id" bigint, "p_limit" integer DEFAULT 8) RETURNS TABLE("show_id" bigint, "name" "text", "poster_path" "text", "primary_provider" "text", "first_air_date" "date", "confidence_score" numeric, "reason" "text")
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select s.id,
         s.name,
         s.poster_path,
         s.primary_provider,
         s.first_air_date,
         r.confidence_score,
         r.reason
    from public.show_recommendations r
    join public.shows s on s.id = r.recommended_show_id
   where r.source_show_id = p_show_id
   order by r.confidence_score desc, s.name asc
   limit greatest(1, least(p_limit, 24));
$$;


ALTER FUNCTION "public"."get_show_recommendations"("p_show_id" bigint, "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_trending_shows"("p_limit" integer DEFAULT 6) RETURNS TABLE("show_id" bigint, "show_name" "text", "poster_path" "text", "watcher_count" bigint, "event_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select s.id, s.name, s.poster_path,
         count(distinct a.actor_id), count(*)
    from public.activities a
    join public.shows s on s.id = a.show_id
   where a.created_at > now() - interval '7 days'
     and a.kind in ('watched_episode','favorited_show','completed_show')
     and s.type = 'tv'
   group by s.id, s.name, s.poster_path
   order by count(distinct a.actor_id) desc, count(*) desc
   limit greatest(1, least(p_limit, 12));
$$;


ALTER FUNCTION "public"."get_trending_shows"("p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_up_next"("p_limit" integer DEFAULT 12) RETURNS TABLE("show_id" bigint, "show_name" "text", "poster_path" "text", "primary_provider" "text", "episode_id" bigint, "season_number" integer, "episode_number" integer, "episode_name" "text", "air_date" "date", "watched_count" bigint, "aired_count" bigint, "last_watched_at" timestamp with time zone)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with my_watched as (
    select episode_id, max(watched_at) as watched_at
      from public.user_watch_history
     where user_id = auth.uid()
     group by episode_id
  ),
  watching as (
    select wi.show_id
      from public.watchlist_items wi
      join public.shows s on s.id = wi.show_id
     where wi.user_id = auth.uid()
       and wi.status  = 'watching'
       and s.type     = 'tv'
  ),
  next_ep as (
    select distinct on (e.show_id)
           e.show_id, e.id, e.season_number, e.episode_number, e.name, e.air_date
      from public.episodes e
      join watching w on w.show_id = e.show_id
     where e.season_number > 0
       and (e.air_date is null or e.air_date <= current_date)
       and not exists (select 1 from my_watched mw where mw.episode_id = e.id)
     order by e.show_id, e.season_number, e.episode_number
  )
  select s.id,
         s.name,
         s.poster_path,
         s.primary_provider,
         n.id,
         n.season_number,
         n.episode_number,
         n.name,
         n.air_date,
         -- FIXED: same filter as aired_count below (season_number > 0 and
         -- already aired) — previously had no filter at all, so a watched
         -- season-0 special counted here but never in aired_count.
         (select count(*)
            from public.episodes e2
            join my_watched mw on mw.episode_id = e2.id
           where e2.show_id = s.id
             and e2.season_number > 0
             and (e2.air_date is null or e2.air_date <= current_date))     as watched_count,
         (select count(*)
            from public.episodes e3
           where e3.show_id = s.id
             and e3.season_number > 0
             and (e3.air_date is null or e3.air_date <= current_date)) as aired_count,
         (select max(mw.watched_at)
            from public.episodes e4
            join my_watched mw on mw.episode_id = e4.id
           where e4.show_id = s.id)                                    as last_watched_at
    from next_ep n
    join public.shows s on s.id = n.show_id
   order by last_watched_at desc nulls last
   limit greatest(1, least(p_limit, 50));
$$;


ALTER FUNCTION "public"."get_up_next"("p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_favorites"("p_user_id" "uuid") RETURNS TABLE("show_id" bigint, "show_name" "text", "poster_path" "text", "fav_position" smallint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select f.show_id, s.name, s.poster_path, f.position
    from public.favorites f join public.shows s on s.id = f.show_id
   where f.user_id = p_user_id order by f.position asc;
$$;


ALTER FUNCTION "public"."get_user_favorites"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_user_stats"("p_user_id" "uuid") RETURNS TABLE("total_episodes" bigint, "total_minutes" bigint, "completed_shows_count" bigint, "followers_count" bigint, "following_count" bigint)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select p.stat_episodes, p.stat_minutes, p.stat_completed,
         (select count(*) from public.follows where following_id = p_user_id),
         (select count(*) from public.follows where follower_id  = p_user_id)
    from public.profiles p where p.id = p_user_id;
$$;


ALTER FUNCTION "public"."get_user_stats"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_watchlist_overview"("p_limit" integer DEFAULT 500, "p_offset" integer DEFAULT 0) RETURNS TABLE("item_id" bigint, "added_at" timestamp with time zone, "status" "public"."watchlist_status", "show_id" bigint, "show_name" "text", "poster_path" "text", "watched_count" bigint, "aired_count" bigint, "segment" "text", "total_items" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  with base as (
    select wi.id as item_id, wi.added_at, wi.status,
           s.id as show_id, s.name as show_name, s.poster_path,
           (select count(distinct h.episode_id)
              from public.user_watch_history h
              join public.episodes e on e.id = h.episode_id
             where h.user_id = auth.uid() and e.show_id = s.id)          as watched_count,
           (select count(*)
              from public.episodes e2
             where e2.show_id = s.id and e2.season_number > 0
               and (e2.air_date is null or e2.air_date <= current_date)) as aired_count
      from public.watchlist_items wi
      join public.shows s on s.id = wi.show_id
     where wi.user_id = auth.uid() and s.type = 'tv'
  )
  select b.item_id, b.added_at, b.status, b.show_id, b.show_name, b.poster_path,
         b.watched_count, b.aired_count,
         case
           when b.status in ('completed', 'dropped', 'archived')          then 'caught_up'
           when b.watched_count = 0                                       then 'not_started'
           when b.aired_count > 0 and b.watched_count >= b.aired_count    then 'caught_up'
           else 'active'
         end as segment,
         count(*) over () as total_items
    from base b
   order by b.added_at desc
   limit greatest(1, least(p_limit, 500))
  offset greatest(0, p_offset);
$$;


ALTER FUNCTION "public"."get_watchlist_overview"("p_limit" integer, "p_offset" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."get_watchlist_type_counts"() RETURNS TABLE("tv_count" bigint, "movie_count" bigint)
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select
    count(*) filter (where s.type = 'tv')    as tv_count,
    count(*) filter (where s.type = 'movie') as movie_count
    from public.watchlist_items wi
    join public.shows s on s.id = wi.show_id
   where wi.user_id = auth.uid();
$$;


ALTER FUNCTION "public"."get_watchlist_type_counts"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare nm text;
begin
  nm := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'),''),
                 nullif(trim(new.raw_user_meta_data->>'name'),''),
                 split_part(new.email,'@',1));
  insert into public.profiles (id, display_name, username, avatar_url)
  values (new.id, nm, public.claim_username(nm),
          coalesce(new.raw_user_meta_data->>'avatar_url',
                   new.raw_user_meta_data->>'picture'))
  on conflict (id) do nothing;
  return new;
end $$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_platform_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;


ALTER FUNCTION "public"."is_platform_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_season_watched"("p_season_id" bigint) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  with ins as (
    insert into public.user_watch_history (user_id, episode_id, watched_at, source)
    select auth.uid(), e.id, now(), 'bulk_season'
      from public.episodes e
     where e.season_id = p_season_id
       and (e.air_date is null or e.air_date <= current_date)
       and not exists (
         select 1 from public.user_watch_history h
          where h.user_id = auth.uid() and h.episode_id = e.id
       )
    returning 1
  )
  select coalesce(count(*), 0)::integer from ins;
$$;


ALTER FUNCTION "public"."mark_season_watched"("p_season_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merge_duplicate_show"("p_dup" bigint, "p_canonical" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  v_preview jsonb;
  v_dup_tvdb int;
  v_canon record;
  n_moved int := 0;
  n_dropped int := 0;
  n int;
begin
  -- Lock both rows for the duration, in id order (deadlock-safe if two merges
  -- ever touch the same canonical concurrently).
  perform 1 from shows where id in (p_dup, p_canonical) order by id for update;

  v_preview := preview_show_merge(p_dup, p_canonical);
  if not (v_preview->>'clean')::boolean then
    raise exception 'merge % -> % refused: %', p_dup, p_canonical, v_preview->'blockers'
      using errcode = 'check_violation';
  end if;

  -- Scratch tables (dropped at commit; truncated so several merges can run in
  -- one transaction, e.g. from merge_queued_shows).
  if to_regclass('pg_temp._merge_ep_map') is null then
    create temp table _merge_ep_map (dup_ep bigint primary key, canon_ep bigint) on commit drop;
  end if;
  if to_regclass('pg_temp._merge_stats') is null then
    create temp table _merge_stats (
      user_id uuid primary key, prof_eps int, prof_mins int, rel_eps_before int, rel_mins_before int
    ) on commit drop;
  end if;
  truncate _merge_ep_map, _merge_stats;

  insert into _merge_ep_map
  select de.id, ce.id
    from episodes de
    left join episodes ce
      on ce.show_id = p_canonical and ce.season_number = de.season_number
     and ce.episode_number = de.episode_number
   where de.show_id = p_dup;

  -- ---- unmatched specials with user data: re-parent the episode itself ----
  -- TV Time numbers some specials TMDB doesn't list (e.g. S0E1-8 on
  -- Adolescence). Their ids stay the same, so history/comments/etc. follow
  -- without being touched, and progress is unaffected (aired_count and
  -- completion only count season_number > 0).
  if to_regclass('pg_temp._merge_movers') is null then
    create temp table _merge_movers (ep bigint primary key) on commit drop;
  end if;
  truncate _merge_movers;
  insert into _merge_movers
  select m.dup_ep
    from _merge_ep_map m join episodes e on e.id = m.dup_ep
   where m.canon_ep is null and e.season_number = 0
     and (exists (select 1 from user_watch_history x where x.episode_id = m.dup_ep)
       or exists (select 1 from ratings x where x.episode_id = m.dup_ep)
       or exists (select 1 from episode_comments x where x.episode_id = m.dup_ep)
       or exists (select 1 from episode_reactions x where x.episode_id = m.dup_ep)
       or exists (select 1 from character_votes x where x.episode_id = m.dup_ep));

  if exists (select 1 from _merge_movers) then
    insert into seasons (show_id, season_number)
    values (p_canonical, 0)
    on conflict (show_id, season_number) do nothing;

    insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
    select p_dup, p_canonical, 'episodes', 'moved_special', to_jsonb(e)
      from episodes e where e.id in (select ep from _merge_movers);

    update episodes e
       set show_id   = p_canonical,
           season_id = (select s.id from seasons s
                         where s.show_id = p_canonical and s.season_number = 0)
     where e.id in (select ep from _merge_movers);

    delete from _merge_ep_map where dup_ep in (select ep from _merge_movers);
  end if;

  -- Stats snapshot for everyone with history on either show: their profile
  -- counters now, and what these two shows currently contribute to them
  -- (same definition as sync_stats_on_watch: distinct episodes, runtime or 45).
  insert into _merge_stats
  select u.user_id, p.stat_episodes, p.stat_minutes,
         count(distinct e.id), coalesce(sum(coalesce(e.runtime_min, 45)), 0)
    from (select distinct h.user_id
            from user_watch_history h join episodes e on e.id = h.episode_id
           where e.show_id in (p_dup, p_canonical)) u
    join profiles p on p.id = u.user_id
    left join lateral (
      select distinct e2.id, e2.runtime_min
        from user_watch_history h2 join episodes e2 on e2.id = h2.episode_id
       where h2.user_id = u.user_id and e2.show_id in (p_dup, p_canonical)
    ) e on true
   group by u.user_id, p.stat_episodes, p.stat_minutes;

  -- ---- watch history ------------------------------------------------------
  with gone as (
    delete from user_watch_history h
     using _merge_ep_map m
     where h.episode_id = m.dup_ep and m.canon_ep is not null
       and exists (select 1 from user_watch_history h2
                    where h2.user_id = h.user_id and h2.episode_id = m.canon_ep
                      and h2.watched_at = h.watched_at)
    returning h.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'user_watch_history', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;

  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'user_watch_history', 'moved', to_jsonb(h)
    from user_watch_history h join _merge_ep_map m on m.dup_ep = h.episode_id;
  update user_watch_history h set episode_id = m.canon_ep
    from _merge_ep_map m where h.episode_id = m.dup_ep;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- ratings (episode-level, then show-level) ----------------------------
  with gone as (
    delete from ratings r using _merge_ep_map m
     where r.episode_id = m.dup_ep
       and exists (select 1 from ratings r2 where r2.user_id = r.user_id
                     and r2.show_id = p_canonical and r2.episode_id = m.canon_ep)
    returning r.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'ratings', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;

  with gone as (
    delete from ratings r
     where r.show_id = p_dup and r.episode_id is null
       and exists (select 1 from ratings r2 where r2.user_id = r.user_id
                     and r2.show_id = p_canonical and r2.episode_id is null)
    returning r.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'ratings', 'deleted_duplicate', to_jsonb(g) from gone g;
  get diagnostics n = row_count; n_dropped := n_dropped + n;

  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'ratings', 'moved', to_jsonb(r) from ratings r where r.show_id = p_dup;
  update ratings r
     set show_id = p_canonical,
         episode_id = case when r.episode_id is null then null
                           else (select m.canon_ep from _merge_ep_map m where m.dup_ep = r.episode_id) end
   where r.show_id = p_dup;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- episode comments (one statement: replies move with their parents) ---
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'episode_comments', 'moved', to_jsonb(x)
    from episode_comments x join _merge_ep_map m on m.dup_ep = x.episode_id;
  update episode_comments x set episode_id = m.canon_ep
    from _merge_ep_map m where x.episode_id = m.dup_ep;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- reactions / character votes ----------------------------------------
  with gone as (
    delete from episode_reactions x using _merge_ep_map m
     where x.episode_id = m.dup_ep
       and exists (select 1 from episode_reactions y where y.user_id = x.user_id
                     and y.episode_id = m.canon_ep and y.reaction = x.reaction)
    returning x.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'episode_reactions', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'episode_reactions', 'moved', to_jsonb(x)
    from episode_reactions x join _merge_ep_map m on m.dup_ep = x.episode_id;
  update episode_reactions x set episode_id = m.canon_ep
    from _merge_ep_map m where x.episode_id = m.dup_ep;

  with gone as (
    delete from character_votes x using _merge_ep_map m
     where x.episode_id = m.dup_ep
       and exists (select 1 from character_votes y where y.user_id = x.user_id and y.episode_id = m.canon_ep)
    returning x.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'character_votes', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'character_votes', 'moved', to_jsonb(x)
    from character_votes x join _merge_ep_map m on m.dup_ep = x.episode_id;
  update character_votes x set episode_id = m.canon_ep
    from _merge_ep_map m where x.episode_id = m.dup_ep;

  -- ---- activities (history of what happened: re-point, never delete) -------
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'activities', 'moved', to_jsonb(a)
    from activities a
   where a.show_id = p_dup or a.episode_id in (select dup_ep from _merge_ep_map);
  update activities a
     set episode_id = (select m.canon_ep from _merge_ep_map m where m.dup_ep = a.episode_id)
   where a.episode_id in (select dup_ep from _merge_ep_map);
  update activities set show_id = p_canonical where show_id = p_dup;

  -- ---- watchlist: one row per user; the more recently updated status wins,
  --      the earliest added_at is kept ------------------------------------
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'watchlist_items', 'merged_into_existing', to_jsonb(c)
    from watchlist_items c
    join watchlist_items d on d.user_id = c.user_id and d.show_id = p_dup
   where c.show_id = p_canonical;
  update watchlist_items c
     set status   = case when d.updated_at > c.updated_at then d.status else c.status end,
         added_at = least(c.added_at, d.added_at)
    from watchlist_items d
   where c.show_id = p_canonical and d.show_id = p_dup and d.user_id = c.user_id;
  with gone as (
    delete from watchlist_items d
     where d.show_id = p_dup
       and exists (select 1 from watchlist_items c where c.user_id = d.user_id and c.show_id = p_canonical)
    returning d.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'watchlist_items', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'watchlist_items', 'moved', to_jsonb(w) from watchlist_items w where w.show_id = p_dup;
  update watchlist_items set show_id = p_canonical where show_id = p_dup;
  get diagnostics n = row_count; n_moved := n_moved + n;

  -- ---- favorites -----------------------------------------------------------
  with gone as (
    delete from favorites d
     where d.show_id = p_dup
       and exists (select 1 from favorites c where c.user_id = d.user_id and c.show_id = p_canonical)
    returning d.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'favorites', 'deleted_duplicate', to_jsonb(g) from gone g;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'favorites', 'moved', to_jsonb(f) from favorites f where f.show_id = p_dup;
  update favorites set show_id = p_canonical where show_id = p_dup;

  -- ---- recommendations: drop pairs that would collide or become self-pairs -
  with gone as (
    delete from show_recommendations r
     where (r.source_show_id = p_dup
            and (r.recommended_show_id = p_canonical
                 or exists (select 1 from show_recommendations r2
                             where r2.source_show_id = p_canonical
                               and r2.recommended_show_id = r.recommended_show_id)))
        or (r.recommended_show_id = p_dup
            and (r.source_show_id = p_canonical
                 or exists (select 1 from show_recommendations r2
                             where r2.recommended_show_id = p_canonical
                               and r2.source_show_id = r.source_show_id)))
    returning r.*
  )
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'show_recommendations', 'deleted_duplicate', to_jsonb(g) from gone g;
  update show_recommendations set source_show_id = p_canonical where source_show_id = p_dup;
  update show_recommendations set recommended_show_id = p_canonical where recommended_show_id = p_dup;

  -- ---- completion rows on the dup are recomputed below ---------------------
  delete from user_completed_shows where show_id = p_dup;

  -- ---- tvdb_id: hand it to the canonical row so future imports land there --
  -- Only between rows of the same type: a TV-series tvdb_id on a movie row
  -- would make a future import try to attach episodes to that movie, which
  -- trg_episodes_not_movie rejects (breaking the whole import).
  select d.tvdb_id into v_dup_tvdb
    from shows d join shows c on c.id = p_canonical
   where d.id = p_dup and d.type = c.type;
  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'shows', 'deleted_dup_show', to_jsonb(s) from shows s where s.id = p_dup;
  update shows set tvdb_id = null where id = p_dup;
  if v_dup_tvdb is not null then
    update shows set tvdb_id = v_dup_tvdb where id = p_canonical and tvdb_id is null;
    -- Canonical already had its own tvdb_id: keep the dup's as an alias so
    -- the importer resolves it here instead of recreating the shell.
    if not found then
      insert into show_tvdb_aliases (tvdb_id, show_id)
      values (v_dup_tvdb, p_canonical)
      on conflict (tvdb_id) do update set show_id = excluded.show_id;
    end if;
  end if;
  -- Aliases that pointed at the dup move with it (same type only; otherwise
  -- they'd cascade away with the dup row, which is the safe outcome).
  update show_tvdb_aliases a
     set show_id = p_canonical
   where a.show_id = p_dup
     and exists (select 1 from shows d join shows c on c.id = p_canonical
                  where d.id = p_dup and d.type = c.type);

  -- Everything with user data has been moved; the rest (shell seasons and
  -- episodes nobody touched) goes with the row.
  delete from shows where id = p_dup;

  -- ---- completion + stats for affected users -------------------------------
  select id, status into v_canon from shows where id = p_canonical;

  with agg as (
    select s.user_id,
           (select count(*) from episodes e
             where e.show_id = p_canonical and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date)) as aired,
           (select count(distinct h.episode_id) from user_watch_history h join episodes e on e.id = h.episode_id
             where h.user_id = s.user_id and e.show_id = p_canonical and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date)) as done
      from _merge_stats s
  )
  insert into user_completed_shows (user_id, show_id)
  select user_id, p_canonical from agg
   where show_is_over(v_canon.status) and aired > 0 and done >= aired
  on conflict do nothing;

  delete from user_completed_shows u
   where u.show_id = p_canonical
     and u.user_id in (select user_id from _merge_stats)
     and not (
       show_is_over(v_canon.status)
       and (select count(*) from episodes e where e.show_id = p_canonical and e.season_number > 0
              and (e.air_date is null or e.air_date <= current_date)) > 0
       and (select count(distinct h.episode_id) from user_watch_history h join episodes e on e.id = h.episode_id
             where h.user_id = u.user_id and e.show_id = p_canonical and e.season_number > 0
               and (e.air_date is null or e.air_date <= current_date))
           >= (select count(*) from episodes e where e.show_id = p_canonical and e.season_number > 0
                 and (e.air_date is null or e.air_date <= current_date))
     );

  insert into show_merge_log (dup_id, canonical_id, tbl, action, row_before)
  select p_dup, p_canonical, 'profiles', 'stats_before', to_jsonb(p)
    from profiles p where p.id in (select user_id from _merge_stats);

  update profiles p
     set stat_episodes   = greatest(0, s.prof_eps  - s.rel_eps_before  + a.eps_after),
         stat_minutes    = greatest(0, s.prof_mins - s.rel_mins_before + a.mins_after),
         stat_completed  = (select count(*) from user_completed_shows c where c.user_id = p.id),
         stats_synced_at = now()
    from _merge_stats s
    cross join lateral (
      select count(*) as eps_after, coalesce(sum(coalesce(x.runtime_min, 45)), 0) as mins_after
        from (select distinct e.id, e.runtime_min
                from user_watch_history h join episodes e on e.id = h.episode_id
               where h.user_id = s.user_id and e.show_id = p_canonical) x
    ) a
   where p.id = s.user_id;

  update show_merge_queue
     set status = 'merged', resolved_at = now(), note = v_preview
   where dup_id = p_dup and canonical_id = p_canonical;

  return jsonb_build_object('dup', p_dup, 'canonical', p_canonical,
                            'rows_moved', n_moved, 'duplicates_dropped', n_dropped,
                            'preview', v_preview);
end $$;


ALTER FUNCTION "public"."merge_duplicate_show"("p_dup" bigint, "p_canonical" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."merge_queued_shows"() RETURNS TABLE("queue_id" bigint, "dup_id" bigint, "canonical_id" bigint, "result" "text", "detail" "jsonb")
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare
  q record;
  v_preview jsonb;
  v_res jsonb;
begin
  for q in select * from show_merge_queue where status = 'pending' order by id loop
    queue_id := q.id; dup_id := q.dup_id; canonical_id := q.canonical_id;
    -- Everything for one pair, preview included, runs inside its own
    -- subtransaction: any error rolls back that pair only and is recorded.
    begin
      v_preview := preview_show_merge(q.dup_id, q.canonical_id);
      if not (v_preview->>'clean')::boolean then
        update show_merge_queue set status = 'needs_review', note = v_preview where id = q.id;
        result := 'needs_review'; detail := v_preview->'blockers';
      else
        v_res := merge_duplicate_show(q.dup_id, q.canonical_id);
        result := 'merged'; detail := v_res - 'preview';
      end if;
    exception when others then
      update show_merge_queue
         set status = 'failed', note = jsonb_build_object('error', sqlerrm, 'state', sqlstate)
       where id = q.id;
      result := 'failed'; detail := jsonb_build_object('error', sqlerrm);
    end;
    return next;
  end loop;
end $$;


ALTER FUNCTION "public"."merge_queued_shows"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."movie_watch_marks_completed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if new.source = 'tvtime_import' then return null; end if;
  insert into watchlist_items (user_id, show_id, status)
  values (new.user_id, new.show_id, 'completed')
  on conflict (user_id, show_id) do update set status = 'completed';
  return null;
end $$;


ALTER FUNCTION "public"."movie_watch_marks_completed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."omdb_backfill_candidates"("p_limit" integer) RETURNS TABLE("id" bigint, "imdb_id" "text")
    LANGUAGE "sql" STABLE
    SET "search_path" TO 'public'
    AS $$
  select s.id, s.imdb_id
    from shows s
   where s.imdb_id is not null and s.imdb_id <> '' and s.omdb_checked_at is null
   order by exists (select 1 from watchlist_items w where w.show_id = s.id) desc, s.id
   limit greatest(1, least(p_limit, 50));
$$;


ALTER FUNCTION "public"."omdb_backfill_candidates"("p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."post_global_message"("p_text" "text", "p_show_id" bigint DEFAULT NULL::bigint) RETURNS bigint
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  insert into public.activities (actor_id, kind, show_id, is_global, metadata)
  values ('00000000-0000-0000-0000-000000000001'::uuid, 'posted_global',
          p_show_id, true, jsonb_build_object('text', p_text))
  returning id;
$$;


ALTER FUNCTION "public"."post_global_message"("p_text" "text", "p_show_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."preview_show_merge"("p_dup" bigint, "p_canonical" bigint) RETURNS "jsonb"
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO 'public'
    AS $$
declare
  d record;
  c record;
  v jsonb;
  v_blockers text[] := '{}';
begin
  select id, name, type, tvdb_id, tmdb_id into d from shows where id = p_dup;
  select id, name, type, tvdb_id, tmdb_id, status into c from shows where id = p_canonical;

  if d.id is null then v_blockers := array_append(v_blockers, 'dup show does not exist'::text); end if;
  if c.id is null then v_blockers := array_append(v_blockers, 'canonical show does not exist'::text); end if;
  if p_dup = p_canonical then v_blockers := array_append(v_blockers, 'dup and canonical are the same row'::text); end if;
  if d.id is null or c.id is null or p_dup = p_canonical then
    return jsonb_build_object('clean', false, 'blockers', to_jsonb(v_blockers));
  end if;

  with ep_map as (
    select de.id as dup_ep, ce.id as canon_ep, de.season_number as s, de.episode_number as e
      from episodes de
      left join episodes ce
        on ce.show_id = p_canonical
       and ce.season_number = de.season_number
       and ce.episode_number = de.episode_number
     where de.show_id = p_dup
  ),
  ep_deps as (
    select m.*,
           (select count(*) from user_watch_history h where h.episode_id = m.dup_ep) as history,
           (select count(*) from ratings r where r.episode_id = m.dup_ep)            as ratings,
           (select count(*) from episode_comments x where x.episode_id = m.dup_ep)   as comments,
           (select count(*) from episode_reactions x where x.episode_id = m.dup_ep)  as reactions,
           (select count(*) from character_votes x where x.episode_id = m.dup_ep)    as votes
      from ep_map m
  ),
  blocking as (
    select * from ep_deps where history + ratings + comments + reactions + votes > 0
  )
  select jsonb_build_object(
    'dup',       jsonb_build_object('id', d.id, 'name', d.name, 'type', d.type, 'tvdb_id', d.tvdb_id),
    'canonical', jsonb_build_object('id', c.id, 'name', c.name, 'type', c.type, 'tvdb_id', c.tvdb_id,
                                    'tmdb_id', c.tmdb_id, 'status', c.status),
    'dup_episodes',                 (select count(*) from ep_map),
    'canonical_episodes',           (select count(*) from episodes where show_id = p_canonical),
    'episodes_with_user_data',      (select count(*) from blocking),
    -- Season-0 specials with user data and no match are MOVED onto the
    -- canonical show (see merge_duplicate_show), so only regular episodes block.
    'unmatched_with_user_data',     (select count(*) from blocking where canon_ep is null and s > 0),
    'specials_to_move',             (select count(*) from blocking where canon_ep is null and s = 0),
    'unmatched_sample',             (select jsonb_agg(format('S%sE%s', s, e) order by s, e)
                                       from (select * from blocking where canon_ep is null and s > 0
                                              order by s, e limit 10) u),
    'history_rows',                 (select coalesce(sum(history), 0) from blocking),
    'history_duplicates_to_drop',   (select count(*) from user_watch_history h
                                       join ep_map m on m.dup_ep = h.episode_id
                                      where m.canon_ep is not null
                                        and exists (select 1 from user_watch_history h2
                                                     where h2.user_id = h.user_id
                                                       and h2.episode_id = m.canon_ep
                                                       and h2.watched_at = h.watched_at)),
    'history_users',                (select count(distinct h.user_id) from user_watch_history h
                                       join ep_map m on m.dup_ep = h.episode_id),
    'watchlist_rows',               (select count(*) from watchlist_items where show_id = p_dup),
    'watchlist_users_with_both',    (select count(*) from watchlist_items w
                                      where w.show_id = p_dup
                                        and exists (select 1 from watchlist_items w2
                                                     where w2.user_id = w.user_id and w2.show_id = p_canonical)),
    'favorites_rows',               (select count(*) from favorites where show_id = p_dup),
    'show_ratings_rows',            (select count(*) from ratings where show_id = p_dup and episode_id is null),
    'movie_watch_rows',             (select count(*) from user_movie_watches where show_id = p_dup)
  ) into v;

  if (v->>'unmatched_with_user_data')::int > 0 then
    v_blockers := array_append(v_blockers, 'episodes with user data have no S/E match on the canonical show'::text);
  end if;
  if (v->>'movie_watch_rows')::int > 0 then
    v_blockers := array_append(v_blockers, 'dup has movie watches (movie merges are not supported)'::text);
  end if;
  if (v->>'history_rows')::int > 0 and (v->>'canonical_episodes')::int = 0 then
    v_blockers := array_append(v_blockers, 'canonical has no episodes yet (not enriched?)'::text);
  end if;

  return v || jsonb_build_object('clean', cardinality(v_blockers) = 0,
                                 'blockers', to_jsonb(v_blockers));
end $$;


ALTER FUNCTION "public"."preview_show_merge"("p_dup" bigint, "p_canonical" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."recompute_user_movie_stats"("p_user_id" "uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  update profiles
     set stat_movies = (select count(distinct w.show_id)
                          from user_movie_watches w
                         where w.user_id = p_user_id),
         stat_movie_minutes = coalesce((select sum(coalesce(s.runtime_min, 0))
                                          from user_movie_watches w
                                          join shows s on s.id = w.show_id
                                         where w.user_id = p_user_id), 0),
         stats_synced_at = now()
   where id = p_user_id;
$$;


ALTER FUNCTION "public"."recompute_user_movie_stats"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."recompute_user_stats"("p_user_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  delete from public.user_completed_shows where user_id = p_user_id;
  insert into public.user_completed_shows(user_id, show_id)
  select p_user_id, s.id
    from public.shows s
   where s.type = 'tv'
     and public.show_is_over(s.status)   -- CHANGED (0025)
     and (select count(*) from public.episodes e2
           where e2.show_id=s.id and e2.season_number>0
             and (e2.air_date is null or e2.air_date<=current_date)) > 0
     and (select count(*) from public.episodes e2
           where e2.show_id=s.id and e2.season_number>0
             and (e2.air_date is null or e2.air_date<=current_date))
      <= (select count(distinct h.episode_id) from public.user_watch_history h
            join public.episodes e3 on e3.id=h.episode_id
           where h.user_id=p_user_id and e3.show_id=s.id and e3.season_number>0
             and (e3.air_date is null or e3.air_date<=current_date))
  on conflict do nothing;

  update public.profiles p set
    stat_episodes  = (select count(distinct h.episode_id)
                        from public.user_watch_history h where h.user_id=p_user_id),
    stat_minutes   = (select coalesce(sum(coalesce(e.runtime_min,45)),0) from public.episodes e
                       where e.id in (select distinct h.episode_id
                                        from public.user_watch_history h where h.user_id=p_user_id)),
    stat_completed = (select count(*) from public.user_completed_shows c where c.user_id=p_user_id),
    stats_synced_at = now()
  where p.id = p_user_id;
end $$;


ALTER FUNCTION "public"."recompute_user_stats"("p_user_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."refuel_reenrichment"("p_stale_days" integer DEFAULT 7, "p_limit" integer DEFAULT 500) RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_count integer;
begin
  with due as (
    select id
      from public.shows
     where type = 'tv'
       -- Only shows that have SUCCEEDED before. This is the line that makes
       -- resetting attempts safe: retired never-matched shows have
       -- enriched_at IS NULL and are excluded here, so they stay retired.
       and enriched_at is not null
       -- Only shows that can gain new seasons. Ended/Canceled cannot, so
       -- refreshing them spends TMDB budget for nothing.
       and (status is null or status = 'Continuing')
       -- Not already queued (don't disturb an in-flight enrichment).
       and needs_enrichment = false
       -- Due for a check. On the FIRST ever run last_refresh_check is NULL for
       -- every show, so anchor staleness to enriched_at instead — a show
       -- enriched recently has fresh data and isn't due, even though this
       -- system has never "checked" it. coalesce makes the very first refuel
       -- behave like every subsequent one instead of flagging the whole
       -- catalog at once. (Verified: caught only by running it for real.)
       and coalesce(last_refresh_check, enriched_at)
             < now() - make_interval(days => p_stale_days)
     order by coalesce(last_refresh_check, enriched_at) asc, enriched_at asc
     limit greatest(1, p_limit)
  )
  update public.shows s
     set needs_enrichment = true,
         enrichment_attempts = 0,          -- required; safe due to the predicate above
         enrichment_error = null,
         last_refresh_check = now()
    from due
   where s.id = due.id;

  get diagnostics v_count = row_count;
  return v_count;
end $$;


ALTER FUNCTION "public"."refuel_reenrichment"("p_stale_days" integer, "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."resync_completion_on_status_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_aired bigint;
begin
  select count(*) into v_aired
    from public.episodes e
   where e.show_id = new.id and e.season_number > 0
     and (e.air_date is null or e.air_date <= current_date);

  if public.show_is_over(new.status) and v_aired > 0 then
    insert into public.user_completed_shows (user_id, show_id)
    select h.user_id, new.id
      from public.user_watch_history h
      join public.episodes e on e.id = h.episode_id
     where e.show_id = new.id and e.season_number > 0
       and (e.air_date is null or e.air_date <= current_date)
     group by h.user_id
    having count(distinct h.episode_id) >= v_aired
    on conflict do nothing;
  else
    -- Show resumed (or status went unknown): nobody has "finished" it.
    delete from public.user_completed_shows where show_id = new.id;
  end if;

  -- Deliberately NO activity emission here: the user didn't do anything, the
  -- show ended. A feed card for a series someone last touched months ago
  -- reads as noise, and one ending show would emit one card per watcher.
  update public.profiles p
     set stat_completed = (select count(*) from public.user_completed_shows c
                            where c.user_id = p.id),
         stats_synced_at = now()
   where p.id in (select distinct h.user_id
                    from public.user_watch_history h
                    join public.episodes e on e.id = h.episode_id
                   where e.show_id = new.id);
  return null;
end $$;


ALTER FUNCTION "public"."resync_completion_on_status_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_show_tmdb"("p_show" bigint, "p_tmdb_id" integer, "p_type" "text") RETURNS "text"
    LANGUAGE "plpgsql"
    SET "search_path" TO 'public'
    AS $$
declare v_holder bigint; v_name text;
begin
  if p_type not in ('tv', 'movie') then raise exception 'Invalid type %', p_type; end if;
  select name into v_name from shows where id = p_show;
  if v_name is null then raise exception 'show % does not exist', p_show; end if;

  select id into v_holder from shows
   where tmdb_id = p_tmdb_id and type = p_type and id <> p_show;
  if v_holder is not null then
    insert into show_merge_queue (dup_id, canonical_id, tmdb_id, media, dup_name, canonical_name)
    select p_show, v_holder, p_tmdb_id, p_type, v_name, (select name from shows where id = v_holder)
    on conflict (dup_id) do update
      set canonical_id = excluded.canonical_id, tmdb_id = excluded.tmdb_id,
          media = excluded.media, canonical_name = excluded.canonical_name,
          status = 'pending', note = null, resolved_at = null;
    update shows set needs_enrichment = false,
           enrichment_error = format('duplicate_of:%s (tmdb %s) — queued for merge', v_holder, p_tmdb_id)
     where id = p_show;
    return format('queued: %s -> %s', p_show, v_holder);
  end if;

  -- type change goes through trg_shows_type_flip_guard (refuses tv->movie
  -- when episodes exist), which is the protection we want here.
  update shows
     set tmdb_id = p_tmdb_id, type = p_type,
         needs_enrichment = true, enrichment_attempts = 0, enrichment_error = null
   where id = p_show;
  delete from show_merge_queue where dup_id = p_show and status <> 'merged';
  return format('pinned: %s -> %s %s (re-enrichment queued)', p_show, p_type, p_tmdb_id);
end $$;


ALTER FUNCTION "public"."set_show_tmdb"("p_show" bigint, "p_tmdb_id" integer, "p_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."show_is_over"("p_status" "text") RETURNS boolean
    LANGUAGE "sql" IMMUTABLE PARALLEL SAFE
    AS $$ select coalesce(p_status in ('Ended', 'Canceled'), false) $$;


ALTER FUNCTION "public"."show_is_over"("p_status" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."slugify_username"("p_raw" "text") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    AS $_$
  select nullif(regexp_replace(
           regexp_replace(lower(coalesce(p_raw,'')), '[^a-z0-9_]+', '_', 'g'),
           '^_+|_+$', '', 'g'), '');
$_$;


ALTER FUNCTION "public"."slugify_username"("p_raw" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_stats_on_movie_watch"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  if tg_op = 'INSERT' then
    update profiles
       set stat_movie_minutes = stat_movie_minutes
           + coalesce((select runtime_min from shows where id = new.show_id), 0)
     where id = new.user_id;

    if not exists (select 1 from user_movie_watches
                    where user_id = new.user_id
                      and show_id = new.show_id
                      and id <> new.id) then
      update profiles set stat_movies = stat_movies + 1 where id = new.user_id;
    end if;
    return null;
  else -- DELETE
    update profiles
       set stat_movie_minutes = stat_movie_minutes
           - coalesce((select runtime_min from shows where id = old.show_id), 0)
     where id = old.user_id;

    if not exists (select 1 from user_movie_watches
                    where user_id = old.user_id
                      and show_id = old.show_id) then
      update profiles set stat_movies = stat_movies - 1 where id = old.user_id;
    end if;
    return null;
  end if;
end $$;


ALTER FUNCTION "public"."sync_stats_on_movie_watch"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_stats_on_watch"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare v_user uuid; v_ep bigint; v_show bigint; v_mins int;
        v_still boolean; v_aired bigint; v_done bigint; v_is boolean;
        v_over boolean; v_inserted int;
begin
  v_user := coalesce(new.user_id, old.user_id);
  v_ep   := coalesce(new.episode_id, old.episode_id);
  select e.show_id, coalesce(e.runtime_min,45) into v_show, v_mins
    from public.episodes e where e.id=v_ep;
  if v_show is null then return coalesce(new,old); end if;

  select exists (select 1 from public.user_watch_history h
                  where h.user_id=v_user and h.episode_id=v_ep) into v_still;

  -- Episode/minute counters: UNCHANGED from 0017.
  if tg_op='INSERT' then
    if (select count(*) from public.user_watch_history h
         where h.user_id=v_user and h.episode_id=v_ep)=1 then
      update public.profiles set stat_episodes=stat_episodes+1,
             stat_minutes=stat_minutes+v_mins, stats_synced_at=now() where id=v_user;
    end if;
  elsif tg_op='DELETE' and not v_still then
    update public.profiles set stat_episodes=greatest(0,stat_episodes-1),
           stat_minutes=greatest(0,stat_minutes-v_mins), stats_synced_at=now() where id=v_user;
  end if;

  select public.show_is_over(s.status) into v_over
    from public.shows s where s.id = v_show;

  select (select count(*) from public.episodes e2
           where e2.show_id=v_show and e2.season_number>0
             and (e2.air_date is null or e2.air_date<=current_date)),
         (select count(distinct h.episode_id) from public.user_watch_history h
            join public.episodes e3 on e3.id=h.episode_id
           where h.user_id=v_user and e3.show_id=v_show and e3.season_number>0
             and (e3.air_date is null or e3.air_date<=current_date))
    into v_aired, v_done;

  -- CHANGED: finishing requires the show to actually be over. Being caught up
  -- on a Continuing show is a different (and already-modelled) concept —
  -- get_watchlist_overview computes a 'caught_up' segment independently.
  v_is := (v_over and v_aired>0 and v_done>=v_aired);

  if v_is then
    insert into public.user_completed_shows(user_id, show_id)
      values (v_user, v_show) on conflict do nothing;
    get diagnostics v_inserted = row_count;

    -- Emission lives HERE, immediately after the write it depends on, so it
    -- can't read stale state the way the separate emit trigger did. ROW_COUNT
    -- makes it a true edge trigger: the row can only be inserted once until
    -- something removes it, so no time-window guard is needed and rewatches
    -- are silent. tg_op guard keeps un-watching from ever emitting.
    if v_inserted = 1 and tg_op = 'INSERT' then
      insert into public.activities (actor_id, kind, show_id, created_at)
      -- clock_timestamp(), not now(): the sibling watched_episode card was
      -- written earlier in this same transaction with now(), so an identical
      -- timestamp would make feed ordering between them arbitrary.
      values (v_user, 'completed_show', v_show, clock_timestamp());
    end if;
  else
    delete from public.user_completed_shows where user_id=v_user and show_id=v_show;
  end if;

  update public.profiles p
     set stat_completed = (select count(*) from public.user_completed_shows c where c.user_id=v_user)
   where p.id = v_user;

  return coalesce(new,old);
end $$;


ALTER FUNCTION "public"."sync_stats_on_watch"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."universal_search"("p_query" "text", "p_limit" integer DEFAULT 5) RETURNS TABLE("kind" "text", "entity_id" "text", "title" "text", "subtitle" "text", "image_url" "text", "show_type" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  with q as (select btrim(p_query) as term),
  prof as (
    select 'profile'::text as kind, p.id::text as entity_id,
           coalesce(nullif(trim(p.display_name),''), p.username::text) as title,
           '@' || p.username::text as subtitle,
           p.avatar_url as image_url, null::text as show_type,
           greatest(similarity(coalesce(p.display_name,''), (select term from q)),
                    similarity(p.username::text, (select term from q))) as score
      from public.profiles p, q
     where q.term <> ''
       and (p.username::text ilike '%'||q.term||'%'
            or coalesce(p.display_name,'') ilike '%'||q.term||'%')
     order by score desc limit greatest(1, least(p_limit,10))
  ),
  shw as (
    select 'show'::text as kind, s.id::text as entity_id, s.name as title,
           coalesce(substring(s.first_air_date::text,1,4),'') as subtitle,
           s.poster_path as image_url, s.type as show_type,
           similarity(s.name, (select term from q)) as score
      from public.shows s, q
     where q.term <> '' and s.name ilike '%'||q.term||'%'
     order by score desc, s.id desc limit greatest(1, least(p_limit,10))
  )
  select kind, entity_id, title, subtitle, image_url, show_type from prof
  union all
  select kind, entity_id, title, subtitle, image_url, show_type from shw;
$$;


ALTER FUNCTION "public"."universal_search"("p_query" "text", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."unmark_season_watched"("p_season_id" bigint) RETURNS integer
    LANGUAGE "sql"
    SET "search_path" TO 'public'
    AS $$
  with del as (
    delete from public.user_watch_history h
     using public.episodes e
     where e.id = h.episode_id
       and h.user_id = auth.uid()
       and e.season_id = p_season_id
    returning 1
  )
  select coalesce(count(*), 0)::integer from del;
$$;


ALTER FUNCTION "public"."unmark_season_watched"("p_season_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."watch_event_marks_watching"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
begin
  insert into public.watchlist_items (user_id, show_id, status)
  select new.user_id, e.show_id, 'watching'
    from public.episodes e
   where e.id = new.episode_id
  on conflict (user_id, show_id)
  do update set status = 'watching'
        where watchlist_items.status is distinct from 'watching';
  return new;
end;
$$;


ALTER FUNCTION "public"."watch_event_marks_watching"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."activities" (
    "id" bigint NOT NULL,
    "actor_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "show_id" bigint,
    "episode_id" bigint,
    "target_user" "uuid",
    "metadata" "jsonb",
    "is_global" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "activities_kind_check" CHECK (("kind" = ANY (ARRAY['watched_episode'::"text", 'completed_show'::"text", 'rated_show'::"text", 'favorited_show'::"text", 'commented_episode'::"text", 'followed_user'::"text", 'posted_global'::"text", 'watched_movie'::"text"])))
);


ALTER TABLE "public"."activities" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."activities_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."activities_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."activities_id_seq" OWNED BY "public"."activities"."id";



CREATE TABLE IF NOT EXISTS "public"."activity_comments" (
    "id" bigint NOT NULL,
    "activity_id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "content" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "activity_comments_content_check" CHECK ((("char_length"("content") >= 1) AND ("char_length"("content") <= 2000)))
);


ALTER TABLE "public"."activity_comments" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."activity_comments_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."activity_comments_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."activity_comments_id_seq" OWNED BY "public"."activity_comments"."id";



CREATE TABLE IF NOT EXISTS "public"."character_votes" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "episode_id" bigint NOT NULL,
    "character_name" "text" NOT NULL,
    "character_normalized" "text" GENERATED ALWAYS AS ("lower"("btrim"("character_name"))) STORED,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "votes_name_chk" CHECK ((("char_length"("btrim"("character_name")) >= 1) AND ("char_length"("btrim"("character_name")) <= 80)))
);


ALTER TABLE "public"."character_votes" OWNER TO "postgres";


ALTER TABLE "public"."character_votes" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."character_votes_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."episode_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "episode_id" bigint NOT NULL,
    "parent_id" "uuid",
    "content" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "deleted_at" timestamp with time zone,
    CONSTRAINT "comments_length_chk" CHECK (("char_length"("content") <= 2000)),
    CONSTRAINT "comments_present_chk" CHECK ((("deleted_at" IS NOT NULL) OR ("char_length"("btrim"("content")) >= 1)))
);


ALTER TABLE "public"."episode_comments" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."episode_reactions" (
    "user_id" "uuid" NOT NULL,
    "episode_id" bigint NOT NULL,
    "reaction" "public"."reaction_type" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."episode_reactions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."episodes" (
    "id" bigint NOT NULL,
    "show_id" bigint NOT NULL,
    "season_id" bigint,
    "tvdb_id" integer,
    "tmdb_id" integer,
    "season_number" integer NOT NULL,
    "episode_number" integer NOT NULL,
    "name" "text",
    "overview" "text",
    "air_date" "date",
    "runtime_min" integer,
    "still_path" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "episodes_episode_number_check" CHECK (("episode_number" >= 0)),
    CONSTRAINT "episodes_season_number_check" CHECK (("season_number" >= 0))
);


ALTER TABLE "public"."episodes" OWNER TO "postgres";


ALTER TABLE "public"."episodes" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."episodes_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."favorites" (
    "user_id" "uuid" NOT NULL,
    "show_id" bigint NOT NULL,
    "position" smallint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "favorites_position_check" CHECK ((("position" >= 1) AND ("position" <= 5)))
);


ALTER TABLE "public"."favorites" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."follows" (
    "follower_id" "uuid" NOT NULL,
    "following_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "follows_no_self" CHECK (("follower_id" <> "following_id"))
);


ALTER TABLE "public"."follows" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."import_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "source" "text" DEFAULT 'tvtime'::"text" NOT NULL,
    "status" "public"."import_job_status" DEFAULT 'pending'::"public"."import_job_status" NOT NULL,
    "file_name" "text",
    "file_size_bytes" bigint,
    "phase" "text",
    "rows_parsed" integer DEFAULT 0 NOT NULL,
    "shows_imported" integer DEFAULT 0 NOT NULL,
    "episodes_imported" integer DEFAULT 0 NOT NULL,
    "watches_imported" integer DEFAULT 0 NOT NULL,
    "watchlist_imported" integer DEFAULT 0 NOT NULL,
    "ratings_imported" integer DEFAULT 0 NOT NULL,
    "rows_failed" integer DEFAULT 0 NOT NULL,
    "error_message" "text",
    "started_at" timestamp with time zone,
    "finished_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."import_jobs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."import_row_errors" (
    "id" bigint NOT NULL,
    "job_id" "uuid" NOT NULL,
    "source_file" "text",
    "line_number" integer,
    "raw_row" "jsonb",
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."import_row_errors" OWNER TO "postgres";


ALTER TABLE "public"."import_row_errors" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."import_row_errors_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."platform_admins" (
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."platform_admins" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."premiere_notifications_sent" (
    "user_id" "uuid" NOT NULL,
    "episode_id" bigint NOT NULL,
    "sent_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."premiere_notifications_sent" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "username" "public"."citext",
    "display_name" "text",
    "avatar_url" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "bio" character varying(150),
    "stat_episodes" bigint DEFAULT 0 NOT NULL,
    "stat_minutes" bigint DEFAULT 0 NOT NULL,
    "stat_completed" bigint DEFAULT 0 NOT NULL,
    "stats_synced_at" timestamp with time zone,
    "stat_movies" bigint DEFAULT 0 NOT NULL,
    "stat_movie_minutes" bigint DEFAULT 0 NOT NULL,
    "notify_premieres" boolean DEFAULT false NOT NULL,
    CONSTRAINT "profiles_bio_len_chk" CHECK ((("bio" IS NULL) OR ("char_length"(("bio")::"text") <= 150))),
    CONSTRAINT "profiles_username_format_chk" CHECK ((("username" IS NULL) OR ("username" OPERATOR("public".~) '^[a-z0-9_]{3,20}$'::"public"."citext")))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rate_limit_hits" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "bucket" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."rate_limit_hits" OWNER TO "postgres";


ALTER TABLE "public"."rate_limit_hits" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."rate_limit_hits_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."ratings" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "show_id" bigint NOT NULL,
    "episode_id" bigint,
    "rating" numeric(3,1) NOT NULL,
    "rated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "ratings_rating_check" CHECK ((("rating" >= (0)::numeric) AND ("rating" <= (10)::numeric)))
);


ALTER TABLE "public"."ratings" OWNER TO "postgres";


ALTER TABLE "public"."ratings" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."ratings_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."seasons" (
    "id" bigint NOT NULL,
    "show_id" bigint NOT NULL,
    "season_number" integer NOT NULL,
    "name" "text",
    "overview" "text",
    "air_date" "date",
    "poster_path" "text",
    "episode_count" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "seasons_season_number_check" CHECK (("season_number" >= 0))
);


ALTER TABLE "public"."seasons" OWNER TO "postgres";


ALTER TABLE "public"."seasons" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."seasons_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."show_merge_log" (
    "id" bigint NOT NULL,
    "dup_id" bigint NOT NULL,
    "canonical_id" bigint NOT NULL,
    "tbl" "text" NOT NULL,
    "action" "text" NOT NULL,
    "row_before" "jsonb",
    "logged_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."show_merge_log" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."show_merge_log_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."show_merge_log_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."show_merge_log_id_seq" OWNED BY "public"."show_merge_log"."id";



CREATE TABLE IF NOT EXISTS "public"."show_merge_queue" (
    "id" bigint NOT NULL,
    "dup_id" bigint NOT NULL,
    "canonical_id" bigint NOT NULL,
    "tmdb_id" integer,
    "media" "text",
    "dup_name" "text",
    "canonical_name" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "note" "jsonb",
    "detected_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    CONSTRAINT "show_merge_queue_not_self" CHECK (("dup_id" <> "canonical_id")),
    CONSTRAINT "show_merge_queue_status_chk" CHECK (("status" = ANY (ARRAY['pending'::"text", 'merged'::"text", 'needs_review'::"text", 'skipped'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."show_merge_queue" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."show_merge_queue_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."show_merge_queue_id_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."show_merge_queue_id_seq" OWNED BY "public"."show_merge_queue"."id";



CREATE TABLE IF NOT EXISTS "public"."show_recommendations" (
    "id" bigint NOT NULL,
    "source_show_id" bigint NOT NULL,
    "recommended_show_id" bigint NOT NULL,
    "confidence_score" numeric(3,2) NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "recs_no_self_chk" CHECK (("source_show_id" <> "recommended_show_id")),
    CONSTRAINT "show_recommendations_confidence_score_check" CHECK ((("confidence_score" >= (0)::numeric) AND ("confidence_score" <= (1)::numeric))),
    CONSTRAINT "show_recommendations_reason_check" CHECK ((("char_length"("btrim"("reason")) >= 1) AND ("char_length"("btrim"("reason")) <= 500)))
);


ALTER TABLE "public"."show_recommendations" OWNER TO "postgres";


ALTER TABLE "public"."show_recommendations" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."show_recommendations_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."show_tvdb_aliases" (
    "tvdb_id" integer NOT NULL,
    "show_id" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."show_tvdb_aliases" OWNER TO "postgres";


ALTER TABLE "public"."shows" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."shows_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."user_completed_shows" (
    "user_id" "uuid" NOT NULL,
    "show_id" bigint NOT NULL
);


ALTER TABLE "public"."user_completed_shows" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."user_movie_watches" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "show_id" bigint NOT NULL,
    "watched_at" timestamp with time zone NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_movie_watches" OWNER TO "postgres";


ALTER TABLE "public"."user_movie_watches" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."user_movie_watches_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."user_watch_history" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "episode_id" bigint NOT NULL,
    "watched_at" timestamp with time zone NOT NULL,
    "source" "text" DEFAULT 'manual'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."user_watch_history" OWNER TO "postgres";


ALTER TABLE "public"."user_watch_history" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."user_watch_history_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."watchlist_items" (
    "id" bigint NOT NULL,
    "user_id" "uuid" NOT NULL,
    "show_id" bigint NOT NULL,
    "status" "public"."watchlist_status" DEFAULT 'watching'::"public"."watchlist_status" NOT NULL,
    "added_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."watchlist_items" OWNER TO "postgres";


ALTER TABLE "public"."watchlist_items" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."watchlist_items_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



ALTER TABLE ONLY "public"."activities" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."activities_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."activity_comments" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."activity_comments_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."show_merge_log" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."show_merge_log_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."show_merge_queue" ALTER COLUMN "id" SET DEFAULT "nextval"('"public"."show_merge_queue_id_seq"'::"regclass");



ALTER TABLE ONLY "public"."activities"
    ADD CONSTRAINT "activities_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."activity_comments"
    ADD CONSTRAINT "activity_comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."character_votes"
    ADD CONSTRAINT "character_votes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."episode_comments"
    ADD CONSTRAINT "comments_id_episode_uniq" UNIQUE ("id", "episode_id");



ALTER TABLE ONLY "public"."episode_comments"
    ADD CONSTRAINT "episode_comments_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."episode_reactions"
    ADD CONSTRAINT "episode_reactions_pkey" PRIMARY KEY ("user_id", "episode_id", "reaction");



ALTER TABLE ONLY "public"."episodes"
    ADD CONSTRAINT "episodes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."episodes"
    ADD CONSTRAINT "episodes_show_se_uniq" UNIQUE ("show_id", "season_number", "episode_number");



ALTER TABLE ONLY "public"."favorites"
    ADD CONSTRAINT "favorites_pkey" PRIMARY KEY ("user_id", "show_id");



ALTER TABLE ONLY "public"."favorites"
    ADD CONSTRAINT "favorites_user_id_position_key" UNIQUE ("user_id", "position");



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_pkey" PRIMARY KEY ("follower_id", "following_id");



ALTER TABLE ONLY "public"."import_jobs"
    ADD CONSTRAINT "import_jobs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."import_row_errors"
    ADD CONSTRAINT "import_row_errors_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_movie_watches"
    ADD CONSTRAINT "movie_watches_dedupe_uniq" UNIQUE ("user_id", "show_id", "watched_at");



ALTER TABLE ONLY "public"."platform_admins"
    ADD CONSTRAINT "platform_admins_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."premiere_notifications_sent"
    ADD CONSTRAINT "premiere_notifications_sent_pkey" PRIMARY KEY ("user_id", "episode_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_username_key" UNIQUE ("username");



ALTER TABLE ONLY "public"."rate_limit_hits"
    ADD CONSTRAINT "rate_limit_hits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ratings"
    ADD CONSTRAINT "ratings_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."ratings"
    ADD CONSTRAINT "ratings_user_target_uniq" UNIQUE NULLS NOT DISTINCT ("user_id", "show_id", "episode_id");



ALTER TABLE ONLY "public"."show_recommendations"
    ADD CONSTRAINT "recs_pair_uniq" UNIQUE ("source_show_id", "recommended_show_id");



ALTER TABLE ONLY "public"."seasons"
    ADD CONSTRAINT "seasons_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."seasons"
    ADD CONSTRAINT "seasons_show_season_uniq" UNIQUE ("show_id", "season_number");



ALTER TABLE ONLY "public"."show_merge_log"
    ADD CONSTRAINT "show_merge_log_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."show_merge_queue"
    ADD CONSTRAINT "show_merge_queue_dup_uniq" UNIQUE ("dup_id");



ALTER TABLE ONLY "public"."show_merge_queue"
    ADD CONSTRAINT "show_merge_queue_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."show_recommendations"
    ADD CONSTRAINT "show_recommendations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."show_tvdb_aliases"
    ADD CONSTRAINT "show_tvdb_aliases_pkey" PRIMARY KEY ("tvdb_id");



ALTER TABLE ONLY "public"."shows"
    ADD CONSTRAINT "shows_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."shows"
    ADD CONSTRAINT "shows_slug_key" UNIQUE ("slug");



ALTER TABLE ONLY "public"."shows"
    ADD CONSTRAINT "shows_tvdb_id_key" UNIQUE ("tvdb_id");



ALTER TABLE ONLY "public"."user_completed_shows"
    ADD CONSTRAINT "user_completed_shows_pkey" PRIMARY KEY ("user_id", "show_id");



ALTER TABLE ONLY "public"."user_movie_watches"
    ADD CONSTRAINT "user_movie_watches_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."user_watch_history"
    ADD CONSTRAINT "user_watch_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."character_votes"
    ADD CONSTRAINT "votes_one_per_episode_uniq" UNIQUE ("user_id", "episode_id");



ALTER TABLE ONLY "public"."user_watch_history"
    ADD CONSTRAINT "watch_history_dedupe_uniq" UNIQUE ("user_id", "episode_id", "watched_at");



ALTER TABLE ONLY "public"."watchlist_items"
    ADD CONSTRAINT "watchlist_items_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."watchlist_items"
    ADD CONSTRAINT "watchlist_user_show_uniq" UNIQUE ("user_id", "show_id");



CREATE INDEX "activities_actor_time_idx" ON "public"."activities" USING "btree" ("actor_id", "created_at" DESC);



CREATE INDEX "activities_collapse_idx" ON "public"."activities" USING "btree" ("actor_id", "kind", "show_id", "created_at" DESC);



CREATE INDEX "activities_global_time_idx" ON "public"."activities" USING "btree" ("created_at" DESC) WHERE "is_global";



CREATE INDEX "activities_target_idx" ON "public"."activities" USING "btree" ("target_user", "created_at" DESC) WHERE ("target_user" IS NOT NULL);



CREATE INDEX "activity_comments_activity_idx" ON "public"."activity_comments" USING "btree" ("activity_id", "created_at");



CREATE INDEX "activity_comments_user_time_idx" ON "public"."activity_comments" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "comments_replies_idx" ON "public"."episode_comments" USING "btree" ("parent_id", "created_at") WHERE ("parent_id" IS NOT NULL);



CREATE INDEX "comments_toplevel_idx" ON "public"."episode_comments" USING "btree" ("episode_id", "created_at" DESC) WHERE ("parent_id" IS NULL);



CREATE INDEX "comments_user_idx" ON "public"."episode_comments" USING "btree" ("user_id");



CREATE INDEX "episode_comments_user_time_idx" ON "public"."episode_comments" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "episodes_air_date_idx" ON "public"."episodes" USING "btree" ("air_date");



CREATE INDEX "episodes_calendar_idx" ON "public"."episodes" USING "btree" ("air_date", "show_id") WHERE (("air_date" IS NOT NULL) AND ("season_number" > 0));



CREATE UNIQUE INDEX "episodes_season_episode_uniq" ON "public"."episodes" USING "btree" ("season_id", "episode_number");



CREATE INDEX "episodes_show_id_idx" ON "public"."episodes" USING "btree" ("show_id", "season_number", "episode_number");



CREATE INDEX "episodes_tvdb_id_idx" ON "public"."episodes" USING "btree" ("tvdb_id");



CREATE INDEX "favorites_user_idx" ON "public"."favorites" USING "btree" ("user_id", "position");



CREATE INDEX "follows_follower_time_idx" ON "public"."follows" USING "btree" ("follower_id", "created_at" DESC);



CREATE INDEX "follows_following_idx" ON "public"."follows" USING "btree" ("following_id");



CREATE INDEX "import_jobs_user_idx" ON "public"."import_jobs" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "import_row_errors_job_idx" ON "public"."import_row_errors" USING "btree" ("job_id");



CREATE INDEX "movie_watches_show_idx" ON "public"."user_movie_watches" USING "btree" ("show_id");



CREATE INDEX "movie_watches_user_show_idx" ON "public"."user_movie_watches" USING "btree" ("user_id", "show_id");



CREATE INDEX "movie_watches_user_time_idx" ON "public"."user_movie_watches" USING "btree" ("user_id", "watched_at" DESC);



CREATE INDEX "profiles_display_trgm_idx" ON "public"."profiles" USING "gin" ("display_name" "public"."gin_trgm_ops");



CREATE INDEX "profiles_username_trgm_idx" ON "public"."profiles" USING "gin" ((("username")::"text") "public"."gin_trgm_ops");



CREATE INDEX "rate_limit_hits_lookup_idx" ON "public"."rate_limit_hits" USING "btree" ("user_id", "bucket", "created_at");



CREATE INDEX "ratings_episode_idx" ON "public"."ratings" USING "btree" ("episode_id") WHERE ("episode_id" IS NOT NULL);



CREATE INDEX "ratings_show_idx" ON "public"."ratings" USING "btree" ("show_id");



CREATE INDEX "ratings_user_idx" ON "public"."ratings" USING "btree" ("user_id", "rated_at" DESC);



CREATE INDEX "reactions_episode_idx" ON "public"."episode_reactions" USING "btree" ("episode_id", "reaction");



CREATE INDEX "recs_recommended_idx" ON "public"."show_recommendations" USING "btree" ("recommended_show_id");



CREATE INDEX "recs_source_confidence_idx" ON "public"."show_recommendations" USING "btree" ("source_show_id", "confidence_score" DESC);



CREATE INDEX "show_merge_log_pair_idx" ON "public"."show_merge_log" USING "btree" ("dup_id", "canonical_id");



CREATE INDEX "show_tvdb_aliases_show_idx" ON "public"."show_tvdb_aliases" USING "btree" ("show_id");



CREATE INDEX "shows_enrichment_queue_idx" ON "public"."shows" USING "btree" ("created_at") WHERE "needs_enrichment";



CREATE INDEX "shows_name_normalized_idx" ON "public"."shows" USING "btree" ("name_normalized");



CREATE INDEX "shows_name_trgm_idx" ON "public"."shows" USING "gin" ("name" "public"."gin_trgm_ops");



CREATE INDEX "shows_omdb_pending_idx" ON "public"."shows" USING "btree" ("id") WHERE (("omdb_checked_at" IS NULL) AND ("imdb_id" IS NOT NULL));



CREATE INDEX "shows_tmdb_id_idx" ON "public"."shows" USING "btree" ("tmdb_id");



CREATE UNIQUE INDEX "shows_type_tmdb_id_uniq" ON "public"."shows" USING "btree" ("type", "tmdb_id") WHERE ("tmdb_id" IS NOT NULL);



CREATE INDEX "votes_episode_idx" ON "public"."character_votes" USING "btree" ("episode_id", "character_normalized");



CREATE INDEX "watch_history_episode_idx" ON "public"."user_watch_history" USING "btree" ("episode_id");



CREATE INDEX "watch_history_user_episode_idx" ON "public"."user_watch_history" USING "btree" ("user_id", "episode_id");



CREATE INDEX "watch_history_user_time_idx" ON "public"."user_watch_history" USING "btree" ("user_id", "watched_at" DESC);



CREATE INDEX "watchlist_user_status_idx" ON "public"."watchlist_items" USING "btree" ("user_id", "status");



CREATE OR REPLACE TRIGGER "trg_comments_single_level" BEFORE INSERT ON "public"."episode_comments" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_single_level_replies"();



CREATE OR REPLACE TRIGGER "trg_emit_comment" AFTER INSERT ON "public"."episode_comments" FOR EACH ROW EXECUTE FUNCTION "public"."emit_comment_activity"();



CREATE OR REPLACE TRIGGER "trg_emit_favorite" AFTER INSERT ON "public"."favorites" FOR EACH ROW EXECUTE FUNCTION "public"."emit_favorite_activity"();



CREATE OR REPLACE TRIGGER "trg_emit_follow" AFTER INSERT ON "public"."follows" FOR EACH ROW EXECUTE FUNCTION "public"."emit_follow_activity"();



CREATE OR REPLACE TRIGGER "trg_emit_movie_watch" AFTER INSERT ON "public"."user_movie_watches" FOR EACH ROW EXECUTE FUNCTION "public"."emit_movie_watch_activity"();



CREATE OR REPLACE TRIGGER "trg_emit_rating" AFTER INSERT ON "public"."ratings" FOR EACH ROW EXECUTE FUNCTION "public"."emit_rating_activity"();



CREATE OR REPLACE TRIGGER "trg_emit_watch" AFTER INSERT ON "public"."user_watch_history" FOR EACH ROW WHEN (("new"."source" IS DISTINCT FROM 'tvtime_import'::"text")) EXECUTE FUNCTION "public"."emit_watch_activity"();



CREATE OR REPLACE TRIGGER "trg_episodes_not_movie" BEFORE INSERT ON "public"."episodes" FOR EACH ROW EXECUTE FUNCTION "public"."forbid_seasons_for_movies"();



CREATE OR REPLACE TRIGGER "trg_episodes_updated_at" BEFORE UPDATE ON "public"."episodes" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_favorites_cap" BEFORE INSERT ON "public"."favorites" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_favorites_cap"();



CREATE OR REPLACE TRIGGER "trg_import_jobs_updated_at" BEFORE UPDATE ON "public"."import_jobs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_movie_marks_completed" AFTER INSERT ON "public"."user_movie_watches" FOR EACH ROW EXECUTE FUNCTION "public"."movie_watch_marks_completed"();



CREATE OR REPLACE TRIGGER "trg_movie_runtime_delta" AFTER UPDATE OF "runtime_min" ON "public"."shows" FOR EACH ROW WHEN (("old"."runtime_min" IS DISTINCT FROM "new"."runtime_min")) EXECUTE FUNCTION "public"."apply_movie_runtime_delta"();



CREATE OR REPLACE TRIGGER "trg_movie_watch_guard" BEFORE INSERT ON "public"."user_movie_watches" FOR EACH ROW EXECUTE FUNCTION "public"."forbid_non_movie_watch"();



CREATE OR REPLACE TRIGGER "trg_profiles_updated_at" BEFORE UPDATE ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_rate_limit_activity_comments" BEFORE INSERT ON "public"."activity_comments" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_comment_rate_limit"();



CREATE OR REPLACE TRIGGER "trg_rate_limit_episode_comments" BEFORE INSERT ON "public"."episode_comments" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_comment_rate_limit"();



CREATE OR REPLACE TRIGGER "trg_rate_limit_follows" BEFORE INSERT ON "public"."follows" FOR EACH ROW EXECUTE FUNCTION "public"."enforce_follow_rate_limit"();



CREATE OR REPLACE TRIGGER "trg_ratings_updated_at" BEFORE UPDATE ON "public"."ratings" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_recs_updated_at" BEFORE UPDATE ON "public"."show_recommendations" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_seasons_not_movie" BEFORE INSERT ON "public"."seasons" FOR EACH ROW EXECUTE FUNCTION "public"."forbid_seasons_for_movies"();



CREATE OR REPLACE TRIGGER "trg_seasons_updated_at" BEFORE UPDATE ON "public"."seasons" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_shows_status_completion" AFTER UPDATE OF "status" ON "public"."shows" FOR EACH ROW WHEN (("old"."status" IS DISTINCT FROM "new"."status")) EXECUTE FUNCTION "public"."resync_completion_on_status_change"();



CREATE OR REPLACE TRIGGER "trg_shows_type_flip_guard" BEFORE UPDATE OF "type" ON "public"."shows" FOR EACH ROW WHEN (("old"."type" IS DISTINCT FROM "new"."type")) EXECUTE FUNCTION "public"."forbid_type_flip_with_dependents"();



CREATE OR REPLACE TRIGGER "trg_shows_updated_at" BEFORE UPDATE ON "public"."shows" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



CREATE OR REPLACE TRIGGER "trg_sync_stats_del" AFTER DELETE ON "public"."user_watch_history" FOR EACH ROW EXECUTE FUNCTION "public"."sync_stats_on_watch"();



CREATE OR REPLACE TRIGGER "trg_sync_stats_ins" AFTER INSERT ON "public"."user_watch_history" FOR EACH ROW EXECUTE FUNCTION "public"."sync_stats_on_watch"();



CREATE OR REPLACE TRIGGER "trg_sync_stats_movie" AFTER INSERT OR DELETE ON "public"."user_movie_watches" FOR EACH ROW EXECUTE FUNCTION "public"."sync_stats_on_movie_watch"();



CREATE OR REPLACE TRIGGER "trg_watch_marks_watching" AFTER INSERT ON "public"."user_watch_history" FOR EACH ROW WHEN (("new"."source" IS DISTINCT FROM 'tvtime_import'::"text")) EXECUTE FUNCTION "public"."watch_event_marks_watching"();



CREATE OR REPLACE TRIGGER "trg_watchlist_updated_at" BEFORE UPDATE ON "public"."watchlist_items" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();



ALTER TABLE ONLY "public"."activities"
    ADD CONSTRAINT "activities_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."activities"
    ADD CONSTRAINT "activities_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."activities"
    ADD CONSTRAINT "activities_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."activities"
    ADD CONSTRAINT "activities_target_user_fkey" FOREIGN KEY ("target_user") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."activity_comments"
    ADD CONSTRAINT "activity_comments_activity_id_fkey" FOREIGN KEY ("activity_id") REFERENCES "public"."activities"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."activity_comments"
    ADD CONSTRAINT "activity_comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."character_votes"
    ADD CONSTRAINT "character_votes_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."character_votes"
    ADD CONSTRAINT "character_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episode_comments"
    ADD CONSTRAINT "comments_parent_fk" FOREIGN KEY ("parent_id", "episode_id") REFERENCES "public"."episode_comments"("id", "episode_id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episode_comments"
    ADD CONSTRAINT "episode_comments_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episode_comments"
    ADD CONSTRAINT "episode_comments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episode_reactions"
    ADD CONSTRAINT "episode_reactions_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episode_reactions"
    ADD CONSTRAINT "episode_reactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episodes"
    ADD CONSTRAINT "episodes_season_id_fkey" FOREIGN KEY ("season_id") REFERENCES "public"."seasons"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."episodes"
    ADD CONSTRAINT "episodes_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."favorites"
    ADD CONSTRAINT "favorites_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."favorites"
    ADD CONSTRAINT "favorites_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_follower_id_fkey" FOREIGN KEY ("follower_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."follows"
    ADD CONSTRAINT "follows_following_id_fkey" FOREIGN KEY ("following_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."import_jobs"
    ADD CONSTRAINT "import_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."import_row_errors"
    ADD CONSTRAINT "import_row_errors_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "public"."import_jobs"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."platform_admins"
    ADD CONSTRAINT "platform_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ratings"
    ADD CONSTRAINT "ratings_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ratings"
    ADD CONSTRAINT "ratings_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."ratings"
    ADD CONSTRAINT "ratings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."seasons"
    ADD CONSTRAINT "seasons_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."show_recommendations"
    ADD CONSTRAINT "show_recommendations_recommended_show_id_fkey" FOREIGN KEY ("recommended_show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."show_recommendations"
    ADD CONSTRAINT "show_recommendations_source_show_id_fkey" FOREIGN KEY ("source_show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."show_tvdb_aliases"
    ADD CONSTRAINT "show_tvdb_aliases_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_completed_shows"
    ADD CONSTRAINT "user_completed_shows_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_completed_shows"
    ADD CONSTRAINT "user_completed_shows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_movie_watches"
    ADD CONSTRAINT "user_movie_watches_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_movie_watches"
    ADD CONSTRAINT "user_movie_watches_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_watch_history"
    ADD CONSTRAINT "user_watch_history_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "public"."episodes"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."user_watch_history"
    ADD CONSTRAINT "user_watch_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."watchlist_items"
    ADD CONSTRAINT "watchlist_items_show_id_fkey" FOREIGN KEY ("show_id") REFERENCES "public"."shows"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."watchlist_items"
    ADD CONSTRAINT "watchlist_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



ALTER TABLE "public"."activities" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "activities visible to followers" ON "public"."activities" FOR SELECT USING ((("actor_id" = "auth"."uid"()) OR "is_global" OR ("target_user" = "auth"."uid"()) OR (EXISTS ( SELECT 1
   FROM "public"."follows" "f"
  WHERE (("f"."follower_id" = "auth"."uid"()) AND ("f"."following_id" = "activities"."actor_id"))))));



CREATE POLICY "activity comments readable" ON "public"."activity_comments" FOR SELECT USING (true);



ALTER TABLE "public"."activity_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."character_votes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "comments readable by all" ON "public"."episode_comments" FOR SELECT USING (true);



CREATE POLICY "delete own favorites" ON "public"."favorites" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "delete own follows" ON "public"."follows" FOR DELETE USING (("auth"."uid"() = "follower_id"));



ALTER TABLE "public"."episode_comments" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."episode_reactions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."episodes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "episodes readable" ON "public"."episodes" FOR SELECT USING (true);



ALTER TABLE "public"."favorites" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "favorites readable by everyone" ON "public"."favorites" FOR SELECT USING (true);



ALTER TABLE "public"."follows" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "follows readable by everyone" ON "public"."follows" FOR SELECT USING (true);



ALTER TABLE "public"."import_jobs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."import_row_errors" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "insert own activities" ON "public"."activities" FOR INSERT WITH CHECK ((("actor_id" = "auth"."uid"()) AND ("is_global" = false)));



CREATE POLICY "insert own activity comment" ON "public"."activity_comments" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "insert own favorites" ON "public"."favorites" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "insert own follows" ON "public"."follows" FOR INSERT WITH CHECK (("auth"."uid"() = "follower_id"));



CREATE POLICY "own comments delete" ON "public"."episode_comments" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own comments insert" ON "public"."episode_comments" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own comments update" ON "public"."episode_comments" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own completed shows" ON "public"."user_completed_shows" FOR SELECT USING (true);



CREATE POLICY "own history delete" ON "public"."user_watch_history" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own history insert" ON "public"."user_watch_history" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own history select" ON "public"."user_watch_history" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own job errors select" ON "public"."import_row_errors" FOR SELECT USING ((EXISTS ( SELECT 1
   FROM "public"."import_jobs" "j"
  WHERE (("j"."id" = "import_row_errors"."job_id") AND ("j"."user_id" = "auth"."uid"())))));



CREATE POLICY "own jobs select" ON "public"."import_jobs" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own movie watches delete" ON "public"."user_movie_watches" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own movie watches insert" ON "public"."user_movie_watches" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own movie watches select" ON "public"."user_movie_watches" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own ratings delete" ON "public"."ratings" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own ratings insert" ON "public"."ratings" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own ratings select" ON "public"."ratings" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own ratings update" ON "public"."ratings" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own reactions delete" ON "public"."episode_reactions" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own reactions insert" ON "public"."episode_reactions" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own votes delete" ON "public"."character_votes" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own votes insert" ON "public"."character_votes" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own votes update" ON "public"."character_votes" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own watchlist delete" ON "public"."watchlist_items" FOR DELETE USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own watchlist insert" ON "public"."watchlist_items" FOR INSERT WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "own watchlist select" ON "public"."watchlist_items" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "own watchlist update" ON "public"."watchlist_items" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."platform_admins" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."premiere_notifications_sent" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "profiles readable by everyone" ON "public"."profiles" FOR SELECT USING (true);



ALTER TABLE "public"."rate_limit_hits" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."ratings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "reactions readable by all" ON "public"."episode_reactions" FOR SELECT USING (true);



CREATE POLICY "recommendations readable" ON "public"."show_recommendations" FOR SELECT USING (true);



ALTER TABLE "public"."seasons" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "seasons readable" ON "public"."seasons" FOR SELECT USING (true);



ALTER TABLE "public"."show_merge_log" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."show_merge_queue" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."show_recommendations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."show_tvdb_aliases" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."shows" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "shows readable" ON "public"."shows" FOR SELECT USING (true);



CREATE POLICY "update own activity comment" ON "public"."activity_comments" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



CREATE POLICY "update own favorites" ON "public"."favorites" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."user_completed_shows" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_movie_watches" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."user_watch_history" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "users update own profile" ON "public"."profiles" FOR UPDATE USING (("auth"."uid"() = "id")) WITH CHECK (("auth"."uid"() = "id"));



CREATE POLICY "votes readable by all" ON "public"."character_votes" FOR SELECT USING (true);



ALTER TABLE "public"."watchlist_items" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."add_show_from_tmdb"("p_tmdb_id" integer, "p_name" "text", "p_type" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."add_show_from_tmdb"("p_tmdb_id" integer, "p_name" "text", "p_type" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."add_show_from_tmdb"("p_tmdb_id" integer, "p_name" "text", "p_type" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."apply_movie_runtime_delta"() TO "anon";
GRANT ALL ON FUNCTION "public"."apply_movie_runtime_delta"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."apply_movie_runtime_delta"() TO "service_role";



GRANT ALL ON FUNCTION "public"."check_rate_limit"("p_user_id" "uuid", "p_bucket" "text", "p_max" integer, "p_window_seconds" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."check_rate_limit"("p_user_id" "uuid", "p_bucket" "text", "p_max" integer, "p_window_seconds" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."check_rate_limit"("p_user_id" "uuid", "p_bucket" "text", "p_max" integer, "p_window_seconds" integer) TO "service_role";



GRANT ALL ON TABLE "public"."shows" TO "anon";
GRANT ALL ON TABLE "public"."shows" TO "authenticated";
GRANT ALL ON TABLE "public"."shows" TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_shows_for_enrichment"("p_batch_size" integer, "p_max_attempts" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_shows_for_enrichment"("p_batch_size" integer, "p_max_attempts" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."claim_username"("p_base" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."claim_username"("p_base" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."claim_username"("p_base" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."emit_comment_activity"() TO "anon";
GRANT ALL ON FUNCTION "public"."emit_comment_activity"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."emit_comment_activity"() TO "service_role";



GRANT ALL ON FUNCTION "public"."emit_favorite_activity"() TO "anon";
GRANT ALL ON FUNCTION "public"."emit_favorite_activity"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."emit_favorite_activity"() TO "service_role";



GRANT ALL ON FUNCTION "public"."emit_follow_activity"() TO "anon";
GRANT ALL ON FUNCTION "public"."emit_follow_activity"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."emit_follow_activity"() TO "service_role";



GRANT ALL ON FUNCTION "public"."emit_movie_watch_activity"() TO "anon";
GRANT ALL ON FUNCTION "public"."emit_movie_watch_activity"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."emit_movie_watch_activity"() TO "service_role";



GRANT ALL ON FUNCTION "public"."emit_rating_activity"() TO "anon";
GRANT ALL ON FUNCTION "public"."emit_rating_activity"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."emit_rating_activity"() TO "service_role";



GRANT ALL ON FUNCTION "public"."emit_watch_activity"() TO "anon";
GRANT ALL ON FUNCTION "public"."emit_watch_activity"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."emit_watch_activity"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_comment_rate_limit"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_comment_rate_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_comment_rate_limit"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_favorites_cap"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_favorites_cap"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_favorites_cap"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_follow_rate_limit"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_follow_rate_limit"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_follow_rate_limit"() TO "service_role";



GRANT ALL ON FUNCTION "public"."enforce_single_level_replies"() TO "anon";
GRANT ALL ON FUNCTION "public"."enforce_single_level_replies"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."enforce_single_level_replies"() TO "service_role";



GRANT ALL ON FUNCTION "public"."forbid_non_movie_watch"() TO "anon";
GRANT ALL ON FUNCTION "public"."forbid_non_movie_watch"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."forbid_non_movie_watch"() TO "service_role";



GRANT ALL ON FUNCTION "public"."forbid_seasons_for_movies"() TO "anon";
GRANT ALL ON FUNCTION "public"."forbid_seasons_for_movies"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."forbid_seasons_for_movies"() TO "service_role";



GRANT ALL ON FUNCTION "public"."forbid_type_flip_with_dependents"() TO "anon";
GRANT ALL ON FUNCTION "public"."forbid_type_flip_with_dependents"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."forbid_type_flip_with_dependents"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_activity_comments"("p_activity_id" bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."get_activity_comments"("p_activity_id" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_activity_comments"("p_activity_id" bigint) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_activity_feed"("p_limit" integer, "p_before" timestamp with time zone) TO "anon";
GRANT ALL ON FUNCTION "public"."get_activity_feed"("p_limit" integer, "p_before" timestamp with time zone) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_activity_feed"("p_limit" integer, "p_before" timestamp with time zone) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_calendar"("p_start" "date", "p_end" "date") TO "anon";
GRANT ALL ON FUNCTION "public"."get_calendar"("p_start" "date", "p_end" "date") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_calendar"("p_start" "date", "p_end" "date") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_comment_replies"("p_parent_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_comment_replies"("p_parent_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_episode_comments"("p_episode_id" bigint, "p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_episode_comments"("p_episode_id" bigint, "p_limit" integer, "p_offset" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_episode_social"("p_episode_id" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_episode_social"("p_episode_id" bigint) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_follow_suggestions"("p_limit" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_follow_suggestions"("p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_follow_suggestions"("p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_followers"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_followers"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_followers"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_following"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_following"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_following"("p_user_id" "uuid", "p_viewer_id" "uuid", "p_limit" integer, "p_offset" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_library"("p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_library"("p_limit" integer, "p_offset" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_movie_collection"("p_limit" integer, "p_offset" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_movie_collection"("p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_movie_collection"("p_limit" integer, "p_offset" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_personal_recommendations"("p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_personal_recommendations"("p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_platform_telemetry"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_platform_telemetry"() TO "service_role";



GRANT ALL ON FUNCTION "public"."get_profile_by_username"("p_username" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."get_profile_by_username"("p_username" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_profile_by_username"("p_username" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_show_recommendations"("p_show_id" bigint, "p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_show_recommendations"("p_show_id" bigint, "p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_trending_shows"("p_limit" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_trending_shows"("p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_trending_shows"("p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_up_next"("p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_up_next"("p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_user_favorites"("p_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_user_favorites"("p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_favorites"("p_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_user_stats"("p_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."get_user_stats"("p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_user_stats"("p_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."get_watchlist_overview"("p_limit" integer, "p_offset" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."get_watchlist_overview"("p_limit" integer, "p_offset" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_watchlist_overview"("p_limit" integer, "p_offset" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."get_watchlist_type_counts"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."get_watchlist_type_counts"() TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



GRANT ALL ON FUNCTION "public"."is_platform_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_platform_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_platform_admin"() TO "service_role";



GRANT ALL ON FUNCTION "public"."mark_season_watched"("p_season_id" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."mark_season_watched"("p_season_id" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."merge_duplicate_show"("p_dup" bigint, "p_canonical" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merge_duplicate_show"("p_dup" bigint, "p_canonical" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."merge_queued_shows"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."merge_queued_shows"() TO "service_role";



GRANT ALL ON FUNCTION "public"."movie_watch_marks_completed"() TO "anon";
GRANT ALL ON FUNCTION "public"."movie_watch_marks_completed"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."movie_watch_marks_completed"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."omdb_backfill_candidates"("p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."omdb_backfill_candidates"("p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."post_global_message"("p_text" "text", "p_show_id" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."preview_show_merge"("p_dup" bigint, "p_canonical" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."preview_show_merge"("p_dup" bigint, "p_canonical" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."recompute_user_movie_stats"("p_user_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."recompute_user_movie_stats"("p_user_id" "uuid") TO "service_role";



GRANT ALL ON FUNCTION "public"."recompute_user_stats"("p_user_id" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."recompute_user_stats"("p_user_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."recompute_user_stats"("p_user_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."refuel_reenrichment"("p_stale_days" integer, "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."refuel_reenrichment"("p_stale_days" integer, "p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."resync_completion_on_status_change"() TO "anon";
GRANT ALL ON FUNCTION "public"."resync_completion_on_status_change"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."resync_completion_on_status_change"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_show_tmdb"("p_show" bigint, "p_tmdb_id" integer, "p_type" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_show_tmdb"("p_show" bigint, "p_tmdb_id" integer, "p_type" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."show_is_over"("p_status" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."show_is_over"("p_status" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."show_is_over"("p_status" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."slugify_username"("p_raw" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."slugify_username"("p_raw" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."slugify_username"("p_raw" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."sync_stats_on_movie_watch"() TO "anon";
GRANT ALL ON FUNCTION "public"."sync_stats_on_movie_watch"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_stats_on_movie_watch"() TO "service_role";



GRANT ALL ON FUNCTION "public"."sync_stats_on_watch"() TO "anon";
GRANT ALL ON FUNCTION "public"."sync_stats_on_watch"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."sync_stats_on_watch"() TO "service_role";



GRANT ALL ON FUNCTION "public"."universal_search"("p_query" "text", "p_limit" integer) TO "anon";
GRANT ALL ON FUNCTION "public"."universal_search"("p_query" "text", "p_limit" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."universal_search"("p_query" "text", "p_limit" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."unmark_season_watched"("p_season_id" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."unmark_season_watched"("p_season_id" bigint) TO "service_role";



GRANT ALL ON FUNCTION "public"."watch_event_marks_watching"() TO "anon";
GRANT ALL ON FUNCTION "public"."watch_event_marks_watching"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."watch_event_marks_watching"() TO "service_role";



GRANT ALL ON TABLE "public"."activities" TO "anon";
GRANT ALL ON TABLE "public"."activities" TO "authenticated";
GRANT ALL ON TABLE "public"."activities" TO "service_role";



GRANT ALL ON SEQUENCE "public"."activities_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."activities_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."activities_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."activity_comments" TO "anon";
GRANT ALL ON TABLE "public"."activity_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."activity_comments" TO "service_role";



GRANT ALL ON SEQUENCE "public"."activity_comments_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."activity_comments_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."activity_comments_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."character_votes" TO "anon";
GRANT ALL ON TABLE "public"."character_votes" TO "authenticated";
GRANT ALL ON TABLE "public"."character_votes" TO "service_role";



GRANT ALL ON SEQUENCE "public"."character_votes_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."character_votes_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."character_votes_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."episode_comments" TO "anon";
GRANT ALL ON TABLE "public"."episode_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."episode_comments" TO "service_role";



GRANT ALL ON TABLE "public"."episode_reactions" TO "anon";
GRANT ALL ON TABLE "public"."episode_reactions" TO "authenticated";
GRANT ALL ON TABLE "public"."episode_reactions" TO "service_role";



GRANT ALL ON TABLE "public"."episodes" TO "anon";
GRANT ALL ON TABLE "public"."episodes" TO "authenticated";
GRANT ALL ON TABLE "public"."episodes" TO "service_role";



GRANT ALL ON SEQUENCE "public"."episodes_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."episodes_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."episodes_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."favorites" TO "anon";
GRANT ALL ON TABLE "public"."favorites" TO "authenticated";
GRANT ALL ON TABLE "public"."favorites" TO "service_role";



GRANT ALL ON TABLE "public"."follows" TO "anon";
GRANT ALL ON TABLE "public"."follows" TO "authenticated";
GRANT ALL ON TABLE "public"."follows" TO "service_role";



GRANT ALL ON TABLE "public"."import_jobs" TO "anon";
GRANT ALL ON TABLE "public"."import_jobs" TO "authenticated";
GRANT ALL ON TABLE "public"."import_jobs" TO "service_role";



GRANT ALL ON TABLE "public"."import_row_errors" TO "anon";
GRANT ALL ON TABLE "public"."import_row_errors" TO "authenticated";
GRANT ALL ON TABLE "public"."import_row_errors" TO "service_role";



GRANT ALL ON SEQUENCE "public"."import_row_errors_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."import_row_errors_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."import_row_errors_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."platform_admins" TO "anon";
GRANT ALL ON TABLE "public"."platform_admins" TO "authenticated";
GRANT ALL ON TABLE "public"."platform_admins" TO "service_role";



GRANT ALL ON TABLE "public"."premiere_notifications_sent" TO "anon";
GRANT ALL ON TABLE "public"."premiere_notifications_sent" TO "authenticated";
GRANT ALL ON TABLE "public"."premiere_notifications_sent" TO "service_role";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."rate_limit_hits" TO "anon";
GRANT ALL ON TABLE "public"."rate_limit_hits" TO "authenticated";
GRANT ALL ON TABLE "public"."rate_limit_hits" TO "service_role";



GRANT ALL ON SEQUENCE "public"."rate_limit_hits_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."rate_limit_hits_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."rate_limit_hits_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."ratings" TO "anon";
GRANT ALL ON TABLE "public"."ratings" TO "authenticated";
GRANT ALL ON TABLE "public"."ratings" TO "service_role";



GRANT ALL ON SEQUENCE "public"."ratings_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."ratings_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."ratings_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."seasons" TO "anon";
GRANT ALL ON TABLE "public"."seasons" TO "authenticated";
GRANT ALL ON TABLE "public"."seasons" TO "service_role";



GRANT ALL ON SEQUENCE "public"."seasons_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."seasons_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."seasons_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."show_merge_log" TO "service_role";



GRANT ALL ON SEQUENCE "public"."show_merge_log_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."show_merge_queue" TO "service_role";



GRANT ALL ON SEQUENCE "public"."show_merge_queue_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."show_recommendations" TO "anon";
GRANT ALL ON TABLE "public"."show_recommendations" TO "authenticated";
GRANT ALL ON TABLE "public"."show_recommendations" TO "service_role";



GRANT ALL ON SEQUENCE "public"."show_recommendations_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."show_recommendations_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."show_recommendations_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."show_tvdb_aliases" TO "service_role";



GRANT ALL ON SEQUENCE "public"."shows_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."shows_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."shows_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."user_completed_shows" TO "anon";
GRANT ALL ON TABLE "public"."user_completed_shows" TO "authenticated";
GRANT ALL ON TABLE "public"."user_completed_shows" TO "service_role";



GRANT ALL ON TABLE "public"."user_movie_watches" TO "anon";
GRANT ALL ON TABLE "public"."user_movie_watches" TO "authenticated";
GRANT ALL ON TABLE "public"."user_movie_watches" TO "service_role";



GRANT ALL ON SEQUENCE "public"."user_movie_watches_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."user_movie_watches_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."user_movie_watches_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."user_watch_history" TO "anon";
GRANT ALL ON TABLE "public"."user_watch_history" TO "authenticated";
GRANT ALL ON TABLE "public"."user_watch_history" TO "service_role";



GRANT ALL ON SEQUENCE "public"."user_watch_history_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."user_watch_history_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."user_watch_history_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."watchlist_items" TO "anon";
GRANT ALL ON TABLE "public"."watchlist_items" TO "authenticated";
GRANT ALL ON TABLE "public"."watchlist_items" TO "service_role";



GRANT ALL ON SEQUENCE "public"."watchlist_items_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."watchlist_items_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."watchlist_items_id_seq" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







