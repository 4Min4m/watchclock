import { motion } from "framer-motion";
import { Clock, Film, Trophy, Zap } from "lucide-react";
import type { UserStats } from "@/lib/types";

/** Episodes needed to unlock Cyborg Status. This is an ACHIEVEMENT, not a
 *  truncation — the real count is always shown alongside it. */
const CYBORG_THRESHOLD = 5000;

export function StatsRow({ stats, loading }: { stats?: UserStats; loading: boolean }) {
  // Watch time = TV + movies (as the Dashboard's total). total_movie_minutes is
  // undefined until 2026-11-29_small_fixes.sql is live, hence the ?? 0.
  const minutes = (stats?.total_minutes ?? 0) + (stats?.total_movie_minutes ?? 0);
  const episodes = stats?.total_episodes ?? 0;
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const timeLabel = days > 0 ? `${days}d ${hours}h` : `${hours}h`;
  const isCyborg = episodes >= CYBORG_THRESHOLD;

  const tiles = [
    { icon: <Clock className="h-4 w-4" />, value: timeLabel, label: "Watched", glow: false },
    { icon: <Film className="h-4 w-4" />, value: episodes.toLocaleString(), label: "Episodes", glow: isCyborg },
    { icon: <Trophy className="h-4 w-4" />, value: (stats?.completed_shows_count ?? 0).toLocaleString(), label: "Completed", glow: false },
  ];

  return (
    <>
      <div className="mt-6 grid grid-cols-3 gap-3">
        {tiles.map((t, i) => (
          <motion.div
            key={t.label}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 + i * 0.05 }}
            className={`rounded-2xl border p-4 text-center transition-colors ${
              t.glow
                ? "border-cyan-400/40 bg-cyan-400/[0.04]"
                : "border-border bg-background/40"
            }`}
          >
            <div className={`mx-auto mb-1.5 flex items-center justify-center ${t.glow ? "text-cyan-300" : "text-primary"}`}>
              {t.icon}
            </div>
            <div className={`text-lg font-semibold tracking-tight ${t.glow ? "cyborg-glow" : ""}`}>
              {loading ? (
                <span className="inline-block h-5 w-12 animate-pulse rounded bg-muted" />
              ) : (
                t.value
              )}
            </div>
            <div className="text-[11px] uppercase tracking-widest text-muted-foreground">
              {t.label}
            </div>
          </motion.div>
        ))}
      </div>

      {isCyborg && !loading && (
        <motion.div
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="mt-3 flex items-center gap-2.5 rounded-xl border border-cyan-400/40 bg-cyan-400/[0.06] px-4 py-2.5"
        >
          <Zap className="h-4 w-4 shrink-0 text-cyan-300" />
          <div className="text-xs">
            <span className="font-semibold text-cyan-300">Cyborg Status</span>
            <span className="ml-2 text-muted-foreground">
              {episodes.toLocaleString()} episodes logged. Your watch history exceeds human parameters.
            </span>
          </div>
        </motion.div>
      )}
    </>
  );
}
