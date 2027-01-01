/* ---------------------------------------------------------------------------
 * Catalog row shapes (unchanged from the Lovable blueprint — components
 * depend on these), plus the RPC row types for the real Supabase schema.
 * ------------------------------------------------------------------------- */
export interface Show {
  id: number | string;
  name: string;
  slug?: string | null;
  overview?: string | null;
  first_air_date?: string | null;
  status?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  genres?: string[] | null;
  network?: string | null;
  type?: "tv" | "movie" | null;
  runtime_min?: number | null;
  needs_enrichment?: boolean;
  enrichment_attempts?: number;
  vote_average?: number | null;
  tagline?: string | null;
  networks?: string[] | null;
  created_by?: string[] | null;
  director?: string | null;
  cast_members?: CastMember[] | null;
  awards_summary?: string | null;
  external_ratings?: { imdb?: string; rotten_tomatoes?: string; metacritic?: string } | null;
}

export interface CastMember {
  name: string;
  character: string;
  profile_path: string | null;
}

export interface Season {
  id: number | string;
  show_id: number | string;
  season_number: number;
  name?: string | null;
  overview?: string | null;
  poster_path?: string | null;
  episode_count?: number | null;
}

export interface Episode {
  id: number | string;
  show_id: number | string;
  season_id?: number | string | null;
  season_number: number;
  episode_number: number;
  name?: string | null;
  overview?: string | null;
  air_date?: string | null;
  runtime?: number | null;
  still_path?: string | null;
}

export function showSlug(show: Show): string {
  if (show.slug) return show.slug;
  return `${show.id}-${(show.name ?? "show")
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")}`;
}

export function parseShowSlug(slug: string): { id: string } {
  const idPart = slug.split("-")[0];
  return { id: idPart };
}

/* ---------------------------------------------------------------------------
 * RPC row types — mirror the SQL functions from migrations 0003–0005.
 * ------------------------------------------------------------------------- */

/** Row of `get_up_next(p_limit)` — next unwatched aired episode per show. */
export interface UpNextRow {
  show_id: number;
  show_name: string;
  poster_path: string | null;
  primary_provider: string | null;
  episode_id: number;
  season_number: number;
  episode_number: number;
  episode_name: string | null;
  air_date: string | null;
  watched_count: number;
  aired_count: number;
  last_watched_at: string | null;
}

/** Row of `get_library(p_limit, p_offset)` — paginated library w/ progress. */
export interface LibraryRow {
  show_id: number;
  show_name: string;
  poster_path: string | null;
  primary_provider: string | null;
  status: WatchlistStatus;
  watched_count: number;
  aired_count: number;
  total_shows: number;
}
/** Row of `get_calendar(p_start, p_end)` — one episode airing in the range. */
export interface CalendarEpisode {
  episode_id: number;
  show_id: number;
  show_name: string;
  poster_path: string | null;
  season_number: number;
  episode_number: number;
  episode_name: string | null;
  air_date: string; // YYYY-MM-DD, origin-country date from TMDB
  /** Exact release time (ISO, UTC) when known: TVmaze airtime, or the streaming
   *  service's usual release time. null = date only. */
  air_at: string | null;
  air_time_source: "tvmaze" | "usual" | null;
  is_watched: boolean;
  is_series_premiere: boolean;
  is_season_premiere: boolean;
  is_season_finale: boolean;
}

export type WatchlistStatus =
  | "watching"
  | "plan_to_watch"
  | "completed"
  | "on_hold"
  | "dropped"
  | "archived";

export const WATCHLIST_STATUS_LABEL: Record<WatchlistStatus, string> = {
  watching: "Watching",
  plan_to_watch: "Plan to watch",
  completed: "Completed",
  on_hold: "On hold",
  dropped: "Dropped",
  archived: "Archived",
};

/* --------------------------- social layer (0004) -------------------------- */
export const REACTION_TYPES = ["funny", "shocked", "sad", "hype"] as const;
export type ReactionType = (typeof REACTION_TYPES)[number];

export const REACTION_META: Record<ReactionType, { emoji: string; label: string }> = {
  funny: { emoji: "😂", label: "Funny" },
  shocked: { emoji: "😱", label: "Shocked" },
  sad: { emoji: "😭", label: "Sad" },
  hype: { emoji: "🔥", label: "Hype" },
};

/** Payload of `get_episode_social(p_episode_id)`. */
export interface EpisodeSocialData {
  reactions: Partial<Record<ReactionType, number>>;
  my_reactions: ReactionType[];
  character_poll: Array<{ name: string; votes: number }>;
  total_character_votes: number;
  my_character_vote: string | null;
}

