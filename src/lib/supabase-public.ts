import { createClient } from "@supabase/supabase-js";

/**
 * Stateless anon client for route loaders and server routes (audit M9): public pages render on the
 * server, where no user session exists and nothing may be shared between requests. Reads only
 * what RLS lets anyone read (catalog, public profiles).
 */
export const publicSupabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY) as string,
  // Own storage key: sharing the main client's key makes supabase-js warn about two auth clients.
  { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "sb-public-anon" } },
);
