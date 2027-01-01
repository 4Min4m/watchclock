/**
 * Telling "the service is down" apart from "this one thing failed", and "couldn't load" apart
 * from "there is nothing". Plain functions, no imports, so they run in tests and on any screen.
 */

/** PostgREST / Postgres codes that mean the database can't be reached or is overloaded. */
const SERVICE_CODES = new Set([
  "PGRST000", "PGRST001", "PGRST002", "PGRST003", // no connection, no schema cache, pool timeout
  "53300", "53400", "57014", "57P01", "57P02", "57P03", "08000", "08003", "08006",
]);
const NETWORK = /failed to fetch|networkerror|load failed|fetch failed|network request failed|timed? ?out/i;

/** True when the backend (or the way to it) is the problem, not this page or this data. */
export function isServiceError(error: unknown): boolean {
  if (error == null || typeof error !== "object") return false;
  const e = error as { name?: string; message?: string; code?: unknown; details?: unknown };
  if (e.name === "AuthRetryableFetchError" || e.name === "ServiceTimeout") return true;
  if (typeof e.code === "string" && e.code) return SERVICE_CODES.has(e.code);
  if (NETWORK.test(e.message ?? "")) return true;
  // supabase-js puts a gateway's 502/503 page in `message`, with no code from the database.
  // (A plain object; anything thrown by our own code is an Error.)
  return !(error instanceof Error);
}

/**
 * A query that has nothing to show because it failed, or because the device is offline (React
 * Query then pauses it without an error). Check this BEFORE any "nothing here yet" state.
 * False while loading, and when older data is still on screen.
 */
export function loadFailed(q: { data: unknown; isError: boolean; isPaused: boolean }): boolean {
  return q.data === undefined && (q.isError || q.isPaused);
}
