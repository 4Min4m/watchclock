import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { Show, PersonalRecommendation } from "@/lib/types";

export type CatalogMode = "tv" | "movie";

const CATALOG_PAGE = 800;

/**
 * Fetches the ENTIRE postered catalog of one type, paged.
 *
 * This replaces the old `.limit(500)` — which was silently truncating: the
 * TV catalog has ~1,025 postered rows, so everything alphabetically past row
 * 500 never appeared on this page, and movies (~1,259) would be worse. Pages
 * of 800 stay under PostgREST's 1000-row cap (schema invariant #5), and the
 * `id` tiebreak on the name sort keeps pagination stable when names repeat —
 * same lesson as the watchlist's identical import timestamps. Verified
 * against a real catalog with deliberate duplicate names straddling a page
 * boundary: every row exactly once.
 *
 * Still `select("*")`: ShowCard's exact prop needs aren't confirmed, so
 * trimming columns is a follow-up, not a guess.
 */
export function useCatalog(mode: CatalogMode) {
  return useQuery({
    // "shows-all" prefix preserved so any existing
    // invalidateQueries({ queryKey: ["shows-all"] }) elsewhere still hits.
    queryKey: ["shows-all", mode],
    queryFn: async () => {
      const all: Show[] = [];
      for (let i = 0; i < 10; i++) {
        const from = i * CATALOG_PAGE;
        const { data, error } = await supabase
          .from("shows")
          .select("*")
          .eq("type", mode)
          .not("poster_path", "is", null)
          .order("name", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + CATALOG_PAGE - 1);
        if (error) throw error;
        const batch = (data ?? []) as Show[];
        all.push(...batch);
        if (batch.length < CATALOG_PAGE) break;
      }
      return all;
    },
  });
}

export function usePersonalRecommendations(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["personal-recs", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_personal_recommendations", {
        p_limit: 12,
      });
      if (error) throw error;
      return (data ?? []) as PersonalRecommendation[];
    },
  });
}

/**
 * Cold-start fallback for TV mode, unchanged: trending first, newest
 * enriched second, so the rail is never empty.
 */
export function usePopularShows(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["popular-fallback"],
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<Show[]> => {
      const { data: trending } = await supabase.rpc("get_trending_shows", {
        p_limit: 10,
      });

      if (trending && trending.length > 0) {
        return (trending as Array<{
          show_id: number;
          show_name: string;
          poster_path: string | null;
        }>).map((t) => ({
          id: t.show_id,
          name: t.show_name,
          poster_path: t.poster_path,
        }));
      }

      const { data, error } = await supabase
        .from("shows")
        .select("id, name, poster_path, first_air_date")
        .eq("type", "tv")
        .not("poster_path", "is", null)
        .order("id", { ascending: false })
        .limit(10);
      if (error) throw error;
      return (data ?? []) as Show[];
    },
  });
}

/**
 * Movie mode's rail. The recommendation matrix (204 seeded edges) is
 * TV-only and get_trending_shows predates movie activities, so neither fits;
 * newest enriched movies is honest and always populated. A movie-aware
 * trending variant is on the parked list.
 */
export function useNewestMovies(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ["newest-movies"],
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<Show[]> => {
      const { data, error } = await supabase
        .from("shows")
        .select("id, name, poster_path, first_air_date")
        .eq("type", "movie")
        .not("poster_path", "is", null)
        .order("id", { ascending: false })
        .limit(10);
      if (error) throw error;
      return (data ?? []) as Show[];
    },
  });
}

const LIBRARY_ID_PAGE = 900;

/**
 * Every show/movie id the user already has: anything in their library
 * (watchlist_items, any status) plus any movie they've logged a watch for.
 * Browse hides these — it's for finding something NEW, so titles you already
 * track are noise there. Paged under PostgREST's 1000-row cap: heavy users
 * have 1,000+ library rows, and an unpaged select would silently stop at
 * 1,000 and leak the rest back into Browse.
 */
export function useLibraryShowIds(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["library-show-ids", userId],
    queryFn: async () => {
      const ids = new Set<number>();
      const sources = [
        { table: "watchlist_items", order: "id" },
        { table: "user_movie_watches", order: "id" },
      ] as const;
      for (const src of sources) {
        for (let i = 0; i < 50; i++) {
          const from = i * LIBRARY_ID_PAGE;
          const { data, error } = await supabase
            .from(src.table)
            .select("show_id")
            .eq("user_id", userId!)
            .order(src.order, { ascending: true })
            .range(from, from + LIBRARY_ID_PAGE - 1);
          if (error) throw error;
          const batch = (data ?? []) as Array<{ show_id: number }>;
          for (const r of batch) ids.add(Number(r.show_id));
          if (batch.length < LIBRARY_ID_PAGE) break;
        }
      }
      return ids;
    },
  });
}
