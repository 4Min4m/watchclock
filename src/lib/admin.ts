import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";

/**
 * Whether the signed-in user is a platform admin. Only decides what UI to show (the Admin link,
 * the admin page): every admin RPC checks platform_admins again in the database.
 */
export function useIsAdmin(): { isAdmin: boolean; isLoading: boolean } {
  const { user } = useAuth();
  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["is-admin", user?.id],
    staleTime: 10 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("is_platform_admin");
      if (error) throw error;
      return Boolean(data);
    },
  });
  return { isAdmin: q.data === true, isLoading: !!user?.id && q.isLoading };
}

export interface FeedbackMessage {
  id: number;
  message: string;
  page: string | null;
  user_agent: string | null;
  created_at: string;
  resolved_at: string | null;
  username: string | null;
}

/** "Report a problem" messages, newest first. `open` counts every open one, not just this page. */
export function useFeedback(resolved = false) {
  return useQuery({
    queryKey: ["admin-feedback", resolved],
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("admin_list_feedback", { p_resolved: resolved });
      if (error) throw error;
      return data as unknown as { open: number; items: FeedbackMessage[] };
    },
  });
}

/** Shape returned by get_admin_dashboard() (supabase/sql/2026-12-29_admin_dashboard.sql). */
export interface AdminDashboard {
  generated_at: string;
  users: {
    total: number; new_24h: number; new_7d: number; new_30d: number;
    active_24h: number; active_7d: number; active_30d: number;
    imported: number; suspended: number;
  };
  daily: Array<{ day: string; signups: number; active: number }>;
  last_7d: {
    episodes_watched: number; movies_watched: number; ratings: number; comments: number;
    follows: number; watchlist_adds: number; imports_completed: number; imports_failed: number;
  };
  totals: {
    episodes_logged: number; movies_logged: number; watchlist_items: number; ratings: number;
    comments: number; follows: number; catalog_shows: number; catalog_movies: number;
  };
  top_titles_7d: Array<{ id: number; name: string; type: "tv" | "movie"; poster_path: string | null; people: number }>;
  newest_users: Array<{ username: string; display_name: string | null; created_at: string; imported: boolean }>;
  open_reports: number;
  database_mb: number;
  database_limit_mb: number;
}

export interface GlobalPost {
  id: number;
  text: string;
  show_id: number | null;
  show_name: string | null;
  created_at: string;
  posted_by: string | null;
  comments: number;
}
