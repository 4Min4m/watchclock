import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Clock, Film, Loader2, Undo2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { format, formatDistanceToNow, isSameDay, parseISO } from "date-fns";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

const appRoute = getRouteApi("/_app");

export const Route = createFileRoute("/_app/history")({
  ssr: false,
  head: () => ({
    meta: seo({ title: "History", noindex: true })
  }),
  component: HistoryPage,
});

const PAGE_SIZE = 50;

/**
 * Schema note: user_watch_history has NO show_id column — the show is
 * reached through the episodes FK (episodes.show_id → shows). The nested
 * embed below is the correct PostgREST path.
 */
interface TvRow {
  id: number;
  watched_at: string;
  source: string;
  episodes: {
    id: number;
    name: string | null;
    season_number: number;
    episode_number: number;
    shows: {
      id: number;
      name: string;
      poster_path: string | null;
    } | null;
  } | null;
}

/**
 * Movie rows, by contrast, need no type filter AT ALL: user_movie_watches
 * can only reference type='movie' shows (DB trigger guard), so the invariant
 * lives in the schema instead of in every query. show_id is a direct
 * NOT NULL FK — one plain embed, no !inner-through-episodes.
 */
interface MovieRow {
  id: number;
  watched_at: string;
  source: string;
  shows: {
    id: number;
    name: string;
    poster_path: string | null;
    runtime_min: number | null;
  } | null;
}

function HistoryPage() {
  const { mode } = appRoute.useSearch();
  const isMovies = mode === "movie";

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Timeline"
        title="Watch history"
        subtitle={
          isMovies
            ? "Every movie you've logged, chronologically."
            : "Every episode you've marked as watched, chronologically."
        }
      />
      {isMovies ? <MovieHistory /> : <TvHistory />}
    </div>
  );
}

/* ------------------------------ TV (unchanged) ----------------------------- */

function TvHistory() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const q = useInfiniteQuery({
    enabled: !!user?.id,
    queryKey: ["history", user?.id],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error, count } = await supabase
        .from("user_watch_history")
        .select(
          "id, watched_at, source, episodes!inner ( id, name, season_number, episode_number, shows!inner ( id, name, poster_path ) )",
          { count: "exact" },
        )
        .eq("user_id", user!.id)
        .eq("episodes.shows.type", "tv")
        .order("watched_at", { ascending: false })
        .range(pageParam, pageParam + PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as TvRow[], total: count ?? 0 };
    },
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });

  const undo = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from("user_watch_history").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Undone");
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const rows = q.data?.pages.flatMap((p) => p.rows) ?? [];
  const total = q.data?.pages[0]?.total ?? 0;
  const groups = groupByDay(rows);

  if (q.isLoading) return <HistorySkeleton />;

  if (groups.length === 0) {
    return (
      <div className="rounded-3xl border border-border bg-card p-10 text-center">
        <Clock className="mx-auto h-8 w-8 text-primary" />
        <h3 className="mt-3 text-xl font-semibold">No history yet</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Mark episodes as watched to start building your timeline.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="relative pl-6">
        <div className="absolute left-[10px] top-0 h-full w-px bg-border" />
        {groups.map(({ day, rows: dayRows }, gi) => (
          <motion.div
            key={day.toISOString()}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: Math.min(gi * 0.03, 0.3) }}
            className="mb-8"
          >
            <div className="mb-3 flex items-center gap-3">
              <div className="relative -ml-6 grid h-5 w-5 place-items-center rounded-full border-2 border-primary bg-background">
                <div className="h-1.5 w-1.5 rounded-full bg-primary" />
              </div>
              <div>
                <div className="text-sm font-medium">{format(day, "EEEE, MMM d")}</div>
                <div className="text-xs text-muted-foreground">
                  {dayRows.length} episode{dayRows.length === 1 ? "" : "s"}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              {dayRows.map((r) => {
                const e = r.episodes;
                const s = e?.shows ?? null;
                return (
                  <div
                    key={r.id}
                    className="flex items-center gap-4 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-[color:var(--surface-elevated)]"
                  >
                    <PosterImage
                      path={s?.poster_path}
                      alt={s?.name ?? "show"}
                      className="aspect-[2/3] h-16 w-11 shrink-0 rounded-md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {s?.name ?? "Unknown show"}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {e
                          ? `S${e.season_number}·E${e.episode_number}${e.name ? " — " + e.name : ""}`
                          : "Episode watched"}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {formatDistanceToNow(parseISO(r.watched_at), { addSuffix: true })}
                        {r.source === "tvtime_import" && " · imported"}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => undo.mutate(r.id)}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <Undo2 className="mr-1 h-3.5 w-3.5" />
                      Undo
                    </Button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        ))}
      </div>

      <LoadMore
        shown={rows.length}
        total={total}
        hasNext={!!q.hasNextPage}
        fetching={q.isFetchingNextPage}
        onMore={() => q.fetchNextPage()}
      />
    </>
  );
}

