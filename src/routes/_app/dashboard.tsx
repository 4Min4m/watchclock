import { createFileRoute, Link, getRouteApi } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Check, Loader2, Play, Sparkles, Upload, Tv, Film, Clock } from "lucide-react";
import { useState } from "react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/layout/PageHeader";
import { StatsStrip } from "@/components/dashboard/StatsStrip";
import type { UpNextRow, MovieCollectionItem, Show } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { fetchMovieCollection } from "@/lib/movieCollection";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

// The mode lives on the _app layout's validated search params.
const appRoute = getRouteApi("/_app");

export const Route = createFileRoute("/_app/dashboard")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Dashboard" }) }),
  component: Dashboard,
});

const UP_NEXT_COLLAPSED = 6;
const MOVIE_WATCH_NEXT = 6;
const MOVIE_RECENT = 10;
const TV_RECENT = 10;

/**
 * Fetch the caller's profile for the greeting. Falls back to the email
 * local-part if display_name / username are still blank (unlikely once
 * signup completes, but keeps first-render sane).
 */
function useProfile(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["profile", userId],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("display_name, username")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
}

function useUpNext(userId: string | undefined, enabled: boolean) {
  return useQuery({
    enabled: !!userId && enabled,
    queryKey: ["up-next", userId],
    queryFn: async () => {
      // Fetch the full set once (RPC caps at 50); the collapse/expand is
      // purely client-side, so "Show all" is instant — no second request.
      const { data, error } = await supabase.rpc("get_up_next", { p_limit: 50 });
      if (error) throw error;
      return (data ?? []) as UpNextRow[];
    },
  });
}

/**
 * Recently-watched TV, for the rail that replaced the redundant library grid.
 * user_watch_history has NO show_id — reach the show through episodes (schema
 * invariant), and !inner + the type filter keep movie watches out (PostgREST
 * embed filters are advisory without !inner).
 */
interface RecentTvRow {
  id: number;
  watched_at: string;
  episodes: {
    season_number: number;
    episode_number: number;
    shows: { id: number; name: string; poster_path: string | null } | null;
  } | null;
}

function useRecentTv(userId: string | undefined, enabled: boolean) {
  return useQuery({
    enabled: !!userId && enabled,
    queryKey: ["recent-tv", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_watch_history")
        .select(
          "id, watched_at, episodes!inner ( season_number, episode_number, shows!inner ( id, name, poster_path ) )",
        )
        .eq("user_id", userId!)
        .eq("episodes.shows.type", "tv")
        .order("watched_at", { ascending: false })
        .limit(TV_RECENT);
      if (error) throw error;
      return (data ?? []) as unknown as RecentTvRow[];
    },
  });
}

/**
 * Movie mode's single data source — SAME query key and fetcher as the /movies
 * page, so the dashboard and collection share one cache entry and every
 * existing invalidation refreshes both. All rails derive from this
 * client-side; zero additional RPCs.
 */
function useMovieCollection(userId: string | undefined, enabled: boolean) {
  return useQuery({
    enabled: !!userId && enabled,
    queryKey: ["movie-collection", userId],
    queryFn: () => fetchMovieCollection(),
  });
}

function movieItemToShow(it: MovieCollectionItem): Show {
  return { id: it.show_id, name: it.show_name, poster_path: it.poster_path, type: "movie" };
}

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Good night";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function Dashboard() {
  const { user } = useAuth();
  const { mode } = appRoute.useSearch();
  const isMovies = mode === "movie";
  const profile = useProfile(user?.id);

  const displayName =
    profile.data?.display_name?.trim() ||
    profile.data?.username?.trim() ||
    user?.email?.split("@")[0] ||
    "there";

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-14">
      <motion.header
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="mb-10 flex flex-wrap items-end justify-between gap-4"
      >
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">
            Welcome back
          </div>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
            {greeting()},{" "}
            <span className="text-primary">{displayName}</span>
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            {isMovies
              ? "Your movie collection — what's waiting, what you've seen, all in one place."
              : "Pick up where you left off and keep your library in sync."}
          </p>
        </div>
        <Button asChild variant="outline">
          {/* retainSearchParams on the _app layout carries ?mode automatically. */}
          <Link to="/shows">Browse directory</Link>
        </Button>
      </motion.header>

      <StatsStrip userId={user?.id} mode={mode} />

      {isMovies ? <MovieSections userId={user?.id} /> : <TvSections userId={user?.id} />}
    </div>
  );
}

/* ---------------------------------- TV ------------------------------------- */

