import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Tv, Clock, Trophy, Film } from "lucide-react";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { formatWatchTime, formatCount } from "@/lib/format";
import type { AppMode } from "@/routes/_app";

/** The four cached stats live on `profiles` (0017 for TV, 0024 for movies),
 *  trigger-maintained and O(1) to read — no aggregation, so the dashboard
 *  stays instant. stat_minutes is TV episode minutes; stat_movie_minutes is
 *  movies; we blend them for the headline "time watched" in movie mode. */
interface ProfileStats {
  stat_episodes: number;
  stat_minutes: number;
  stat_completed: number;
  stat_movies: number;
  stat_movie_minutes: number;
}

function useProfileStats(userId: string | undefined) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["profile-stats", userId],
    staleTime: 30_000,
    queryFn: async (): Promise<ProfileStats> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("stat_episodes, stat_minutes, stat_completed, stat_movies, stat_movie_minutes")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return (data ?? {
        stat_episodes: 0, stat_minutes: 0, stat_completed: 0,
        stat_movies: 0, stat_movie_minutes: 0,
      }) as ProfileStats;
    },
  });
}

export function StatsStrip({ userId, mode }: { userId?: string; mode: AppMode }) {
  const q = useProfileStats(userId);
  const isMovies = mode === "movie";

  if (q.isLoading) {
    return (
      <div className="mb-10 grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
    );
  }

  // Zeros would look like lost history; the section below says what is wrong.
  if (loadFailed(q)) return null;

  const s = q.data ?? {
    stat_episodes: 0, stat_minutes: 0, stat_completed: 0,
    stat_movies: 0, stat_movie_minutes: 0,
  };

  const minutes = isMovies ? s.stat_minutes + s.stat_movie_minutes : s.stat_minutes;

  const cards = isMovies
    ? [
        { key: "movies",    icon: Film,   label: "Movies watched", value: formatCount(s.stat_movies),   primary: true },
        { key: "time",      icon: Clock,  label: "Time watched",   value: formatWatchTime(minutes),      primary: true },
        { key: "episodes",  icon: Tv,     label: "Episodes",       value: formatCount(s.stat_episodes), primary: false },
        { key: "completed", icon: Trophy, label: "Shows finished", value: formatCount(s.stat_completed),primary: false },
      ]
    : [
        { key: "episodes",  icon: Tv,     label: "Episodes watched", value: formatCount(s.stat_episodes), primary: true },
        { key: "time",      icon: Clock,  label: "Time watched",     value: formatWatchTime(s.stat_minutes), primary: true },
        { key: "completed", icon: Trophy, label: "Shows finished",   value: formatCount(s.stat_completed),primary: true },
        { key: "movies",    icon: Film,   label: "Movies watched",   value: formatCount(s.stat_movies),   primary: false },
      ];

  return (
    <div className="mb-10 grid grid-cols-2 gap-3 md:grid-cols-4">
      {cards.map((c, i) => {
        const Icon = c.icon;
        return (
          <motion.div
            key={c.key}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: i * 0.05 }}
            className={`rounded-2xl border p-4 ${
              c.primary ? "border-primary/25 bg-card" : "border-border bg-card/60"
            }`}
          >
            <div className="flex items-center gap-2">
              <Icon className={`h-4 w-4 ${c.primary ? "text-primary" : "text-muted-foreground"}`} />
              <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
                {c.label}
              </span>
            </div>
            <div
              className={`mt-2 text-2xl font-semibold tabular-nums tracking-tight ${
                c.primary ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {c.value}
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}
