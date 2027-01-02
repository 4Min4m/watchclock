import { createClient } from "@supabase/supabase-js";

/**
 * Browser Supabase client for the WatchClock SPA.
 *
 * Security model: this client only ever holds the publishable (anon) key.
 * Every table the app touches is protected by RLS (read-all catalog,
 * write-own user data), and every read RPC is SECURITY INVOKER — so the
 * browser can talk to Postgres directly with no API layer in between.
 * The one thing that can NEVER run here is the TV Time ZIP importer
 * (service-role key + heavy parsing): that lives in the `import-tvtime`
 * Edge Function, invoked via `importFunctionUrl()` below.
 */
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseKey = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ??
  import.meta.env.VITE_SUPABASE_ANON_KEY) as string;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    "Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY — check your .env",
  );
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  // React Query already retries failed reads (about 7 s in all). Both together meant 35 s of loading
  // before a page could say that the service is down.
  db: { retry: false },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

/** Public anon key — needed as the `apikey` header when calling Edge Functions. */
export const SUPABASE_ANON_KEY = supabaseKey;

/** Full URL of a deployed Edge Function. */
export function functionUrl(name: string): string {
  return `${supabaseUrl.replace(/\/$/, "")}/functions/v1/${name}`;
}

/* ---------------------------------------------------------------------------
 * Image helpers.
 * NOTE: the enrichment worker stores FULL image URLs (https://image.tmdb.org/…)
 * in poster_path/backdrop_path, so the http branch is the common case; the
 * bare-path branches keep raw TMDB paths working too.
 * ------------------------------------------------------------------------- */
export const POSTER_BASE = "https://image.tmdb.org/t/p/w500";
export const BACKDROP_BASE = "https://image.tmdb.org/t/p/original";

export function posterUrl(path?: string | null) {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${POSTER_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function backdropUrl(path?: string | null) {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${BACKDROP_BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function slugify(input: string) {
  return input
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}
