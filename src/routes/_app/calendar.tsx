import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { CalendarDays, Check, ChevronLeft, ChevronRight, Loader2, Undo2 } from "lucide-react";
import { addDays, format, isSameDay, startOfWeek } from "date-fns";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import type { CalendarEpisode } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_app/calendar")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Release Calendar" }) }),
  component: CalendarPage,
});

/**
 * `episodes.air_date` is a bare calendar date ("2026-07-12") with no time or
 * zone. `new Date("2026-07-12")` parses it as UTC MIDNIGHT, which renders as
 * the PREVIOUS day for anyone west of UTC and can bucket incorrectly for
 * anyone east of it. Constructing from parts keeps it in the user's LOCAL
 * calendar space, so the date the user sees always matches the date TMDB
 * published — which is what a schedule should show.
 */
function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d); // local midnight, not UTC
}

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

  // Group episodes by day using local date parsing.
  const byDay = useMemo(() => {
    const map = new Map<string, CalendarEpisode[]>();
    for (const ep of q.data ?? []) {
      // Group by the LOCAL calendar day of the air date.
      const local = parseLocalDate(ep.air_date);
      const key = format(local, "yyyy-MM-dd"); // date-fns formats in local time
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
    <TooltipProvider>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-14">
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
    </TooltipProvider>
  );
}

const DESKTOP_VISIBLE = 3;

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
  const [expanded, setExpanded] = useState(false);
  const hasOverflow = episodes.length > DESKTOP_VISIBLE;

  return (
    <div
      className={`flex min-h-[120px] lg:min-h-[220px] flex-col rounded-2xl border p-3 transition-colors ${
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
          <div className="h-[72px] animate-pulse rounded-xl bg-muted/40" />
        ) : episodes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/60 py-6 text-center text-[11px] text-muted-foreground">
            Nothing airing
          </div>
        ) : (
          <>
            {episodes.map((ep, i) => {
              // Mobile: always show. Desktop: show if within visible cap OR expanded.
              const isOverflowOnDesktop = i >= DESKTOP_VISIBLE && !expanded;
              return (
                <div
                  key={ep.episode_id}
                  className={isOverflowOnDesktop ? "block lg:hidden" : "block"}
                >
                  <CalendarEpisodeCard episode={ep} />
                </div>
              );
            })}
            {hasOverflow && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="hidden rounded-xl border border-dashed border-border/70 bg-background/40 py-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground lg:block"
              >
                {expanded
                  ? "Show less"
                  : `+${episodes.length - DESKTOP_VISIBLE} more`}
              </button>
            )}
          </>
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

  // ONE mutation, direction switches on ep.is_watched. Insert for log,
  // delete-all for undo — the delete-all semantics match the show detail
  // page's toggle and correctly handle rewatch histories (verified against
  // real Postgres: any row present => is_watched=true, so removing all
  // rows is the only way to flip the flag).
  const toggleWatched = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      if (ep.is_watched) {
        const { error } = await supabase
          .from("user_watch_history")
          .delete()
          .eq("user_id", user.id)
          .eq("episode_id", ep.episode_id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("user_watch_history").insert({
          user_id: user.id,
          episode_id: ep.episode_id,
          watched_at: new Date().toISOString(),
          source: "manual",
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(
        ep.is_watched
          ? `Removed ${ep.show_name} ${epCode}`
          : `Logged ${ep.show_name} ${epCode}`,
      );
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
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

  // Full title for hover reveal / accessibility. epCode + episode name.
  const fullTitle = ep.episode_name
    ? `${epCode} · ${ep.episode_name}`
    : epCode;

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

      {/* Text column: tooltip on desktop reveals the full title, wrapping
          on mobile so nothing is lost when hover doesn't exist. The show
          name is single-line (with tooltip fallback for very long names);
          the episode line wraps to 2 lines on touch — more than that
          almost always means the show is a documentary or reality title
          and the ellipsis is genuinely fine. */}
      <div className="min-w-0 flex-1">
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              className={`truncate text-[11px] font-medium ${
                ep.is_watched ? "line-through" : ""
              }`}
            >
              {ep.show_name}
            </div>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-xs">
            {ep.show_name}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <div
              // On mobile: wrap to 2 lines (72px combined ≈ preserves
              // grid rhythm). On desktop: single-line truncate — hover
              // reveals via the tooltip below.
              className="text-[10px] leading-tight text-muted-foreground line-clamp-2 lg:line-clamp-1"
            >
              <span className="text-primary">{epCode}</span>
              {ep.episode_name ? ` · ${ep.episode_name}` : ""}
            </div>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-xs text-xs">
            {fullTitle}
          </TooltipContent>
        </Tooltip>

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

      {/* Toggle button: check when not watched, undo when watched.
          Always visible when watched (so users notice the affordance);
          hover-only when unwatched (keeps the resting card calm). */}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className={`h-7 w-7 shrink-0 self-center transition-opacity ${
              ep.is_watched
                ? "opacity-100 hover:bg-destructive/10 hover:text-destructive"
                : "opacity-0 group-hover:opacity-100"
            }`}
            disabled={toggleWatched.isPending}
            onClick={(e) => {
              // The whole card is a Link. Toggle button must not navigate.
              e.preventDefault();
              e.stopPropagation();
              toggleWatched.mutate();
            }}
            aria-label={
              ep.is_watched
                ? `Undo watched: ${epCode}`
                : `Mark ${epCode} watched`
            }
          >
            {toggleWatched.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : ep.is_watched ? (
              <Undo2 className="h-3.5 w-3.5" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs">
          {ep.is_watched ? "Undo watched" : "Mark watched"}
        </TooltipContent>
      </Tooltip>
    </Link>
  );
}