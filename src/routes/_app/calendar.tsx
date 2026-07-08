import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { addDays, format, isSameDay, startOfWeek } from "date-fns";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import type { CalendarEpisode } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/calendar")({
  ssr: false,
  component: CalendarPage,
});

/**
 * Monday-start weekly calendar. Data flows:
 *   1. week state is a Date pinned to the Monday of the current week.
 *   2. Query key includes weekStart.toISOString().slice(0, 10) so React Query
 *      caches each week separately — navigating back to a previously-loaded
 *      week is instant.
 *   3. Query fires with p_start=Monday, p_end=Sunday.
 *   4. Prefetch on hover of the → button primes the next week's cache.
 */
function CalendarPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const today = useMemo(() => new Date(), []);
  const [weekStart, setWeekStart] = useState<Date>(() =>
    startOfWeek(today, { weekStartsOn: 1 }), // 1 = Monday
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

  // Group episodes by day for the grid.
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEpisode[]>();
    for (const ep of q.data ?? []) {
      const key = ep.air_date;
      const bucket = map.get(key) ?? [];
      bucket.push(ep);
      map.set(key, bucket);
    }
    return map;
  }, [q.data]);

  const isCurrentWeek = isSameDay(
    weekStart,
    startOfWeek(today, { weekStartsOn: 1 }),
  );

  return (
    <div className="mx-auto max-w-7xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Schedule"
        title="What's coming up"
        subtitle="Episodes airing this week from shows you're watching."
      />

      {/* Week nav */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setWeekStart((w) => addDays(w, -7))}
            onMouseEnter={() => prefetchAdjacentWeek(-1)}
            aria-label="Previous week"
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon"
            onClick={() => setWeekStart((w) => addDays(w, 7))}
            onMouseEnter={() => prefetchAdjacentWeek(1)}
            aria-label="Next week"
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          {!isCurrentWeek && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setWeekStart(startOfWeek(new Date(), { weekStartsOn: 1 }))
              }
            >
              Today
            </Button>
          )}
        </div>
        <div className="text-sm font-medium">
          {format(weekStart, "MMM d")} – {format(weekEnd, "MMM d, yyyy")}
        </div>
      </div>

      {/* Grid */}
      <AnimatePresence mode="wait">
        <motion.div
          key={weekKey}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.2 }}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7"
        >
          {Array.from({ length: 7 }).map((_, i) => {
            const day = addDays(weekStart, i);
            const key = format(day, "yyyy-MM-dd");
            const episodes = byDay.get(key) ?? [];
            const isToday = isSameDay(day, today);
            return (
              <DayColumn
                key={key}
                day={day}
                episodes={episodes}
                isToday={isToday}
                isLoading={q.isLoading}
              />
            );
          })}
        </motion.div>
      </AnimatePresence>

      {/* Empty state for weeks with nothing airing */}
      {!q.isLoading && (q.data?.length ?? 0) === 0 && (
        <div className="mt-8 rounded-3xl border border-border bg-card p-10 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-primary" />
          <h3 className="mt-3 text-xl font-semibold">Quiet week ahead</h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            No episodes airing this week from shows you're watching. Try
            browsing shows to find something new.
          </p>
          <Button asChild className="mt-6">
            <Link to="/shows">Browse shows</Link>
          </Button>
        </div>
      )}
    </div>
  );
}

function DayColumn({
  day,
  episodes,
  isToday,
  isLoading,
}: {
  day: Date;
  episodes: CalendarEpisode[];
  isToday: boolean;
  isLoading: boolean;
}) {
  return (
    <div
      className={`flex min-h-[220px] flex-col rounded-2xl border p-3 transition-colors ${
        isToday
          ? "border-primary/50 bg-primary/5"
          : "border-border bg-card/40"
      }`}
    >
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <div>
          <div
            className={`text-[10px] font-medium uppercase tracking-widest ${
              isToday ? "text-primary" : "text-muted-foreground"
            }`}
          >
            {format(day, "EEE")}
          </div>
          <div className="text-lg font-semibold">{format(day, "d")}</div>
        </div>
        {isToday && (
          <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-widest text-primary">
            Today
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2">
        {isLoading ? (
          // Calm skeleton: dimmed placeholder card. Matches real card
          // dimensions so there's no layout shift when data arrives.
          <div className="h-[72px] animate-pulse rounded-xl bg-muted/40" />
        ) : episodes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/60 py-6 text-center text-[11px] text-muted-foreground">
            Nothing airing
          </div>
        ) : (
          episodes.map((ep) => <CalendarEpisodeCard key={ep.episode_id} episode={ep} />)
        )}
      </div>
    </div>
  );
}

/**
 * Single-tap "Mark watched" — same pattern as the dashboard UpNextCard.
 * Optimistic state via mutation; invalidates every query touched by a
 * watch event so the calendar, dashboard, history, and library refresh
 * together.
 */
function CalendarEpisodeCard({ episode: ep }: { episode: CalendarEpisode }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const epCode = `S${String(ep.season_number).padStart(2, "0")}·E${String(ep.episode_number).padStart(2, "0")}`;

  const markWatched = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("user_watch_history").insert({
        user_id: user.id,
        episode_id: ep.episode_id,
        watched_at: new Date().toISOString(),
        source: "manual",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`Logged ${ep.show_name} ${epCode}`);
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  // Badge priority: series premiere > season finale > season premiere.
  // Series premiere wins because it's the rarest and highest-signal event.
  // Order matters — we only show one badge per card to keep density low.
  const badge = ep.is_series_premiere
    ? { label: "Series Premiere", tone: "tungsten" as const }
    : ep.is_season_finale
    ? { label: "Season Finale", tone: "tungsten" as const }
    : ep.is_season_premiere
    ? { label: "Season Premiere", tone: "muted" as const }
    : null;

  return (
    <Link
      to="/shows/$slug"
      params={{ slug: showSlug({ id: ep.show_id, name: ep.show_name }) }}
      className={`group flex gap-2 rounded-xl border border-border bg-card p-2 transition-all hover:border-primary/40 hover:bg-[color:var(--surface-elevated)] ${
        ep.is_watched ? "opacity-55" : ""
      }`}
    >
      <PosterImage
        path={ep.poster_path}
        alt={ep.show_name}
        className="aspect-[2/3] h-14 w-10 shrink-0 rounded-md"
      />
      <div className="min-w-0 flex-1">
        <div
          className={`truncate text-[11px] font-medium ${
            ep.is_watched ? "line-through" : ""
          }`}
        >
          {ep.show_name}
        </div>
        <div className="truncate text-[10px] text-muted-foreground">
          <span className="text-primary">{epCode}</span>
          {ep.episode_name ? ` · ${ep.episode_name}` : ""}
        </div>
        {badge && (
          <span
            className={`mt-1 inline-block rounded-full border px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider ${
              badge.tone === "tungsten"
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border bg-background/60 text-muted-foreground"
            }`}
          >
            {badge.label}
          </span>
        )}
      </div>
      {!ep.is_watched && (
        <Button
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0 self-center opacity-0 transition-opacity group-hover:opacity-100"
          disabled={markWatched.isPending}
          onClick={(e) => {
            // The whole card is a Link to the show page. The mark-watched
            // button must not navigate, so eat the click.
            e.preventDefault();
            e.stopPropagation();
            markWatched.mutate();
          }}
          aria-label={`Mark ${epCode} watched`}
        >
          {markWatched.isPending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
      {ep.is_watched && (
        <Check className="h-3.5 w-3.5 shrink-0 self-center text-primary" />
      )}
    </Link>
  );
}