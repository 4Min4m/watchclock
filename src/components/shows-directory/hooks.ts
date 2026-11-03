import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { Show, PersonalRecommendation } from "@/lib/types";

export type CatalogMode = "tv" | "movie";

/** Cards per "Load more" step in the Browse grid. */
export const BROWSE_PAGE = 60;

export type BrowseSort = "name" | "recent";

/** Exactly the columns ShowCard reads. */
export interface BrowseRow {
  id: number;
  slug: string | null;
  name: string;
  poster_path: string | null;
  first_air_date: string | null;
  status: string | null;
}

interface BrowsePage {
  total: number;
  /** Titles matching the text filter that are hidden because they're in the library. */
  hidden_matches: number;
  rows: BrowseRow[];
}

/**
 * Browse grid, paged server-side by the browse_catalog RPC: postered titles of
 * one type, minus everything in the caller's library, filtered by genre and a
 * name substring, sorted A–Z or newest. Replaces downloading the whole catalog
 * with select("*") and filtering client-side. Each "Load more" fetches the
 * next BROWSE_PAGE rows; the offset is the number of rows already loaded.
 */
export function useBrowseCatalog(args: {
  mode: CatalogMode;
  genre: string | null;
  sort: BrowseSort;
  query: string;
}) {
  const { mode, genre, sort, query } = args;
  return useInfiniteQuery({
    queryKey: ["browse-catalog", mode, genre, sort, query],
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<BrowsePage> => {
      const { data, error } = await supabase.rpc("browse_catalog", {
        p_mode: mode,
        p_genre: genre,
        p_sort: sort,
        p_query: query || null,
        p_limit: BROWSE_PAGE,
        p_offset: pageParam,
      });
      if (error) throw error;
      return data as BrowsePage;
    },
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.rows.length, 0);
      return last.rows.length > 0 && loaded < last.total ? loaded : undefined;
    },
    // Keep the current grid on screen while a new filter's first page loads.
    placeholderData: keepPreviousData,
  });
}

/** Genre chips for one catalog type (first 12, alphabetical). */
export function useBrowseGenres(mode: CatalogMode) {
  return useQuery({
    queryKey: ["browse-genres", mode],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("browse_catalog_genres", { p_mode: mode });
      if (error) throw error;
      return (data ?? []) as string[];
    },
  });
}

/**
 * TMDB's weekly trending titles of one type that are in the catalog and not
 * in the caller's library (tmdb_trending, refreshed by the weekly
 * trending_import job). Empty until that job has run once.
 */
export function useTmdbTrending(mode: CatalogMode) {
  return useQuery({
    queryKey: ["tmdb-trending", mode],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_tmdb_trending", { p_type: mode, p_limit: 12 });
      if (error) throw error;
      return (data ?? []) as BrowseRow[];
    },
  });
}

/** Personal movie picks (TMDB edges from movies you watched, director, genres). */
export function useMoviePicks(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["movie-picks", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_movie_picks", { p_limit: 12 });
      if (error) throw error;
      return (data ?? []) as PersonalRecommendation[];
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
 * Movie mode's last-resort rail when there are no picks and TMDB trending
 * hasn't been imported yet: newest enriched movies, always populated.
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
 * Browse's rails (recs / popular / newest) hide these — Browse is for finding
 * something NEW. The main grid excludes them server-side in browse_catalog. Paged under PostgREST's 1000-row cap: heavy users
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
