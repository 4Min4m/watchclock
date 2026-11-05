import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, format, isSameDay, startOfWeek } from "date-fns";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import type { CalendarEpisode } from "@/lib/types";
import { seo } from "@/lib/seo";
import { CalendarEpisodeCard } from "@/components/calendar/CalendarEpisodeCard";
import { MovieCalendar } from "@/components/calendar/MovieCalendar";
import { ModeToggle } from "@/components/layout/ModeToggle";

const appRoute = getRouteApi("/_app");

export const Route = createFileRoute("/_app/calendar")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Calendar" }) }),
  component: CalendarRoute,
});

/** TV: week-by-week episode agenda. Movies: upcoming releases list. */
function CalendarRoute() {
  const { mode } = appRoute.useSearch();
  return mode === "movie" ? <MovieCalendar /> : <CalendarPage />;
}

/** air_date is a bare calendar date; construct from parts so it stays in the
 *  user's LOCAL day rather than parsing as UTC midnight (which shifts west of
 *  UTC). See the schema invariants. */
function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function CalendarPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const today = useMemo(() => new Date(), []);
  const [weekStart, setWeekStart] = useState<Date>(() =>
    startOfWeek(today, { weekStartsOn: 1 }),
  );

  const weekEnd = useMemo(() => addDays(weekStart, 6), [weekStart]);
  const weekKey = weekStart.toISOString().slice(0, 10);

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["calendar", user?.id, weekKey],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_calendar", {
        p_start: format(weekStart, "yyyy-MM-dd"),
        p_end: format(weekEnd, "yyyy-MM-dd"),
      });
      if (error) throw error;
      return (data ?? []) as CalendarEpisode[];
    },
  });

  const prefetchAdjacentWeek = (direction: -1 | 1) => {
    const target = addDays(weekStart, direction * 7);
    const targetKey = target.toISOString().slice(0, 10);
    qc.prefetchQuery({
      queryKey: ["calendar", user?.id, targetKey],
      queryFn: async () => {
        const { data, error } = await supabase.rpc("get_calendar", {
          p_start: format(target, "yyyy-MM-dd"),
          p_end: format(addDays(target, 6), "yyyy-MM-dd"),
        });
        if (error) throw error;
        return (data ?? []) as CalendarEpisode[];
      },
    });
  };

  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEpisode[]>();
    for (const ep of q.data ?? []) {
      const key = format(parseLocalDate(ep.air_date), "yyyy-MM-dd");
      const bucket = map.get(key) ?? [];
      bucket.push(ep);
      map.set(key, bucket);
    }
    return map;
  }, [q.data]);

  const isCurrentWeek = isSameDay(weekStart, startOfWeek(today, { weekStartsOn: 1 }));
  const days = Array.from({ length: 7 }).map((_, i) => addDays(weekStart, i));

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 md:px-7 md:py-8">
      {/* Header: title, prev/next, range, Today */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="text-[19px] font-bold tracking-tight md:text-[22px]">Coming up</h1>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWeekStart((w) => addDays(w, -7))}
            onMouseEnter={() => prefetchAdjacentWeek(-1)}
            className="grid h-[30px] w-[30px] place-items-center rounded-lg border border-border-control text-muted-foreground transition-colors hover:text-foreground"
            aria-label="Previous week"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeekStart((w) => addDays(w, 7))}
            onMouseEnter={() => prefetchAdjacentWeek(1)}
            className="grid h-[30px] w-[30px] place-items-center rounded-lg border border-border-control text-muted-foreground transition-colors hover:text-foreground"
            aria-label="Next week"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {!isCurrentWeek && (
            <Button variant="ghost" size="sm"
              onClick={() => setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))}>
              Today
            </Button>
          )}
        </div>
        <span className="text-[13px] text-muted-foreground">
          {format(weekStart, "MMM d")} – {format(weekEnd, "MMM d, yyyy")}
        </span>
        <ModeToggle className="ml-auto" />
      </div>

      {/* Agenda */}
      <AnimatePresence mode="wait">
        <motion.div
          key={weekKey}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
        >
          {q.isLoading ? (
            <AgendaSkeleton />
          ) : (q.data?.length ?? 0) === 0 ? (
            <div className="rounded-[14px] border border-border p-10 text-center">
              <h3 className="text-lg font-bold">Quiet week ahead</h3>
              <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-muted-foreground">
                Nothing airs this week from shows you're watching.
              </p>
              <Button asChild variant="outline" className="mt-6">
                <Link to="/shows">Browse the catalog</Link>
              </Button>
            </div>
          ) : (
            days.map((day) => {
              const key = format(day, "yyyy-MM-dd");
              const episodes = byDay.get(key) ?? [];
              if (episodes.length === 0) return null; // omit empty days
              const isToday = isSameDay(day, today);
              return (
                // One row per day that has episodes: the date tile (what the
                // old horizontal week strip showed) on the left, that day's
                // episodes on the right, rows separated by a rule.
                <div
                  key={key}
                  className="grid grid-cols-[52px_1fr] gap-3 border-t border-border py-4 first:border-t-0 first:pt-0 sm:grid-cols-[64px_1fr] sm:gap-5"
                >
                  <div
                    className={`self-start rounded-[11px] px-1 py-2.5 text-center ${
                      isToday ? "bg-primary text-primary-foreground" : "bg-surface text-foreground"
                    }`}
                    aria-label={isToday ? "Today" : format(day, "EEEE d MMMM")}
                  >
                    <div className="font-mono-labels text-[10px] uppercase opacity-80">
                      {isToday ? "Today" : format(day, "EEE")}
                    </div>
                    <div className="text-[17px] font-bold sm:text-[20px]">{format(day, "d")}</div>
                    <div className="font-mono-labels text-[10px] uppercase opacity-80">
                      {format(day, "MMM")}
                    </div>
                  </div>
                  <div className="min-w-0 space-y-2.5">
                    {episodes.map((ep) => (
                      <CalendarEpisodeCard key={ep.episode_id} episode={ep} />
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function AgendaSkeleton() {
  return (
    <div className="space-y-6">
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className="grid grid-cols-[52px_1fr] gap-3 sm:grid-cols-[64px_1fr] sm:gap-5">
          <div className="h-[74px] rounded-[11px] bg-surface" />
          <div className="space-y-2.5">
            {Array.from({ length: 2 }).map((_, j) => (
              <div key={j} className="h-[70px] rounded-xl bg-surface" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
