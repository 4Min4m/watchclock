import { useQuery } from "@tanstack/react-query";

export interface TrendingItem {
  tmdb_id: number;
  type: "tv" | "movie";
  name: string;
  year: string;
  /** Full TMDB image URL (w500). */
  poster_path: string;
  overview: string;
  rating: number | null;
}

/** This week's 12 trending titles. Public: no session needed, so signed-out pages can show it. */
export function useTrending() {
  return useQuery({
    queryKey: ["public-trending"],
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-trending`);
      if (!res.ok) throw new Error(`${res.status}`);
      const json = await res.json();
      return (json.results ?? []) as TrendingItem[];
    },
  });
}
