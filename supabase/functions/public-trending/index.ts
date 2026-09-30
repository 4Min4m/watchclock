// PUBLIC — deliberately unauthenticated. This runs on the Discover page,
// which is shown to signed-out visitors, so there's no session to check.
//
// Kept deliberately narrow to stay safe as an open endpoint: exactly one
// fixed TMDB call, no user-supplied query parameters forwarded anywhere —
// so this can never become an open TMDB proxy the way a free-text search
// endpoint could. Responses are also marked cacheable (Cache-Control below)
// since the result is identical for every visitor, which keeps an
// unauthenticated route from hammering TMDB on repeat hits.

const TMDB_KEY = Deno.env.get("TMDB_API_KEY")!;

// Same interactive-request tuning as search-tmdb: a visitor is waiting on
// this, so retries stay few and short rather than enrich-shows' batch-job
// backoff.
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 300;
const MAX_BACKOFF_MS = 3_000;
const FETCH_TIMEOUT_MS = 8_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function backoff(attempt: number): number {
  return Math.floor(Math.random() * Math.min(BASE_BACKOFF_MS * 2 ** attempt, MAX_BACKOFF_MS));
}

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

    if (res.ok) return res;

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
    return res;
  }
  throw lastError;
}

interface TmdbTrendingItem {
  id: number;
  media_type: "tv" | "movie" | "person";
  name?: string;
  title?: string;
  first_air_date?: string;
  release_date?: string;
  poster_path: string | null;
  overview?: string;
  vote_average?: number;
}

Deno.serve(async (req) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "content-type",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const url = `https://api.themoviedb.org/3/trending/all/week?api_key=${TMDB_KEY}`;
    const res = await fetchTmdbWithRetry(url);
    if (!res.ok) throw new Error(`TMDB ${res.status}`);
    const json = await res.json();

    const results = ((json.results ?? []) as TmdbTrendingItem[])
      .filter((r) => r.poster_path && (r.media_type === "tv" || r.media_type === "movie"))
      .slice(0, 12)
      .map((r) => {
        const date = r.first_air_date ?? r.release_date ?? "";
        return {
          tmdb_id: r.id,
          type: r.media_type,
          name: r.name ?? r.title ?? "Untitled",
          year: date ? date.slice(0, 4) : "",
          poster_path: `https://image.tmdb.org/t/p/w500${r.poster_path}`,
          overview: r.overview ?? "",
          rating: typeof r.vote_average === "number" ? Math.round(r.vote_average * 10) / 10 : null,
        };
      });

    return new Response(JSON.stringify({ results }), {
      headers: {
        ...cors,
        "Content-Type": "application/json",
        // Identical response for every visitor — safe to cache at the edge,
        // and it's what keeps this public route cheap to leave open.
        "Cache-Control": "public, max-age=1800",
      },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e), results: [] }), {
      status: 500,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
