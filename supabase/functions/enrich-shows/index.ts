/**
 * Edge Function: enrich-shows
 *
 * Hydrates un-enriched catalog rows (shell records from the TV Time import)
 * with TMDB metadata. Designed to run every minute from pg_cron until the
 * queue drains, then keep running as a no-op safety net for future imports.
 *
 * Pipeline per invocation:
 *   1. AUTH — the Authorization bearer must equal the service-role key
 *      (pg_cron sends it from Vault); anything else is rejected.
 *   2. CLAIM — `claim_shows_for_enrichment(batch)` (migration 0002) grabs
 *      10–15 rows atomically with FOR UPDATE SKIP LOCKED and bumps the
 *      attempt counter, so overlapping cron ticks process disjoint batches
 *      and poison rows retire after 5 attempts.
 *   3. CLASSIFY — /find by tvdb_id (TV Time's canonical key) → TV hit, else
 *      /search/multi by title → media_type 'tv' | 'movie'.
 *   4. MOVIE  — update metadata, set type='movie', DONE (no seasons).
 *      TV     — update metadata, set type='tv', fetch every season's episode
 *      list via append_to_response (20 seasons per request), upsert seasons
 *      on (show_id, season_number) and episodes on (season_id,
 *      episode_number) — after backfilling any NULL season_ids left by the
 *      importer so the upserts merge instead of colliding.
 *
 * Rate limiting: every TMDB request is preceded by a 250 ms pace (≈4 req/s,
 * far under TMDB's ceiling) and wrapped in retry-with-backoff that honors
 * Retry-After on 429 and jitters on 5xx/network errors.
 *
 * Deploy:   supabase functions deploy enrich-shows
 * Secrets:  supabase secrets set TMDB_API_KEY=your_v3_key
 *           (or TMDB_READ_ACCESS_TOKEN=your_v4_token — either works)
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const TMDB_BASE = "https://api.themoviedb.org/3";
const IMG = "https://image.tmdb.org/t/p";
const POSTER_SIZE = "w500";
const BACKDROP_SIZE = "w1280";
const STILL_SIZE = "w300";

const DEFAULT_BATCH = 12;           // 10–15 per invocation, per requirements
const MAX_BATCH = 15;
const PACE_MS = 250;                // sleep before every TMDB request
const MAX_RETRIES = 4;
const BASE_BACKOFF_MS = 600;
const MAX_BACKOFF_MS = 15_000;
const SEASONS_PER_REQUEST = 20;     // TMDB append_to_response cap
const DB_CHUNK = 500;

// ---------------------------------------------------------------------------
// Tiny utilities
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
    headers: { Accept: "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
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
    await sleep(PACE_MS); // lightweight pacing — the primary 429 protection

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

/** Exponential backoff with full jitter. */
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
    name?: string;   // tv
    title?: string;  // movie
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
  external_ids?: { imdb_id?: string | null };
  [key: `season/${number}`]: TvSeason | undefined;
}
interface MovieDetails {
  id: number;
  title: string;
  overview: string | null;
  status: string | null; // "Released", "In Production", …
  release_date: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: Array<{ name: string }>;
  imdb_id: string | null;
}

// ---------------------------------------------------------------------------
// Classification: tvdb_id → TV; otherwise title → /search/multi
// ---------------------------------------------------------------------------
interface ClaimedShow {
  id: number;
  name: string;
  tvdb_id: number | null;
  tmdb_id: number | null;
  type: string | null;
}

type Resolution =
  | { media: "tv"; tmdbId: number }
  | { media: "movie"; tmdbId: number }
  | null;

