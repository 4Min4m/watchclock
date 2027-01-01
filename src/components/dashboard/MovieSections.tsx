import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Check, Clock, Film, Loader2, Play } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/layout/PageHeader";
import type { MovieCollectionItem, Show } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { fetchMovieCollection } from "@/lib/movieCollection";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

const MOVIE_WATCH_NEXT = 6;
const MOVIE_RECENT = 10;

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

export function MovieSections({ userId }: { userId?: string }) {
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

  if (loadFailed(collection)) return <LoadError what="your movies" error={collection.error} />;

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

      {/* No inline grid — the Library (movie mode) is the full collection view.
          It used to point at the legacy /movies page. */}
      <div className="flex flex-col items-center gap-2">
        <div className="text-xs text-muted-foreground">
          {items.length} movies in your collection
        </div>
        <Button variant="outline" asChild>
          <Link to="/watchlist" search={{ filter: "all" }}>View your whole collection</Link>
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
      track("movie_watched", { source: "dashboard" });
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
        className="group relative flex overflow-hidden rounded-2xl border border-border bg-card transition-all hover:border-primary/40 hover:bg-[color:var(--surface-elevated)]"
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
        style={{ background: "transparent" }}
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
