/**
 * Edge Function: enrich-shows
 *
 * Hydrates un-enriched catalog rows (shell records from the TV Time import)
 * with TMDB metadata. Designed to run every minute from pg_cron until the
 * queue drains, then keep running as a no-op safety net for future imports.
 *
 * === Changes vs the previous version ===
 * (1) AUTH — removed the manual "bearer must byte-equal the service-role
 *     key" check. The Supabase gateway rewrites/validates JWTs before they
 *     reach the handler, so byte-comparing is what caused every real request
 *     to bounce with 401 even when the caller sent the correct key. This
 *     function is now deployed with `--no-verify-jwt` (gateway skips JWT
 *     verification for us), and we gate invocations with a shared secret
 *     (`ENRICH_SHOWS_SECRET`) that only pg_cron and manual ops calls know.
 * (2) RPC — the previous migration set left TWO overloaded copies of
 *     `claim_shows_for_enrichment`, which makes PostgREST overload
 *     resolution ambiguous. Migration 0007 drops the wrapper; this handler
 *     calls the single surviving function with its real parameter names
 *     `p_batch_size` / `p_max_attempts`.
 * (3) TITLE-SEARCH FALLBACK — all 2,342 rows have NULL tvdb_id, so almost
 *     every enrichment goes through `/search/multi` on `show.name`. This
 *     path is more careful now: it strips year suffixes ("Show (2011)"),
 *     records a specific `enrichment_error` for every row it can't resolve
 *     (so you can review misses), and prefers TV over movie on ties (the
 *     import context is a TV tracker).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { fetchTvmazeEpisodes, lookupTvmazeId, TvmazeRateLimited } from "./tvmaze.ts";
import { type MovieCandidate, pickMovie, splitYear } from "./movie-match.ts";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const TMDB_BASE = "https://api.themoviedb.org/3";
const IMG = "https://image.tmdb.org/t/p";
const POSTER_SIZE = "w500";
const BACKDROP_SIZE = "w1280";
const PROFILE_SIZE = "w185"; // cast headshots — no need for full poster resolution
const STILL_SIZE = "w300";

// Second source, matched via imdb_id (already stored from TMDB) — no fuzzy
// title matching needed. Best-effort only: missing key, no imdb_id, or a
// failed lookup never blocks the main TMDB enrichment below.
const OMDB_BASE = "https://www.omdbapi.com";
const OMDB_API_KEY = Deno.env.get("OMDB_API_KEY"); // <-- set this secret once you have a key

// OMDb's free key allows 1,000 requests/day. The backfill cron runs every 30
// minutes × OMDB_BACKFILL_BATCH = 720/day, leaving headroom for the OMDb call
// each regular enrichment makes.
const OMDB_BACKFILL_BATCH = 15;
const OMDB_PACE_MS = 150;

const DEFAULT_BATCH = 12;
const MAX_BATCH = 15;
const MAX_ATTEMPTS = 5;
const PACE_MS = 250;
const MAX_RETRIES = 4;
const BASE_BACKOFF_MS = 600;
const MAX_BACKOFF_MS = 15_000;
const SEASONS_PER_REQUEST = 20;
const DB_CHUNK = 500;

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function img(path: string | null | undefined, size: string): string | null {
  return path ? `${IMG}/${size}${path}` : null;
}

function dateOrNull(v: string | null | undefined): string | null {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function normalizeTvStatus(status: string | null | undefined): string | null {
  switch (status) {
    case "Returning Series":
    case "In Production":
    case "Planned":
    case "Pilot":
      return "Continuing";
    case "Ended":
      return "Ended";
    case "Canceled":
      return "Canceled";
    default:
      return status ?? null;
  }
}

/** Top-billed cast, with full-URL photos (same convention as poster/backdrop
 *  — resolved once at enrichment time, not re-derived by the client). */
function mapCast(credits: TmdbCredits | undefined): Array<{ name: string; character: string; profile_path: string | null }> {
  if (!credits) return [];
  return [...credits.cast]
    .sort((a, b) => a.order - b.order)
    .slice(0, 10)
    .map((c) => ({
      name: c.name,
      character: c.character,
      profile_path: img(c.profile_path, PROFILE_SIZE),
    }));
}

function directorFromCredits(credits: TmdbCredits | undefined): string | null {
  return credits?.crew.find((c) => c.job === "Director")?.name ?? null;
}

interface OmdbResponse {
  Response: "True" | "False";
  Error?: string;
  Awards?: string;
  Ratings?: Array<{ Source: string; Value: string }>;
}

/**
 * Outcome of one OMDb lookup. The distinction matters:
 *  - "ok" / "none": OMDb answered. Write what it said (possibly nulls) and
 *    stamp omdb_checked_at so the backfill never asks again.
 *  - "limit" / "unavailable": OMDb did NOT answer (daily quota hit, no key,
 *    network). Write NOTHING — the old code wrote nulls here, so a quota hit
 *    during a re-enrichment silently erased ratings that were already stored.
 */