/** Row of `get_episode_comments(p_episode_id, p_limit, p_offset)`. */
export interface CommentRow {
  id: string;
  user_id: string;
  author_name: string;
  avatar_url: string | null;
  content: string;
  created_at: string;
  deleted_at: string | null;
  reply_count: number;
  total_toplevel: number;
}

export const COMMENT_MAX_LENGTH = 2000;
export const COMMENTS_PAGE_SIZE = 15;

/* --------------------------- import jobs (0001) --------------------------- */
export interface ImportJob {
  id: string;
  status: "pending" | "processing" | "completed" | "completed_with_errors" | "failed";
  phase: string | null;
  rows_parsed: number;
  shows_imported: number;
  episodes_imported: number;
  watches_imported: number;
  watchlist_imported: number;
  ratings_imported: number;
  rows_failed: number;
  error_message: string | null;
}


/** Row of `get_watchlist_overview` — watchlist item with progress + segment. */
export interface WatchlistOverviewItem {
  item_id: number;
  added_at: string;
  status: WatchlistStatus;
  show_id: number;
  show_name: string;
  poster_path: string | null;
  watched_count: number;
  aired_count: number;
  segment: "active" | "not_started" | "caught_up";
  total_items: number;
}

/** Row of `get_movie_collection(p_limit, p_offset)` — migration 0024.
 *  `segment` derives from user_movie_watches (truth), never from `status`
 *  (a shelf label): every imported movie currently says status='watching',
 *  which means nothing. */
export interface MovieCollectionItem {
  item_id: number;
  added_at: string;
  status: WatchlistStatus;
  show_id: number;
  show_name: string;
  poster_path: string | null;
  runtime_min: number | null;
  watch_count: number;
  last_watched_at: string | null;
  segment: "watched" | "unwatched";
  total_items: number;
}

/** Row of `get_personal_recommendations(p_limit)`. */
export interface PersonalRecommendation {
  rec_show_id: number;
  rec_show_name: string;
  poster_path: string | null;
  first_air_date: string | null;
  source_show_id: number;
  source_show_name: string;
  reason: string;
  confidence_score: number;
}

export interface UserStats {
  total_episodes: number;
  total_minutes: number;
  completed_shows_count: number;
  followers_count: number;
  following_count: number;
  total_movies: number;
  total_movie_minutes: number;
}


export interface FavoriteShow {
  show_id: number;
  show_name: string;
  poster_path: string | null;
  fav_position: number;
}

export interface ProfileRow {
  id: string;
  username: string | null;
  display_name: string | null;
  bio: string | null;
  avatar_url: string | null;
}

export interface FollowListEntry {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  followed_at: string;
  is_followed_by_viewer: boolean;
}


export type ActivityKind =
  | "watched_episode"
  | "completed_show"
  | "rated_show"
  | "favorited_show"
  | "commented_episode"
  | "followed_user"
  | "posted_global"
  | "watched_movie";

export interface ActivityItem {
  group_key: string;
  /** NOTE: `number`, not TS `bigint`. PostgREST serializes bigserial to a JSON
   *  number, and TS `bigint` is a distinct primitive requiring 123n literals —
   *  typing it bigint would break every comparison and prop pass. Matches how
   *  show_id / episode_id are already typed. */
  activity_id: number;
  actor_id: string;
  actor_name: string;
  actor_username: string;
  actor_avatar: string | null;
  kind: ActivityKind;
  show_id: number | null;
  show_name: string | null;
  poster_path: string | null;
  episode_id: number | null;
  episode_name: string | null;
  season_number: number | null;
  episode_number: number | null;
  target_user: string | null;
  target_name: string | null;
  target_username: string | null;
  metadata: Record<string, unknown> | null;
  event_count: number;
  comment_count: number;
  is_global: boolean;
  created_at: string;
}

export interface TrendingShow {
  show_id: number;
  show_name: string;
  poster_path: string | null;
  watcher_count: number;
  event_count: number;
}

export interface ActivityCommentRow {
  id: number;
  user_id: string;
  author_name: string;
  author_username: string;
  avatar_url: string | null;
  content: string;
  created_at: string;
  deleted_at: string | null;
}

export interface FollowSuggestion {
  user_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  /** 0 = not a taste match: an active member, suggested to fill the list. */
  shared_shows: number;
  sample_show: string | null;
  stat_episodes: number;
}