import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { addDays, format, isSameDay } from "date-fns";
import { Check } from "lucide-react";
import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { PosterImage } from "@/components/media/PosterImage";
import { ModeToggle } from "@/components/layout/ModeToggle";
import type { WatchlistStatus } from "@/lib/types";
import { showSlug, WATCHLIST_STATUS_LABEL } from "@/lib/types";

interface MovieRelease {
  show_id: number;
  show_name: string;
  slug: string | null;
  poster_path: string | null;
  release_date: string; // YYYY-MM-DD
  library_status: WatchlistStatus;
  movie_status: string | null;
  is_watched: boolean;
}

/** Bare calendar date → local Date (parsing "YYYY-MM-DD" directly gives UTC midnight). */
function parseLocalDate(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d);
}

const PAST_DAYS = 30;
const FUTURE_DAYS = 365;

/**
 * Movie mode of the Calendar: release dates of movies in your library (except
 * dropped/archived), last 30 days and the next year, grouped by day. A list
 * rather than a week grid — most weeks have no releases from one library.
 * Dates are TMDB's primary release date (usually the first theatrical
 * release), not when a movie reaches streaming.
 */
export function MovieCalendar() {
  const { user } = useAuth();
  const today = useMemo(() => new Date(), []);
  const start = format(addDays(today, -PAST_DAYS), "yyyy-MM-dd");
  const end = format(addDays(today, FUTURE_DAYS), "yyyy-MM-dd");
  const todayKey = format(today, "yyyy-MM-dd");

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["movie-calendar", user?.id, start, end],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_movie_calendar", { p_start: start, p_end: end });
      if (error) throw error;
      return (data ?? []) as MovieRelease[];
    },
  });

  const groups = useMemo(() => {
    const byDay = new Map<string, MovieRelease[]>();
    for (const m of q.data ?? []) {
      const bucket = byDay.get(m.release_date) ?? [];
      bucket.push(m);
      byDay.set(m.release_date, bucket);
    }
    const days = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b));
    return {
      upcoming: days.filter(([d]) => d >= todayKey),
      recent: days.filter(([d]) => d < todayKey).reverse(),
    };
  }, [q.data, todayKey]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 md:px-7 md:py-8">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h1 className="text-[19px] font-bold tracking-tight md:text-[22px]">Movie releases</h1>
        <span className="text-[13px] text-muted-foreground">From your library</span>
        <ModeToggle className="ml-auto" />
      </div>

      {q.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-[74px] rounded-xl bg-surface" />
          ))}
        </div>
      ) : loadFailed(q) ? (
        <LoadError what="movie releases" error={q.error} />
      ) : groups.upcoming.length === 0 && groups.recent.length === 0 ? (
        <div className="rounded-[14px] border border-border p-10 text-center">
          <h3 className="text-lg font-bold">No releases coming up</h3>
          <p className="mx-auto mt-1.5 max-w-md text-[13.5px] text-muted-foreground">
            Add upcoming movies to your library and their release dates show up here.
          </p>
          <Button asChild variant="outline" className="mt-6">
            <Link to="/shows">Browse movies</Link>
          </Button>
        </div>
      ) : (
        <div className="space-y-10">
          {groups.upcoming.length > 0 && (
            <DaySection title="Upcoming" days={groups.upcoming} today={today} />
          )}
          {groups.recent.length > 0 && (
            <DaySection title={`Released in the last ${PAST_DAYS} days`} days={groups.recent} today={today} />
          )}
        </div>
      )}
    </div>
  );
}

function DaySection({ title, days, today }: { title: string; days: [string, MovieRelease[]][]; today: Date }) {
  return (
    <section>
      <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      {days.map(([key, movies]) => {
        const day = parseLocalDate(key);
        const isToday = isSameDay(day, today);
        const showYear = day.getFullYear() !== today.getFullYear();
        return (
          <div
            key={key}
            className="grid grid-cols-[52px_1fr] gap-3 border-t border-border py-4 first-of-type:border-t-0 sm:grid-cols-[64px_1fr] sm:gap-5"
          >
            <div
              className={`self-start rounded-[11px] px-1 py-2.5 text-center ${
                isToday ? "bg-primary text-primary-foreground" : "bg-surface text-foreground"
              }`}
              aria-label={isToday ? "Today" : format(day, "EEEE d MMMM yyyy")}
            >
              <div className="font-mono-labels text-[10px] uppercase opacity-80">
                {isToday ? "Today" : format(day, "EEE")}
              </div>
              <div className="text-[17px] font-bold sm:text-[20px]">{format(day, "d")}</div>
              <div className="font-mono-labels text-[10px] uppercase opacity-80">
                {format(day, showYear ? "MMM yy" : "MMM")}
              </div>
            </div>
            <div className="min-w-0 space-y-2.5">
              {movies.map((m) => (
                <Link
                  key={m.show_id}
                  to="/shows/$slug"
                  params={{ slug: showSlug({ id: m.show_id, name: m.show_name, slug: m.slug }) }}
                  className={`flex items-center gap-3.5 rounded-xl bg-surface px-3.5 py-3 transition-colors hover:bg-surface-elevated ${
                    m.is_watched ? "opacity-60" : ""
                  }`}
                >
                  <PosterImage path={m.poster_path} alt={m.show_name} className="h-12 w-8 shrink-0 rounded-[5px]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14.5px] font-semibold">{m.show_name}</div>
                    <div className="truncate text-[12.5px] text-muted-foreground">
                      {WATCHLIST_STATUS_LABEL[m.library_status]}
                      {m.movie_status && m.movie_status !== "Released" ? ` · ${m.movie_status}` : ""}
                    </div>
                  </div>
                  {m.is_watched && (
                    <span className="flex shrink-0 items-center gap-1 text-[12px] text-muted-foreground">
                      <Check className="h-3.5 w-3.5" /> Watched
                    </span>
                  )}
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </section>
  );
}
