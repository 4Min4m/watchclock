import { createClient } from "npm:@supabase/supabase-js@2";

const TMDB_KEY = Deno.env.get("TMDB_API_KEY")!;

// Tuned for an interactive, user-initiated request — unlike enrich-shows'
// batch job, nobody is watching a progress bar while THAT retries for 15s.
// Worst case here (2 retries, capped backoff) adds a few seconds, not tens.
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 300;
const MAX_BACKOFF_MS = 3_000;
const FETCH_TIMEOUT_MS = 8_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function backoff(attempt: number): number {
  return Math.floor(Math.random() * Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS));
}

/**
 * Fetches from TMDB with retry on transient failures (network errors, 429,
 * 5xx). Without this, a single TMDB rate-limit blip surfaces straight to the
 * user as a failed search — the same class of bug enrich-shows' retry logic
 * exists to avoid, just sized for a live request instead of a batch job.
 */
async function fetchTmdbWithRetry(url: string): Promise<Response> {
  let lastError: Error = new Error("no attempts made");
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < MAX_RETRIES) await sleep(backoff(attempt));
      continue;
    }

    if (res.ok || res.status === 404) return res;

    if (res.status === 429 || res.status >= 500) {
      const retryAfter = Number(res.headers.get("retry-after"));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, MAX_BACKOFF_MS)
        : backoff(attempt);
      lastError = new Error(`TMDB ${res.status}`);
      await res.body?.cancel();
      if (attempt < MAX_RETRIES) {
        await sleep(wait);
        continue;
      }
    }
    return res; // non-retryable status, or retries exhausted — let the caller inspect it
  }
  throw lastError;
}

Deno.serve(async (req) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return new Response("Unauthorized", { status: 401, headers: cors });
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return new Response("Unauthorized", { status: 401, headers: cors });

    // Rate limit: 30 searches/minute/user. Generous for real typing (the
    // frontend already debounces), but stops a script hammering this
    // endpoint directly and burning through TMDB's own quota.
    const { data: allowed, error: rlError } = await sb.rpc("check_rate_limit", {
      p_user_id: user.id,
      p_bucket: "search-tmdb",
      p_max: 30,
      p_window_seconds: 60,
    });
    if (rlError) {
      // Fail open: a broken/missing rate-limit table shouldn't take down
      // search entirely. Log it so it doesn't go unnoticed.
      console.error("Rate limit check failed:", rlError.message);
    } else if (!allowed) {
      return new Response(JSON.stringify({ error: "Too many searches — try again in a moment.", results: [] }),
        { status: 429, headers: { ...cors, "Content-Type": "application/json" } });
    }

    const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
    if (q.length < 2) {
      return new Response(JSON.stringify({ results: [] }),
        { headers: { ...cors, "Content-Type": "application/json" } });
    }

    const url = `https://api.themoviedb.org/3/search/tv?api_key=${TMDB_KEY}` +
                `&query=${encodeURIComponent(q)}&page=1`;
    const res = await fetchTmdbWithRetry(url);
    if (!res.ok) throw new Error(`TMDB ${res.status}`);
    const json = await res.json();

    const tmdbIds = (json.results ?? []).slice(0, 6).map((r: any) => r.id);
    const { data: existing } = await sb.from("shows")
      .select("tmdb_id").in("tmdb_id", tmdbIds.length ? tmdbIds : [0]);
    const have = new Set((existing ?? []).map((r: any) => r.tmdb_id));

    const results = (json.results ?? [])
      .filter((r: any) => !have.has(r.id))
      .slice(0, 6)
      .map((r: any) => ({
        tmdb_id: r.id,
        name: r.name,
        year: r.first_air_date ? String(r.first_air_date).slice(0, 4) : "",
        poster_path: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null,
      }));

    return new Response(JSON.stringify({ results }),
      { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e), results: [] }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
