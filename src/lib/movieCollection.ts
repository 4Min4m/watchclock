import { supabase } from "@/lib/supabase";
import type { MovieCollectionItem } from "@/lib/types";

export const MOVIE_PAGE_SIZE = 500;

// Same defensive pagination as the watchlist: get_movie_collection returns
// total_items on every row (count(*) over ()), and the loop cap prevents a
// server bug from ever turning this into an infinite request storm.
export async function fetchMovieCollection(): Promise<MovieCollectionItem[]> {
  const all: MovieCollectionItem[] = [];
  let offset = 0;

  for (let i = 0; i < 25; i++) {
    const { data, error } = await supabase.rpc("get_movie_collection", {
      p_limit: MOVIE_PAGE_SIZE,
      p_offset: offset,
    });
    if (error) throw error;
    const batch = (data ?? []) as MovieCollectionItem[];
    all.push(...batch);
    const total = batch[0]?.total_items ?? all.length;
    if (batch.length < MOVIE_PAGE_SIZE || all.length >= total) break;
    offset += MOVIE_PAGE_SIZE;
  }

  return all;
}