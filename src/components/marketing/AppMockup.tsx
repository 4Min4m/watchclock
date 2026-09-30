import { motion } from "framer-motion";
import { Check, Play } from "lucide-react";

/**
 * A believable "peek at the real interface" for signed-out visitors —
 * built from the same structure and design tokens as the actual dashboard
 * (see components/dashboard/TvSections.tsx's UpNextCard), not a screenshot.
 * Show names and posters are invented: real TMDB poster art is copyrighted,
 * so the "posters" here are gradient swatches, not images.
 */
const DEMO_SHOWS = [
  {
    name: "Coastal Static",
    code: "S02·E06",
    watched: 5,
    total: 8,
    swatch: "from-[oklch(0.55_0.10_250)] to-[oklch(0.35_0.08_260)]",
  },
  {
    name: "The Long Frame",
    code: "S01·E11",
    watched: 11,
    total: 12,
    swatch: "from-[oklch(0.60_0.13_35)] to-[oklch(0.32_0.09_20)]",
  },
  {
    name: "Nightfall County",
    code: "S03·E02",
    watched: 2,
    total: 10,
    swatch: "from-[oklch(0.50_0.09_150)] to-[oklch(0.30_0.06_160)]",
  },
];

export function AppMockup({ className = "" }: { className?: string }) {
  return (
    <div
      className={`overflow-hidden rounded-2xl border border-border/70 bg-[var(--surface)] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] ${className}`}
    >
      {/* Window chrome — signals "this is the real app", not more marketing copy */}
      <div className="flex items-center gap-1.5 border-b border-border/60 bg-[var(--surface-elevated)] px-4 py-3">
        <span className="h-2.5 w-2.5 rounded-full bg-destructive/60" />
        <span className="h-2.5 w-2.5 rounded-full bg-primary/60" />
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/40" />
        <span className="ml-3 text-[11px] text-muted-foreground">Up next</span>
      </div>

      <div className="space-y-2.5 p-4">
        {DEMO_SHOWS.map((s, i) => {
          const pct = Math.round((s.watched / s.total) * 100);
          return (
            <motion.div
              key={s.name}
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.5, delay: 0.3 + i * 0.12 }}
              className="flex items-center gap-3 rounded-xl border border-border/60 bg-background/40 p-2.5"
            >
              <div
                className={`aspect-[2/3] h-14 w-10 shrink-0 rounded-md bg-gradient-to-br ${s.swatch}`}
              />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{s.name}</div>
                <div className="mt-0.5 text-[11px] text-primary">{s.code}</div>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.8, delay: 0.6 + i * 0.12, ease: "easeOut" }}
                    className="h-full rounded-full bg-primary"
                  />
                </div>
              </div>
              {i === 0 ? (
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Check className="h-3.5 w-3.5" />
                </span>
              ) : (
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-border text-muted-foreground">
                  <Play className="h-3 w-3" />
                </span>
              )}
            </motion.div>
          );
        })}
      </div>
    </div>
  );
}
