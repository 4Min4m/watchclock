// TVmaze client for exact episode release times (?mode=airtimes).
// API: https://www.tvmaze.com/api — no key; at least 20 calls / 10 s per IP (HTTP 429 above);
// responses cached up to 60 min. Data is CC BY-SA: credit TVmaze with a link (About page).

const TVMAZE_BASE = "https://api.tvmaze.com";
export const TVMAZE_PACE_MS = 600; // ~1.7 calls/s, far below the limit

export class TvmazeRateLimited extends Error {}

export interface TvmazeEpisodeItem {
  season: number;
  number: number;
  airdate: string;
  airtime: string; // "" when TVmaze has no time (streaming drops)
  airstamp: string; // UTC; a placeholder when airtime is ""
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function get(path: string): Promise<Response | null> {
  await sleep(TVMAZE_PACE_MS);
  const res = await fetch(`${TVMAZE_BASE}${path}`, {
    headers: { Accept: "application/json", "User-Agent": "WatchClock (episode air times)" },
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (res.status === 429) {
    await res.body?.cancel();
    throw new TvmazeRateLimited(path);
  }
  if (!res.ok) {
    const body = (await res.text()).slice(0, 200);
    throw new Error(`TVmaze ${res.status} on ${path}: ${body}`);
  }
  return res;
}

/** TVmaze show id by IMDb id, then TheTVDB id. null = no match. */
export async function lookupTvmazeId(imdbId: string | null, tvdbId: number | null): Promise<number | null> {
  const tries: string[] = [];
  if (imdbId && /^tt\d+$/.test(imdbId)) tries.push(`/lookup/shows?imdb=${imdbId}`);
  if (tvdbId && tvdbId > 0) tries.push(`/lookup/shows?thetvdb=${tvdbId}`);
  for (const path of tries) {
    const res = await get(path);
    if (!res) continue;
    const show = (await res.json()) as { id?: number };
    if (typeof show.id === "number" && show.id > 0) return show.id;
  }
  return null;
}

/** Regular episodes of a TVmaze show (specials excluded). null = show gone from TVmaze. */
export async function fetchTvmazeEpisodes(tvmazeId: number): Promise<TvmazeEpisodeItem[] | null> {
  const res = await get(`/shows/${tvmazeId}/episodes`);
  if (!res) return null;
  const rows = (await res.json()) as Array<{
    season?: number;
    number?: number | null;
    airdate?: string | null;
    airtime?: string | null;
    airstamp?: string | null;
  }>;
  return rows
    .filter((e) => typeof e.season === "number" && typeof e.number === "number" && e.airdate && e.airstamp)
    .map((e) => ({
      season: e.season!,
      number: e.number!,
      airdate: e.airdate!,
      airtime: (e.airtime ?? "").trim(),
      airstamp: e.airstamp!,
    }));
}