async function resolveMedia(show: ClaimedShow): Promise<Resolution> {
  // Already classified + linked (e.g. partial previous run) → reuse.
  if (show.tmdb_id !== null && (show.type === "tv" || show.type === "movie")) {
    return { media: show.type, tmdbId: show.tmdb_id };
  }

  if (show.tvdb_id !== null) {
    try {
      const found = await tmdb<FindResponse>(`/find/${show.tvdb_id}`, {
        external_source: "tvdb_id",
      });
      if (found.tv_results.length > 0) return { media: "tv", tmdbId: found.tv_results[0].id };
      if (found.movie_results.length > 0) return { media: "movie", tmdbId: found.movie_results[0].id };
    } catch (err) {
      if (!(err instanceof TmdbNotFound)) throw err;
    }
  }

  const query = show.name.trim();
  if (!query || /^TVDB #\d+$/i.test(query)) return null;

  const search = await tmdb<MultiSearchResponse>("/search/multi", { query });
  const candidates = search.results.filter(
    (r) => r.media_type === "tv" || r.media_type === "movie",
  );
  if (candidates.length === 0) return null;

  const exact = candidates.find(
    (r) => (r.name ?? r.title ?? "").toLowerCase() === query.toLowerCase(),
  );
  const pick = exact ?? candidates[0]; // results arrive popularity-ordered
  return { media: pick.media_type as "tv" | "movie", tmdbId: pick.id };
}

// ---------------------------------------------------------------------------
// Enrichment paths
// ---------------------------------------------------------------------------
async function enrichMovie(admin: SupabaseClient, show: ClaimedShow, tmdbId: number) {
  const m = await tmdb<MovieDetails>(`/movie/${tmdbId}`);
  const { error } = await admin
    .from("shows")
    .update({
      type: "movie",
      tmdb_id: m.id,
      imdb_id: m.imdb_id,
      name: m.title || show.name,
      overview: m.overview,
      status: m.status,
      first_air_date: dateOrNull(m.release_date),
      poster_path: img(m.poster_path, POSTER_SIZE),
      backdrop_path: img(m.backdrop_path, BACKDROP_SIZE),
      genres: m.genres.map((g) => g.name),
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
    append_to_response: "external_ids",
  });

  const { error: showErr } = await admin
    .from("shows")
    .update({
      type: "tv",
      tmdb_id: details.id,
      imdb_id: details.external_ids?.imdb_id ?? null,
      name: details.name || show.name,
      overview: details.overview,
      status: normalizeTvStatus(details.status),
      first_air_date: dateOrNull(details.first_air_date),
      poster_path: img(details.poster_path, POSTER_SIZE),
      backdrop_path: img(details.backdrop_path, BACKDROP_SIZE),
      genres: details.genres.map((g) => g.name),
      metadata_source: "tmdb",
    })
    .eq("id", show.id);
  if (showErr) throw new Error(`show update failed: ${showErr.message}`);

  // -- fetch full seasons, 20 per request (each request paced by 250 ms) ----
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

  // -- seasons: conflict on (show_id, season_number) -------------------------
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

  // -- backfill: imported episodes may carry NULL season_id; attach them so
  //    the (season_id, episode_number) upsert MERGES instead of tripping the
  //    legacy (show_id, season_number, episode_number) unique. --------------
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

  // -- episodes: conflict on (season_id, episode_number) ---------------------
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
      // tvdb_id intentionally omitted: upserts only touch provided columns,
      // so ids captured during the TV Time import are preserved.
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
Deno.serve(async (req) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return json({ error: "Method not allowed" }, 405);
  }

  // AUTH: only the service-role key may trigger enrichment.
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!bearer || bearer !== serviceRoleKey) {
    return json({ error: "Unauthorized" }, 401);
  }

  const url = new URL(req.url);
  let requested = Number(url.searchParams.get("batchSize"));
  if (req.method === "POST") {
    const body = (await req.json().catch(() => ({}))) as { batchSize?: number };
    if (body.batchSize) requested = Number(body.batchSize);
  }
  const batchSize = Number.isFinite(requested) && requested > 0
    ? Math.min(Math.floor(requested), MAX_BATCH)
    : DEFAULT_BATCH;

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  try {
    // CLAIM: atomic, concurrency-safe, attempt-counted (migration 0002).
    const { data: claimed, error: claimErr } = await admin.rpc(
      "claim_shows_for_enrichment",
      { p_batch_size: batchSize },
    );
    if (claimErr) throw new Error(`claim failed: ${claimErr.message}`);

    const shows = (claimed ?? []) as ClaimedShow[];
    const results: Array<Record<string, unknown>> = [];

    // Sequential on purpose: combined with the 250 ms pace this bounds us to
    // ~4 TMDB req/s regardless of batch composition.
    for (const show of shows) {
      try {
        const resolution = await resolveMedia(show);
        if (!resolution) {
          await admin
            .from("shows")
            .update({
              needs_enrichment: false, // retire: unmatchable, don't churn
              enrichment_error: "No TMDB match via tvdb_id or title search",
            })
            .eq("id", show.id);
          results.push({ showId: show.id, name: show.name, status: "not_found" });
          continue;
        }

        const stats = resolution.media === "movie"
          ? await enrichMovie(admin, show, resolution.tmdbId)
          : await enrichTv(admin, show, resolution.tmdbId);

        results.push({
          showId: show.id,
          name: show.name,
          status: "enriched",
          type: resolution.media,
          ...stats,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[enrich] show ${show.id} ("${show.name}"):`, message);
        // Leave needs_enrichment=true: the claim's attempt counter retires
        // the row permanently after 5 failed claims.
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
      .lt("enrichment_attempts", 5);

    return json(
      {
        claimed: shows.length,
        enriched: results.filter((r) => r.status === "enriched").length,
        notFound: results.filter((r) => r.status === "not_found").length,
        failed: results.filter((r) => r.status === "failed").length,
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