function TvSections({ userId }: { userId?: string }) {
  const upNext = useUpNext(userId, true);
  const recent = useRecentTv(userId, true);

  const [upNextExpanded, setUpNextExpanded] = useState(false);
  const upNextAll = upNext.data ?? [];
  const upNextVisible = upNextExpanded ? upNextAll : upNextAll.slice(0, UP_NEXT_COLLAPSED);

  const recentRows = (recent.data ?? []).filter((r) => r.episodes?.shows);

  return (
    <>
      <section className="mb-14">
        <SectionHeader
          title="Up next"
          subtitle="Continue watching your active shows"
          icon={<Play className="h-4 w-4" />}
        />
        {upNext.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-40 animate-pulse rounded-2xl bg-muted" />
            ))}
          </div>
        ) : upNext.data && upNext.data.length > 0 ? (
          <>
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {upNextVisible.map((item, i) => (
                <UpNextCard key={item.episode_id} item={item} index={i} />
              ))}
            </div>
            {upNextAll.length > UP_NEXT_COLLAPSED && (
              <div className="mt-4 flex justify-center">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setUpNextExpanded((v) => !v)}
                >
                  {upNextExpanded
                    ? "Show less"
                    : `Show all ${upNextAll.length} shows`}
                </Button>
              </div>
            )}
          </>
        ) : (
          <EmptyState />
        )}
      </section>

      {/* Recently watched — replaces the old "Your shows" grid, which just
          duplicated the Watchlist. Momentum, not a second library. */}
      {recentRows.length > 0 && (
        <section>
          <SectionHeader
            title="Recently watched"
            subtitle="Your latest episodes"
            icon={<Clock className="h-4 w-4" />}
          />
          <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
            {recentRows.map((r) => {
              const s = r.episodes!.shows!;
              const ep = r.episodes!;
              return (
                <Link
                  key={r.id}
                  to="/shows/$slug"
                  params={{ slug: showSlug({ id: s.id, name: s.name }) }}
                  className="w-36 shrink-0 snap-start"
                >
                  <PosterImage
                    path={s.poster_path}
                    alt={s.name}
                    className="aspect-[2/3] w-full rounded-xl border border-border transition-all hover:border-primary/40"
                  />
                  <div className="mt-2 truncate text-xs font-medium">{s.name}</div>
                  <div className="text-[11px] text-muted-foreground">
                    S{ep.season_number}·E{ep.episode_number} ·{" "}
                    {formatDistanceToNow(parseISO(r.watched_at), { addSuffix: true })}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}

/* -------------------------------- Movies ----------------------------------- */

function MovieSections({ userId }: { userId?: string }) {
  const collection = useMovieCollection(userId, true);
  const items = collection.data ?? [];

  const watchNext = items.filter((i) => i.segment === "unwatched").slice(0, MOVIE_WATCH_NEXT);
  const recentlyWatched = items
    .filter((i) => i.segment === "watched" && i.last_watched_at)
    .sort((a, b) => b.last_watched_at!.localeCompare(a.last_watched_at!))
    .slice(0, MOVIE_RECENT);

  if (collection.isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="h-40 animate-pulse rounded-2xl bg-muted" />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return <MovieEmptyState />;
  }

  return (
    <>
      {watchNext.length > 0 && (
        <section className="mb-14">
          <SectionHeader
            title="Watch next"
            subtitle="Movies waiting in your collection"
            icon={<Play className="h-4 w-4" />}
          />
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {watchNext.map((item, i) => (
              <MovieWatchNextCard key={item.item_id} item={item} index={i} />
            ))}
          </div>
        </section>
      )}

      {recentlyWatched.length > 0 && (
        <section className="mb-14">
          <SectionHeader
            title="Recently watched"
            subtitle="Your latest screenings"
            icon={<Clock className="h-4 w-4" />}
          />
          <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
            {recentlyWatched.map((it) => (
              <Link
                key={it.item_id}
                to="/shows/$slug"
                params={{ slug: showSlug(movieItemToShow(it)) }}
                className="w-36 shrink-0 snap-start"
              >
                <PosterImage
                  path={it.poster_path}
                  alt={it.show_name}
                  className="aspect-[2/3] w-full rounded-xl border border-border transition-all hover:border-primary/40"
                />
                <div className="mt-2 truncate text-xs font-medium">{it.show_name}</div>
                <div className="text-[11px] text-muted-foreground">
                  {it.watch_count > 1 ? `×${it.watch_count} · ` : ""}
                  {formatDistanceToNow(new Date(it.last_watched_at!), { addSuffix: true })}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* No inline grid — /movies IS the full collection view, already cached. */}
      <div className="flex flex-col items-center gap-2">
        <div className="text-xs text-muted-foreground">
          {items.length} movies in your collection
        </div>
        <Button variant="outline" asChild>
          <Link to="/movies">View your whole collection</Link>
        </Button>
      </div>
    </>
  );
}

function MovieWatchNextCard({ item, index }: { item: MovieCollectionItem; index: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();

  const removeWatch = useMutation({
    mutationFn: async (watchId: number) => {
      const { error } = await supabase
        .from("user_movie_watches")
        .delete()
        .eq("id", watchId);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Watch removed");
      invalidateMovieData(qc);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const markWatched = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { data, error } = await supabase
        .from("user_movie_watches")
        .insert({ user_id: user.id, show_id: item.show_id, watched_at: new Date().toISOString() })
        .select("id")
        .single();
      if (error) throw error;
      return data.id as number;
    },
    onSuccess: (watchId) => {
      toast.success(`Logged ${item.show_name}`, {
        action: { label: "Undo", onClick: () => removeWatch.mutate(watchId) },
      });
      invalidateMovieData(qc);
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.05 }}
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug(movieItemToShow(item)) }}
        className="group relative flex overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-card)] transition-all hover:border-primary/40 hover:bg-[color:var(--surface-elevated)]"
      >
        <PosterImage
          path={item.poster_path}
          alt={item.show_name}
          className="aspect-[2/3] h-40 w-28 shrink-0"
        />
        <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
          <div className="min-w-0">
            <div className="truncate text-base font-semibold">{item.show_name}</div>
            <div className="mt-1 truncate text-xs text-muted-foreground">
              {item.runtime_min != null ? `${item.runtime_min} min` : "Movie"}
              {" · added "}
              {new Date(item.added_at).toLocaleDateString()}
            </div>
          </div>
          <Button
            size="sm"
            className="mt-3 w-full"
            disabled={markWatched.isPending}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              markWatched.mutate();
            }}
          >
            {markWatched.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="mr-1.5 h-3.5 w-3.5" />
            )}
            Mark watched
          </Button>
        </div>
      </Link>
    </motion.div>
  );
}

/** One invalidation set for movie watch mutations, matching the detail page's
 *  keys so every surface (dashboard, /movies, detail, history, stats) refreshes. */
function invalidateMovieData(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["movie-collection"] });
  qc.invalidateQueries({ queryKey: ["movie-watches"] });
  qc.invalidateQueries({ queryKey: ["watchlist-entry"] });
  qc.invalidateQueries({ queryKey: ["watchlist"] });
  qc.invalidateQueries({ queryKey: ["history"] });
  qc.invalidateQueries({ queryKey: ["profile-stats"] });
}

function UpNextCard({ item, index }: { item: UpNextRow; index: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const progress =
    item.aired_count > 0
      ? Math.round((item.watched_count / item.aired_count) * 100)
      : 0;
  const epCode = `S${String(item.season_number).padStart(2, "0")}·E${String(item.episode_number).padStart(2, "0")}`;

  const markWatched = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("user_watch_history").insert({
        user_id: user.id,
        episode_id: item.episode_id,
        watched_at: new Date().toISOString(),
        source: "manual",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`Logged ${item.show_name} ${epCode}`);
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["recent-tv"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["profile-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.05 }}
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug({ id: item.show_id, name: item.show_name }) }}
        className="group relative flex overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-card)] transition-all hover:border-primary/40 hover:bg-[color:var(--surface-elevated)]"
      >
        <PosterImage
          path={item.poster_path}
          alt={item.show_name}
          className="aspect-[2/3] h-40 w-28 shrink-0"
        />
        <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
          <div className="min-w-0">
            <div className="truncate text-base font-semibold">{item.show_name}</div>
            <div className="mt-1 truncate text-xs text-muted-foreground">
              <span className="text-primary">{epCode}</span>
              {item.episode_name ? ` — ${item.episode_name}` : ""}
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {item.watched_count} / {item.aired_count} watched
              </span>
              <span className="text-primary">{progress}%</span>
            </div>
            <Progress value={progress} className="h-1.5" />
            <Button
              size="sm"
              className="mt-3 w-full"
              disabled={markWatched.isPending}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                markWatched.mutate();
              }}
            >
              {markWatched.isPending ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="mr-1.5 h-3.5 w-3.5" />
              )}
              Mark {epCode} watched
            </Button>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

function EmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4 }}
      className="relative overflow-hidden rounded-3xl border border-border bg-card p-10 text-center"
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{ background: "var(--gradient-radial-amber)" }}
      />
      <div className="relative">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-primary">
          <Sparkles className="h-6 w-6" />
        </div>
        <h3 className="text-xl font-semibold">Your library is empty</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Start by importing your TV Time backup, or browse the directory to add your first show.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link to="/import">
              <Upload className="mr-1.5 h-4 w-4" />
              Import from TV Time
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/shows">Browse shows</Link>
          </Button>
        </div>
      </div>
    </motion.div>
  );
}

function MovieEmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4 }}
      className="relative overflow-hidden rounded-3xl border border-border bg-card p-10 text-center"
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{ background: "var(--gradient-radial-amber)" }}
      />
      <div className="relative">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-primary">
          <Film className="h-6 w-6" />
        </div>
        <h3 className="text-xl font-semibold">No movies in your collection yet</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Browse the movie directory and save something for your next film night.
        </p>
        <div className="mt-6 flex justify-center">
          <Button asChild>
            <Link to="/shows" search={{ mode: "movie" }}>
              Browse movies
            </Link>
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