type OmdbOutcome =
  | { status: "ok"; awards_summary: string | null; external_ratings: Record<string, string> | null }
  | { status: "none" }
  | { status: "limit" }
  | { status: "unavailable" };

async function fetchOmdbExtras(imdbId: string | null): Promise<OmdbOutcome> {
  if (!OMDB_API_KEY || !imdbId) return { status: "unavailable" };
  try {
    const url = `${OMDB_BASE}/?i=${encodeURIComponent(imdbId)}&apikey=${OMDB_API_KEY}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (res.status === 401) {
      // OMDb answers the daily-quota error with 401 + "Request limit reached!"
      const body = (await res.json().catch(() => null)) as OmdbResponse | null;
      return /limit/i.test(body?.Error ?? "") ? { status: "limit" } : { status: "unavailable" };
    }
    if (!res.ok) return { status: "unavailable" };
    const data = (await res.json()) as OmdbResponse;
    if (data.Response !== "True") {
      return /limit/i.test(data.Error ?? "") ? { status: "limit" } : { status: "none" };
    }

    const ratings: Record<string, string> = {};
    for (const r of data.Ratings ?? []) {
      if (r.Source === "Internet Movie Database") ratings.imdb = r.Value;
      else if (r.Source === "Rotten Tomatoes") ratings.rotten_tomatoes = r.Value;
      else if (r.Source === "Metacritic") ratings.metacritic = r.Value;
    }
    return {
      status: "ok",
      awards_summary: data.Awards && data.Awards !== "N/A" ? data.Awards : null,
      external_ratings: Object.keys(ratings).length > 0 ? ratings : null,
    };
  } catch (err) {
    console.error(`OMDb lookup failed for ${imdbId}:`, err instanceof Error ? err.message : err);
    return { status: "unavailable" };
  }
}

/** Columns to write for an OMDb outcome — empty when OMDb didn't answer. */
function omdbFields(o: OmdbOutcome): Record<string, unknown> {
  if (o.status === "ok") {
    return {
      awards_summary: o.awards_summary,
      external_ratings: o.external_ratings,
      omdb_checked_at: new Date().toISOString(),
    };
  }
  if (o.status === "none") {
    return { omdb_checked_at: new Date().toISOString() };
  }
  return {};
}

/** TMDB sometimes sends "" for a missing IMDb id; the DB stores null (shows_imdb_id_not_blank). */
function imdbOrNull(id: string | null | undefined): string | null {
  const v = (id ?? "").trim();
  return v === "" ? null : v;
}

/** Constant-time string comparison, so response timing doesn't leak the secret. */
function secretMatches(provided: string | null, expected: string): boolean {
  const a = new TextEncoder().encode(provided ?? "");
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// TMDB client: paced, retrying, 404-aware
// ---------------------------------------------------------------------------
class TmdbNotFound extends Error {}

function tmdbAuth(): { headers: Record<string, string>; keyParam: string | null } {
  const bearer = Deno.env.get("TMDB_READ_ACCESS_TOKEN");
  const apiKey = Deno.env.get("TMDB_API_KEY");
  if (!bearer && !apiKey) {
    throw new Error("Set TMDB_API_KEY or TMDB_READ_ACCESS_TOKEN via `supabase secrets set`.");
  }
  return {
    headers: {
      Accept: "application/json",
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    keyParam: bearer ? null : apiKey!,
  };
}

async function tmdb<T>(path: string, params: Record<string, string> = {}): Promise<T> {
  const { headers, keyParam } = tmdbAuth();
  const url = new URL(`${TMDB_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (keyParam) url.searchParams.set("api_key", keyParam);

  let lastError: Error = new Error("no attempts made");
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    await sleep(PACE_MS); // primary 429 protection

    let res: Response;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      await sleep(backoff(attempt));
      continue;
    }

    if (res.ok) return (await res.json()) as T;
    if (res.status === 404) throw new TmdbNotFound(path);
    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, MAX_BACKOFF_MS)
        : backoff(attempt);
      lastError = new Error(`TMDB ${res.status} on ${path}`);
      await res.body?.cancel();
      await sleep(wait);
      continue;
    }
    throw new Error(`TMDB ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
  }
  throw lastError;
}

function backoff(attempt: number): number {
  return Math.floor(Math.random() * Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS));
}

// ---------------------------------------------------------------------------
// TMDB response shapes (only the fields we consume)
// ---------------------------------------------------------------------------
interface FindResponse {
  tv_results: Array<{ id: number; name: string }>;
  movie_results: Array<{ id: number; title: string }>;
}
interface MultiSearchResponse {
  results: Array<{
    id: number;
    media_type: "tv" | "movie" | "person";
    name?: string;
    title?: string;
    first_air_date?: string;
    release_date?: string;
    popularity: number;
  }>;
}
interface TvSeason {
  season_number: number;
  name: string | null;
  overview: string | null;
  air_date: string | null;
  poster_path: string | null;
  episode_count?: number;
  episodes?: Array<{
    id: number;
    episode_number: number;
    name: string | null;
    overview: string | null;
    air_date: string | null;
    runtime: number | null;
    still_path: string | null;
  }>;
}
interface TmdbCastMember {
  name: string;
  character: string;
  profile_path: string | null;
  order: number;
}
interface TmdbCrewMember {
  name: string;
  job: string;
}
interface TmdbCredits {
  cast: TmdbCastMember[];
  crew: TmdbCrewMember[];
}

interface TvDetails {
  id: number;
  name: string;
  overview: string | null;
  status: string | null;
  first_air_date: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: Array<{ name: string }>;
  seasons: TvSeason[];
  vote_average: number | null;
  tagline: string | null;
  networks: Array<{ name: string }>;
  created_by: Array<{ name: string }>;
  credits?: TmdbCredits;
  external_ids?: { imdb_id?: string | null; tvdb_id?: number | null };
  [key: `season/${number}`]: TvSeason | undefined;
}
interface MovieDetails {
  id: number;
  title: string;
  overview: string | null;
  status: string | null;
  release_date: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: Array<{ name: string }>;
  runtime: number | null;
  imdb_id: string | null;
  vote_average: number | null;
  tagline: string | null;
  credits?: TmdbCredits;
}

// ---------------------------------------------------------------------------
// Classification: tvdb_id (if any) → TV; otherwise name → /search/multi
// ---------------------------------------------------------------------------
interface ClaimedShow {
  id: number;
  name: string;
  tvdb_id: number | null;
  tmdb_id: number | null;
  type: string | null;
}

type Resolution =
  | { media: "tv"; tmdbId: number; matchedTitle: string }
  | { media: "movie"; tmdbId: number; matchedTitle: string };

/**
 * TV Time exports often ship titles with trailing metadata like
 * "The Office (US)" or "Sherlock (2010)". We split off a trailing year and
 * pass it to TMDB as `year`; a non-year qualifier (like "(US)") stays in
 * the query, since it disambiguates similarly-named shows in TMDB's index.
 */
function prepareQuery(rawName: string): { query: string; year: string | null } {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  const yearMatch = /\s\((\d{4})\)$/.exec(trimmed);
  if (yearMatch) {
    return { query: trimmed.slice(0, yearMatch.index).trim(), year: yearMatch[1] };
  }
  return { query: trimmed, year: null };
}

/**
 * `seriesOnly`: the row already has episodes (imported watch history), so it
 * IS a series — a movie match can only be wrong, and enrichMovie would be
 * refused by trg_shows_type_flip_guard anyway (burning an attempt each run,
 * as "Monster (2022)" did against a 2023 film of the same name).
 */
interface MovieSearchResponse {
  results: MovieCandidate[];
}

/** Movie-only lookup for rows the importer created as movies (choice logic in movie-match.ts). */
async function resolveMovie(show: { name: string }): Promise<Resolution | null> {
  const { query } = splitYear(show.name);
  if (!query) return null;
  const search = await tmdb<MovieSearchResponse>("/search/movie", { query });
  const pick = pickMovie(search.results, show.name);
  return pick ? { media: "movie", tmdbId: pick.id, matchedTitle: pick.title } : null;
}

async function resolveMedia(show: ClaimedShow, seriesOnly = false): Promise<Resolution | null> {
  if (show.tmdb_id !== null && (show.type === "tv" || show.type === "movie")) {
    return { media: show.type, tmdbId: show.tmdb_id, matchedTitle: show.name };
  }
  // Rows created as movies by the TV Time importer (resolve_import_movies) are movies by
  // construction: never look them up as a series (and never through tvdb_id, which is TVDB's
  // series numbering).
  if (show.type === "movie") return await resolveMovie(show);

  if (show.tvdb_id !== null) {
    try {
      const found = await tmdb<FindResponse>(`/find/${show.tvdb_id}`, {
        external_source: "tvdb_id",
      });
      if (found.tv_results.length > 0) {
        return { media: "tv", tmdbId: found.tv_results[0].id, matchedTitle: found.tv_results[0].name };
      }
      if (!seriesOnly && found.movie_results.length > 0) {
        return { media: "movie", tmdbId: found.movie_results[0].id, matchedTitle: found.movie_results[0].title };
      }
    } catch (err) {
      if (!(err instanceof TmdbNotFound)) throw err;
    }
  }

  const { query, year } = prepareQuery(show.name);
  if (!query || /^TVDB #\d+$/i.test(query)) return null;

  const params: Record<string, string> = { query };
  if (year) params.year = year;
  const search = await tmdb<MultiSearchResponse>("/search/multi", params);
  const candidates = search.results.filter(
    (r) => r.media_type === "tv" || (!seriesOnly && r.media_type === "movie"),
  );
  if (candidates.length === 0) return null;

  // Prefer an exact case-insensitive title match. On ties, prefer TV (this
  // is a TV tracker, so a TV series named identically to a movie is more
  // likely what the user meant). Otherwise take TMDB's most popular result.
  //
  // YEAR: TMDB's /search/multi ignores the `year` param, so "Monster (2022)"
  // used to resolve to the 2004 anime and "Death Note (2017)" to the 2006
  // series — wrong shows, which then surfaced as bogus merge candidates. When
  // the name carries a year, only candidates first released within a year of
  // it are eligible; if none are, leave the row unresolved rather than guess.
  const yearOf = (r: MultiSearchResponse["results"][number]) =>
    Number((r.first_air_date ?? r.release_date ?? "").slice(0, 4)) || null;
  const pool = year
    ? candidates.filter((r) => {
        const y = yearOf(r);
        return y !== null && Math.abs(y - Number(year)) <= 1;
      })
    : candidates;
  if (pool.length === 0) return null;

  const q = query.toLowerCase();
  const exact = pool.filter(
    (r) => (r.name ?? r.title ?? "").toLowerCase() === q,
  );
  const pick = exact.length > 0
    ? (exact.find((r) => r.media_type === "tv") ?? exact[0])
    : pool[0];

  return {
    media: pick.media_type as "tv" | "movie",
    tmdbId: pick.id,
    matchedTitle: pick.name ?? pick.title ?? show.name,
  };
}

// ---------------------------------------------------------------------------
// Enrichment paths
// ---------------------------------------------------------------------------
async function enrichMovie(admin: SupabaseClient, show: ClaimedShow, tmdbId: number) {
  const m = await tmdb<MovieDetails>(`/movie/${tmdbId}`, { append_to_response: "credits" });
  const imdbId = imdbOrNull(m.imdb_id);
  const omdb = await fetchOmdbExtras(imdbId);
  const { error } = await admin
    .from("shows")
    .update({
      type: "movie",
      tmdb_id: m.id,
      imdb_id: imdbId,
      name: m.title || show.name,
      overview: m.overview,
      status: m.status,
      first_air_date: dateOrNull(m.release_date),
      poster_path: img(m.poster_path, POSTER_SIZE),
      backdrop_path: img(m.backdrop_path, BACKDROP_SIZE),
      genres: m.genres.map((g) => g.name),
      runtime_min: m.runtime && m.runtime > 0 ? m.runtime : null,
      vote_average: m.vote_average ?? null,
      tagline: m.tagline || null,
      director: directorFromCredits(m.credits),
      cast_members: mapCast(m.credits),
      ...omdbFields(omdb),
      metadata_source: "tmdb",
      needs_enrichment: false,
      enrichment_error: null,
      enriched_at: new Date().toISOString(),
    })
    .eq("id", show.id);
  if (error) throw new Error(`movie update failed: ${error.message}`);
  return { seasons: 0, episodes: 0 };
}

async function enrichTv(admin: SupabaseClient, show: ClaimedShow, tmdbId: number) {
  const details = await tmdb<TvDetails>(`/tv/${tmdbId}`, {
    append_to_response: "external_ids,credits",
  });
  const imdbId = imdbOrNull(details.external_ids?.imdb_id);
  const omdb = await fetchOmdbExtras(imdbId);

  const { error: showErr } = await admin
    .from("shows")
    .update({
      type: "tv",
      tmdb_id: details.id,
      imdb_id: imdbId,
      name: details.name || show.name,
      overview: details.overview,
      status: normalizeTvStatus(details.status),
      first_air_date: dateOrNull(details.first_air_date),
      poster_path: img(details.poster_path, POSTER_SIZE),
      backdrop_path: img(details.backdrop_path, BACKDROP_SIZE),
      genres: details.genres.map((g) => g.name),
      vote_average: details.vote_average ?? null,
      tagline: details.tagline || null,
      networks: details.networks.map((n) => n.name),
      created_by: details.created_by.map((c) => c.name),
      cast_members: mapCast(details.credits),
      ...omdbFields(omdb),
      metadata_source: "tmdb",
    })
    .eq("id", show.id);
  if (showErr) throw new Error(`show update failed: ${showErr.message}`);

  // Record the TVDB id on rows that don't have one. The TV Time importer
  // matches existing shows by tvdb_id; a row enriched without it is invisible
  // to the importer, which then creates a duplicate shell (the cause of the
  // show_merge_queue backlog). Separate, best-effort write: if another row
  // already holds this tvdb_id (a duplicate awaiting merge), the unique
  // violation must not fail this enrichment — the merge hands the id over.
  const tvdbFromTmdb = details.external_ids?.tvdb_id ?? null;
  if (show.tvdb_id === null && tvdbFromTmdb) {
    const { error: tvdbErr } = await admin
      .from("shows")
      .update({ tvdb_id: tvdbFromTmdb })
      .eq("id", show.id)
      .is("tvdb_id", null);
    if (tvdbErr) {
      console.log(`[enrich-shows] tvdb_id ${tvdbFromTmdb} not recorded on ${show.id}: ${tvdbErr.message}`);
    }
  }

  const seasonNumbers = details.seasons.map((s) => s.season_number);
  const fullSeasons: TvSeason[] = [];
  for (const group of chunk(seasonNumbers, SEASONS_PER_REQUEST)) {
    const appended = await tmdb<TvDetails>(`/tv/${tmdbId}`, {
      append_to_response: group.map((n) => `season/${n}`).join(","),
    });
    for (const n of group) {
      const season = appended[`season/${n}`];
      if (season) fullSeasons.push(season);
    }
  }

  const { data: seasonRows, error: seasonErr } = await admin
    .from("seasons")
    .upsert(
      fullSeasons.map((s) => ({
        show_id: show.id,
        season_number: s.season_number,
        name: s.name,
        overview: s.overview,
        air_date: dateOrNull(s.air_date),
        poster_path: img(s.poster_path, POSTER_SIZE),
        episode_count: s.episodes?.length ?? s.episode_count ?? null,
      })),
      { onConflict: "show_id,season_number" },
    )
    .select("id, season_number");
  if (seasonErr) throw new Error(`seasons upsert failed: ${seasonErr.message}`);

  const seasonIdByNumber = new Map<number, number>(
    (seasonRows ?? []).map((s) => [s.season_number as number, s.id as number]),
  );

  // Backfill imported episodes with NULL season_id so the upsert MERGES on
  // (season_id, episode_number) instead of tripping the legacy constraint.
  const { count: orphanCount, error: orphanErr } = await admin
    .from("episodes")
    .select("id", { count: "exact", head: true })
    .eq("show_id", show.id)
    .is("season_id", null);
  if (orphanErr) throw new Error(`orphan check failed: ${orphanErr.message}`);
  if ((orphanCount ?? 0) > 0) {
    for (const [seasonNumber, seasonId] of seasonIdByNumber) {
      const { error } = await admin
        .from("episodes")
        .update({ season_id: seasonId })
        .eq("show_id", show.id)
        .eq("season_number", seasonNumber)
        .is("season_id", null);
      if (error) throw new Error(`season_id backfill failed: ${error.message}`);
    }
  }

  const episodePayload = fullSeasons.flatMap((season) => {
    const seasonId = seasonIdByNumber.get(season.season_number);
    if (seasonId === undefined) return [];
    return (season.episodes ?? []).map((e) => ({
      show_id: show.id,
      season_id: seasonId,
      season_number: season.season_number,
      episode_number: e.episode_number,
      tmdb_id: e.id,
      name: e.name,
      overview: e.overview,
      air_date: dateOrNull(e.air_date),
      runtime_min: e.runtime,
      still_path: img(e.still_path, STILL_SIZE),
    }));
  });

  for (const batch of chunk(episodePayload, DB_CHUNK)) {
    const { error } = await admin
      .from("episodes")
      .upsert(batch, { onConflict: "season_id,episode_number" });
    if (error) throw new Error(`episodes upsert failed: ${error.message}`);
  }

  const { error: doneErr } = await admin
    .from("shows")
    .update({
      needs_enrichment: false,
      enrichment_error: null,
      enriched_at: new Date().toISOString(),
    })
    .eq("id", show.id);
  if (doneErr) throw new Error(`final flag update failed: ${doneErr.message}`);

  return { seasons: fullSeasons.length, episodes: episodePayload.length };
}

// ---------------------------------------------------------------------------
// HTTP entrypoint
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// OMDb backfill (?mode=omdb_backfill): ratings/awards for rows enriched before
// OMDb was wired in. Library titles first. Stops at the first quota error so
// the rest of the day's budget isn't burned on guaranteed failures.
// ---------------------------------------------------------------------------
async function runOmdbBackfill(admin: SupabaseClient): Promise<Response> {
  if (!OMDB_API_KEY) return json({ error: "OMDB_API_KEY is not set" }, 500);
  const { data, error } = await admin.rpc("omdb_backfill_candidates", {
    p_limit: OMDB_BACKFILL_BATCH,
  });
  if (error) return json({ error: `candidates failed: ${error.message}` }, 500);

  const rows = (data ?? []) as Array<{ id: number; imdb_id: string }>;
  const tally = { checked: 0, rated: 0, no_entry: 0, failed: 0, stopped_on_limit: false };
  for (const row of rows) {
    const outcome = await fetchOmdbExtras(row.imdb_id);
    if (outcome.status === "limit") {
      tally.stopped_on_limit = true;
      break;
    }
    if (outcome.status === "unavailable") {
      tally.failed += 1;
      continue; // not stamped: retried on a later run
    }
    const { error: upErr } = await admin.from("shows").update(omdbFields(outcome)).eq("id", row.id);
    if (upErr) {
      tally.failed += 1;
      continue;
    }
    tally.checked += 1;
    if (outcome.status === "ok" && outcome.external_ratings) tally.rated += 1;
    else tally.no_entry += 1;
    await sleep(OMDB_PACE_MS);
  }
  console.log(`[enrich-shows] omdb_backfill: ${JSON.stringify(tally)}`);
  return json({ mode: "omdb_backfill", candidates: rows.length, ...tally }, 200);
}

// ---------------------------------------------------------------------------
// Recommendation refresh (?mode=recs_refresh): TMDB /recommendations for
// library titles whose edges are missing or older than 14 days (see
// recs_refresh_candidates). apply_tmdb_recommendations replaces the title's
// TMDB edges, linking only titles already in the catalog, and stamps
// recs_checked_at — also when TMDB returns nothing, so a title isn't retried
// every run.
// ---------------------------------------------------------------------------
const RECS_BATCH = 20;

interface TmdbListItem {
  id: number;
  name?: string;
  title?: string;
  media_type?: string;
}

async function runRecsRefresh(admin: SupabaseClient): Promise<Response> {
  const { data, error } = await admin.rpc("recs_refresh_candidates", { p_limit: RECS_BATCH });
  if (error) return json({ error: `candidates failed: ${error.message}` }, 500);

  const rows = (data ?? []) as Array<{ id: number; tmdb_id: number; type: "tv" | "movie" }>;
  const tally = { checked: 0, edges: 0, failed: 0 };
  for (const row of rows) {
    let items: Array<{ tmdb_id: number; name: string }> = [];
    try {
      const res = await tmdb<{ results?: TmdbListItem[] }>(`/${row.type}/${row.tmdb_id}/recommendations`);
      items = (res.results ?? [])
        .map((r) => ({ tmdb_id: r.id, name: (r.name ?? r.title ?? "").trim() }))
        .filter((r) => r.tmdb_id > 0 && r.name !== "");
    } catch (err) {
      if (!(err instanceof TmdbNotFound)) {
        tally.failed += 1;
        console.error(`[enrich-shows] recs ${row.type}/${row.tmdb_id}:`, err instanceof Error ? err.message : err);
        continue; // not stamped: retried on a later run
      }
      // 404: the title is gone from TMDB — stamp it with no edges.
    }
    const { data: n, error: applyErr } = await admin.rpc("apply_tmdb_recommendations", {
      p_source: row.id,
      p_items: items,
    });
    if (applyErr) {
      tally.failed += 1;
      console.error(`[enrich-shows] apply recs ${row.id}: ${applyErr.message}`);
      continue;
    }
    tally.checked += 1;
    tally.edges += (n as number) ?? 0;
  }
  console.log(`[enrich-shows] recs_refresh: ${JSON.stringify(tally)}`);
  return json({ mode: "recs_refresh", candidates: rows.length, ...tally }, 200);
}

// ---------------------------------------------------------------------------
// Trending import (?mode=trending_import): TMDB's weekly trending TV and
// movies (first page of each, 20 titles) into tmdb_trending. Titles missing
// from the catalog are added as shells and enriched by the regular cron.
// ---------------------------------------------------------------------------
async function runTrendingImport(admin: SupabaseClient): Promise<Response> {
  const out: Record<string, number | string> = {};
  for (const type of ["tv", "movie"] as const) {
    try {
      const res = await tmdb<{ results?: TmdbListItem[] }>(`/trending/${type}/week`);
      const items = (res.results ?? [])
        .map((r) => ({ tmdb_id: r.id, name: (r.name ?? r.title ?? "").trim() }))
        .filter((r) => r.tmdb_id > 0 && r.name !== "");
      if (items.length === 0) {
        out[type] = "empty response, kept previous list";
        continue;
      }
      const { data, error } = await admin.rpc("apply_tmdb_trending", { p_type: type, p_items: items });
      if (error) throw new Error(error.message);
      out[type] = data as number;
    } catch (err) {
      out[type] = `failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  console.log(`[enrich-shows] trending_import: ${JSON.stringify(out)}`);
  const failed = Object.values(out).some((v) => typeof v === "string" && v.startsWith("failed"));
  return json({ mode: "trending_import", ...out }, failed ? 500 : 200);
}