/* -------------------------------- Movies ----------------------------------- */

function MovieHistory() {
  const { user } = useAuth();
  const qc = useQueryClient();

  const q = useInfiniteQuery({
    enabled: !!user?.id,
    // ["history", "movie", ...] so existing invalidations of the ["history"]
    // prefix (detail page, dashboard cards) hit both timelines.
    queryKey: ["history", "movie", user?.id],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error, count } = await supabase
        .from("user_movie_watches")
        .select("id, watched_at, source, shows!inner ( id, name, poster_path, runtime_min )", {
          count: "exact",
        })
        .eq("user_id", user!.id)
        .order("watched_at", { ascending: false })
        .range(pageParam, pageParam + PAGE_SIZE - 1);
      if (error) throw error;
      return { rows: (data ?? []) as unknown as MovieRow[], total: count ?? 0 };
    },
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.rows.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
  });

  const undo = useMutation({
    mutationFn: async (id: number) => {
      // Deletes ONE watch event (a single row) — a rewatch's siblings stay.
      // The stats trigger decrements minutes/movie-count automatically.
      const { error } = await supabase.from("user_movie_watches").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Undone");
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["movie-collection"] });
      qc.invalidateQueries({ queryKey: ["movie-watches"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["user-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const rows = q.data?.pages.flatMap((p) => p.rows) ?? [];
  const total = q.data?.pages[0]?.total ?? 0;
  const groups = groupByDay(rows);

  if (q.isLoading) return <HistorySkeleton />;

  if (groups.length === 0) {
    return (
      <div className="rounded-3xl border border-border bg-card p-10 text-center">
        <Film className="mx-auto h-8 w-8 text-primary" />
        <h3 className="mt-3 text-xl font-semibold">No movie history yet</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Mark movies as watched to start building your timeline.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="relative pl-6">
        <div className="absolute left-[10px] top-0 h-full w-px bg-border" />
        {groups.map(({ day, rows: dayRows }, gi) => (
          <motion.div
            key={day.toISOString()}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: Math.min(gi * 0.03, 0.3) }}
            className="mb-8"
          >
            <div className="mb-3 flex items-center gap-3">
              <div className="relative -ml-6 grid h-5 w-5 place-items-center rounded-full border-2 border-primary bg-background">
                <div className="h-1.5 w-1.5 rounded-full bg-primary" />
              </div>
              <div>
                <div className="text-sm font-medium">{format(day, "EEEE, MMM d")}</div>
                <div className="text-xs text-muted-foreground">
                  {dayRows.length} movie{dayRows.length === 1 ? "" : "s"}
                </div>
              </div>
            </div>
            <div className="space-y-2">
              {dayRows.map((r) => {
                const s = r.shows;
                return (
                  <div
                    key={r.id}
                    className="flex items-center gap-4 rounded-2xl border border-border bg-card p-3 transition-colors hover:bg-[color:var(--surface-elevated)]"
                  >
                    <PosterImage
                      path={s?.poster_path}
                      alt={s?.name ?? "movie"}
                      className="aspect-[2/3] h-16 w-11 shrink-0 rounded-md"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">
                        {s?.name ?? "Unknown movie"}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        Movie{s?.runtime_min != null ? ` · ${s.runtime_min} min` : ""}
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">
                        {formatDistanceToNow(parseISO(r.watched_at), { addSuffix: true })}
                        {r.source === "tvtime_import" && " · imported"}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => undo.mutate(r.id)}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <Undo2 className="mr-1 h-3.5 w-3.5" />
                      Undo
                    </Button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        ))}
      </div>

      <LoadMore
        shown={rows.length}
        total={total}
        hasNext={!!q.hasNextPage}
        fetching={q.isFetchingNextPage}
        onMore={() => q.fetchNextPage()}
      />
    </>
  );
}

/* ------------------------------- Shared bits ------------------------------- */

function HistorySkeleton() {
  return (
    <div className="space-y-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />
      ))}
    </div>
  );
}

function LoadMore({
  shown,
  total,
  hasNext,
  fetching,
  onMore,
}: {
  shown: number;
  total: number;
  hasNext: boolean;
  fetching: boolean;
  onMore: () => void;
}) {
  return (
    <div className="mt-2 flex flex-col items-center gap-2">
      <div className="text-xs text-muted-foreground">
        Showing {shown} of {total} watch events
      </div>
      {hasNext && (
        <Button variant="outline" onClick={onMore} disabled={fetching}>
          {fetching ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
          Load {Math.min(PAGE_SIZE, total - shown)} more
        </Button>
      )}
    </div>
  );
}

function groupByDay<T extends { watched_at: string }>(rows: T[]) {
  const out: Array<{ day: Date; rows: T[] }> = [];
  for (const r of rows) {
    const d = parseISO(r.watched_at);
    const last = out[out.length - 1];
    if (last && isSameDay(last.day, d)) last.rows.push(r);
    else out.push({ day: d, rows: [r] });
  }
  return out;
}