import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { UserStats, FavoriteShow, ProfileRow, FollowListEntry } from "@/lib/types";

/**
 * These three are called from BOTH the authenticated `/profile` page and
 * the public, signed-out-accessible `/u/$username` page — they must work
 * with no session (anon key only). They're all RPCs rather than direct
 * table reads specifically so a SECURITY DEFINER function can aggregate
 * across whatever RLS would otherwise hide from an anonymous caller.
 * (Kept unverified from the *client* side — if a signed-out visitor sees an
 * empty public profile instead of real data, the RPCs need checking on the
 * database side for anon-role access, not this code.)
 */

export function useProfileByUsername(username?: string, initialData?: unknown) {
  return useQuery({
    ...(initialData !== undefined ? { initialData: initialData as never } : {}),
    enabled: !!username,
    queryKey: ["profile-by-username", username],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_profile_by_username", {
        p_username: username,
      });
      if (error) throw error;
      return (Array.isArray(data) ? data[0] : data) as ProfileRow | null;
    },
  });
}

/**
 * The signed-in user's own profile row. The ONE place that reads
 * queryKey ["profile", userId]: the dashboard greeting, the rail user card and
 * /profile used to each define their own query under this same key but with
 * different column lists. React Query shares one cache entry per key, so
 * whichever fetched first decided what the others saw — e.g. a greeting-first
 * load left the rail without avatar_url and /profile without bio until the
 * next refetch. One hook, the union of the columns, no partial rows.
 */
export function useOwnProfile(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["profile", userId],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, username, display_name, bio, avatar_url")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data as ProfileRow | null;
    },
  });
}

/** Reads the O(1) cached columns via get_user_stats — no live aggregation. */
export function useUserStats(userId?: string, initialData?: unknown) {
  return useQuery({
    ...(initialData !== undefined ? { initialData: initialData as never } : {}),
    enabled: !!userId,
    queryKey: ["user-stats", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_user_stats", { p_user_id: userId });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as UserStats | null;
      return row ?? {
        total_episodes: 0, total_minutes: 0, completed_shows_count: 0,
        followers_count: 0, following_count: 0, total_movies: 0, total_movie_minutes: 0,
      };
    },
  });
}

export function useFavorites(userId?: string, initialData?: unknown) {
  return useQuery({
    ...(initialData !== undefined ? { initialData: initialData as never } : {}),
    enabled: !!userId,
    queryKey: ["favorites", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_user_favorites", { p_user_id: userId });
      if (error) throw error;
      return (data ?? []) as FavoriteShow[];
    },
  });
}

const FOLLOW_LIST_PAGE_SIZE = 30;

/** Powers FollowListModal for both "followers" and "following" — same
 *  shape RPC either way, just a different underlying join direction. */
export function useFollowList(
  mode: "followers" | "following",
  userId?: string,
  viewerId?: string,
) {
  return useInfiniteQuery({
    enabled: !!userId,
    queryKey: ["follow-list", mode, userId, viewerId],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await supabase.rpc(
        mode === "followers" ? "get_followers" : "get_following",
        {
          p_user_id: userId,
          p_viewer_id: viewerId ?? null,
          p_limit: FOLLOW_LIST_PAGE_SIZE,
          p_offset: pageParam,
        },
      );
      if (error) throw error;
      return (data ?? []) as FollowListEntry[];
    },
    getNextPageParam: (lastPage, pages) =>
      lastPage.length < FOLLOW_LIST_PAGE_SIZE
        ? undefined
        : pages.reduce((n, p) => n + p.length, 0),
  });
}