// ---------------------------------------------------------------------------
// Air times (?mode=airtimes): exact release times from TVmaze for shows someone is
// watching with an episode in the next 30 days (tvmaze_candidates). apply_tvmaze_airtimes
// stores a time only where TVmaze has a real airtime and stamps tvmaze_checked_at, also
// when TVmaze has no match, so a show isn't retried every run. Stops on HTTP 429.
// ---------------------------------------------------------------------------
const AIRTIMES_BATCH = 25;

async function runAirtimes(admin: SupabaseClient): Promise<Response> {
  const { data, error } = await admin.rpc("tvmaze_candidates", { p_limit: AIRTIMES_BATCH });
  if (error) return json({ error: `candidates failed: ${error.message}` }, 500);

  const rows = (data ?? []) as Array<{
    id: number;
    tvmaze_id: number | null;
    imdb_id: string | null;
    tvdb_id: number | null;
  }>;
  const tally = { checked: 0, no_match: 0, stamped_episodes: 0, failed: 0, stopped_on_limit: false };
  for (const row of rows) {
    let tvmazeId: number | null = row.tvmaze_id;
    let items: unknown[] = [];
    try {
      if (tvmazeId === null) tvmazeId = await lookupTvmazeId(row.imdb_id, row.tvdb_id);
      let eps = tvmazeId === null ? null : await fetchTvmazeEpisodes(tvmazeId);
      if (eps === null && row.tvmaze_id !== null) {
        // stored id no longer exists on TVmaze (deleted or merged there): look it up again
        tvmazeId = await lookupTvmazeId(row.imdb_id, row.tvdb_id);
        eps = tvmazeId === null ? null : await fetchTvmazeEpisodes(tvmazeId);
      }
      if (eps === null) tvmazeId = null;
      items = eps ?? [];
    } catch (err) {
      if (err instanceof TvmazeRateLimited) {
        tally.stopped_on_limit = true;
        break;
      }
      tally.failed += 1;
      console.error(`[enrich-shows] airtimes ${row.id}:`, err instanceof Error ? err.message : err);
      continue; // not stamped: retried on a later run
    }
    const { data: n, error: applyErr } = await admin.rpc("apply_tvmaze_airtimes", {
      p_show: row.id,
      p_tvmaze_id: tvmazeId,
      p_items: items,
    });
    if (applyErr) {
      tally.failed += 1;
      console.error(`[enrich-shows] apply airtimes ${row.id}: ${applyErr.message}`);
      continue;
    }
    tally.checked += 1;
    if (tvmazeId === null) tally.no_match += 1;
    tally.stamped_episodes += (n as number) ?? 0;
  }
  console.log(`[enrich-shows] airtimes: ${JSON.stringify(tally)}`);
  return json({ mode: "airtimes", candidates: rows.length, ...tally }, 200);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, content-type, x-enrich-secret",
        "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      },
    });
  }
  if (req.method !== "POST" && req.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  // AUTH (v2): the gateway is already gating this endpoint via the deploy
  // config (`--no-verify-jwt`). Byte-comparing the caller's bearer against
  // SUPABASE_SERVICE_ROLE_KEY does NOT work because the gateway rewrites
  // tokens — that was the previous 401 bug. Here we accept a shared secret
  // in a dedicated header, which pg_cron passes explicitly.
  // Fails closed (2026-11-30): without ENRICH_SHOWS_SECRET nobody can call this —
  // it used to be open, letting anyone spend the TMDB/OMDb/TVmaze budget.
  const requiredSecret = Deno.env.get("ENRICH_SHOWS_SECRET");
  if (!requiredSecret) {
    return json({ error: "ENRICH_SHOWS_SECRET is not set; refusing all calls" }, 503);
  }
  if (!secretMatches(req.headers.get("x-enrich-secret"), requiredSecret)) {
    return json({ error: "Forbidden: bad or missing x-enrich-secret" }, 403);
  }

  const url = new URL(req.url);
  let requested = Number(url.searchParams.get("batchSize"));
  if (req.method === "POST") {
    try {
      const body = (await req.json()) as { batchSize?: number };
      if (body?.batchSize) requested = Number(body.batchSize);
    } catch {
      // empty body is fine
    }
  }
  const batchSize = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_BATCH)
    : DEFAULT_BATCH;

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json(
      { error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set in the runtime" },
      500,
    );
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const mode = url.searchParams.get("mode");
  if (mode === "omdb_backfill") return await runOmdbBackfill(admin);
  if (mode === "recs_refresh") return await runRecsRefresh(admin);
  if (mode === "trending_import") return await runTrendingImport(admin);
  if (mode === "airtimes") return await runAirtimes(admin);

  try {
    // CLAIM: call the single, unambiguous RPC (migration 0007 removed the
    // wrapper). Parameter names match the SQL signature from migration 0002.
    const { data: claimed, error: claimErr } = await admin.rpc(
      "claim_shows_for_enrichment",
      { p_batch_size: batchSize, p_max_attempts: MAX_ATTEMPTS },
    );
    if (claimErr) throw new Error(`claim failed: ${claimErr.message}`);

    const shows = (claimed ?? []) as ClaimedShow[];
    console.log(`[enrich-shows] claimed ${shows.length} shows`);

    const results: Array<Record<string, unknown>> = [];

    for (const show of shows) {
      const { query, year } = prepareQuery(show.name);
      try {
        const { count: epCount, error: epErr } = await admin
          .from("episodes")
          .select("id", { count: "exact", head: true })
          .eq("show_id", show.id);
        if (epErr) throw new Error(`episode count failed: ${epErr.message}`);
        const resolution = await resolveMedia(show, (epCount ?? 0) > 0);
        if (!resolution) {
          const detail = `No TMDB match for "${show.name}" (query="${query}"${year ? `, year=${year}` : ""})`;
          console.log(`[enrich-shows] not_found: ${detail}`);
          await admin
            .from("shows")
            .update({ needs_enrichment: false, enrichment_error: detail })
            .eq("id", show.id);
          results.push({ showId: show.id, name: show.name, status: "not_found" });
          continue;
        }

        // DUPLICATE CHECK. If another row of the SAME type already holds this
        // tmdb_id, enriching this one would die on the (type, tmdb_id) unique
        // index and leave a poster-less shell in people's libraries. Instead,
        // queue (dup, canonical) for a human-reviewed merge (show_merge_queue
        // / merge_queued_shows); nothing merges here. A row of the OTHER type
        // with the same number is a different title — TMDB's TV and movie ids
        // are separate spaces — and is not a conflict, so the type filter is
        // required (without it .maybeSingle() errors when both exist).
        const { data: holder, error: holderErr } = await admin
          .from("shows")
          .select("id, name, type")
          .eq("tmdb_id", resolution.tmdbId)
          .eq("type", resolution.media)
          .neq("id", show.id)
          .maybeSingle();
        if (holderErr) throw new Error(`duplicate check failed: ${holderErr.message}`);

        if (holder) {
          const { error: qErr } = await admin.from("show_merge_queue").upsert(
            {
              dup_id: show.id,
              canonical_id: holder.id,
              tmdb_id: resolution.tmdbId,
              media: resolution.media,
              dup_name: show.name,
              canonical_name: holder.name,
            },
            { onConflict: "dup_id", ignoreDuplicates: true },
          );
          // Throw (not continue): the row keeps needs_enrichment and is
          // retried, rather than being parked with nothing in the queue.
          if (qErr) throw new Error(`merge queue insert failed: ${qErr.message}`);
          const note = `duplicate_of:${holder.id} (tmdb ${resolution.tmdbId}) — queued for merge`;
          await admin
            .from("shows")
            .update({ needs_enrichment: false, enrichment_error: note })
            .eq("id", show.id);
          console.log(`[enrich-shows] duplicate: ${show.name} (${show.id}) → ${holder.name} (${holder.id})`);
          results.push({ showId: show.id, name: show.name, status: "duplicate", canonicalId: holder.id });
          continue;
        }

        const stats = resolution.media === "movie"
          ? await enrichMovie(admin, show, resolution.tmdbId)
          : await enrichTv(admin, show, resolution.tmdbId);

        console.log(
          `[enrich-shows] enriched: ${show.name} → ${resolution.matchedTitle} ` +
          `(${resolution.media}, tmdb_id=${resolution.tmdbId})`,
        );
        results.push({
          showId: show.id,
          name: show.name,
          matchedTitle: resolution.matchedTitle,
          status: "enriched",
          type: resolution.media,
          tmdbId: resolution.tmdbId,
          ...stats,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[enrich-shows] failed: ${show.name} — ${message}`);
        // Keep needs_enrichment=true; the attempt counter (bumped at claim
        // time) retires this row after MAX_ATTEMPTS.
        await admin
          .from("shows")
          .update({ enrichment_error: message.slice(0, 1000) })
          .eq("id", show.id);
        results.push({ showId: show.id, name: show.name, status: "failed", error: message });
      }
    }

    const { count: remaining } = await admin
      .from("shows")
      .select("id", { count: "exact", head: true })
      .eq("needs_enrichment", true)
      .lt("enrichment_attempts", MAX_ATTEMPTS);

    return json(
      {
        claimed: shows.length,
        enriched: results.filter((r) => r.status === "enriched").length,
        notFound: results.filter((r) => r.status === "not_found").length,
        failed: results.filter((r) => r.status === "failed").length,
        duplicates: results.filter((r) => r.status === "duplicate").length,
        remainingInQueue: remaining ?? 0,
        results,
      },
      200,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[enrich-shows] fatal:", message);
    return json({ error: message }, 500);
  }
});