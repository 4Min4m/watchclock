import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Bookmark, Check, Loader2, Play, Star, Trash2 } from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { supabase, backdropUrl } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import type { Show } from "@/lib/types";
import { WATCHLIST_STATUS_LABEL } from "@/lib/types";
import { toast } from "sonner";
import { RatingControl } from "./RatingControl";
import { CastRow } from "./CastRow";
import { track } from "@/lib/analytics";

export function MovieDetail({
  show,
  watchlistStatus,
  onAddToWatchlist,
  watchlistPending,
  isFavorite,
  onToggleFavorite,
  favoritePending,
}: {
  show: Show;
  watchlistStatus: string | null;
  onAddToWatchlist: () => void;
  watchlistPending: boolean;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  favoritePending: boolean;
}) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const id = Number(show.id);
  const bg = backdropUrl(show.backdrop_path);

  /** All watch events for this movie, newest first. Unlike TV (a Set of
   *  episode ids), movies need the actual rows: rewatches are separate rows
   *  and each is individually deletable. */
  const watchesQ = useQuery({
    enabled: !!user?.id,
    queryKey: ["movie-watches", id, user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_movie_watches")
        .select("id, watched_at, source")
        .eq("user_id", user!.id)
        .eq("show_id", id)
        .order("watched_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Array<{ id: number; watched_at: string; source: string }>;
    },
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["movie-watches", id] });
    qc.invalidateQueries({ queryKey: ["movie-collection"] });
    qc.invalidateQueries({ queryKey: ["history"] });
    // The DB trigger flips watchlist status to 'completed' on manual watches
    // — refetch the entry so the pill reflects it without a reload.
    qc.invalidateQueries({ queryKey: ["watchlist-entry", id] });
    qc.invalidateQueries({ queryKey: ["watchlist"] });
    qc.invalidateQueries({ queryKey: ["user-stats"] });
  };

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
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const logWatch = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      // Direct insert under RLS, mirroring episode logging. Returning the id
      // makes Undo delete exactly the row we created. Undo does NOT revert
      // the trigger's 'completed' status — shelf labels are user-managed,
      // and guessing the prior status would be a second source of truth.
      const { data, error } = await supabase
        .from("user_movie_watches")
        .insert({ user_id: user.id, show_id: id, watched_at: new Date().toISOString() })
        .select("id")
        .single();
      if (error) throw error;
      return data.id as number;
    },
    onSuccess: (watchId) => {
      track("movie_watched", { source: "movie_page" });
      toast.success("Watch logged", {
        action: { label: "Undo", onClick: () => removeWatch.mutate(watchId) },
      });
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const watches = watchesQ.data ?? [];
  const watched = watches.length > 0;
  const statusLabel =
    watchlistStatus && watchlistStatus in WATCHLIST_STATUS_LABEL
      ? WATCHLIST_STATUS_LABEL[watchlistStatus as keyof typeof WATCHLIST_STATUS_LABEL]
      : null;

  if (loadFailed(watchesQ)) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24">
        <LoadError what="this movie" error={watchesQ.error} />
      </div>
    );
  }

  return (
    <div className="relative min-h-screen">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[520px] overflow-hidden">
        {bg ? (
          <>
            <img
              src={bg}
              alt=""
              className="h-full w-full object-cover object-top"
              style={{ filter: "blur(2px) brightness(0.55) saturate(1.1)" }}
            />
            <div className="absolute inset-0 bg-gradient-to-b from-background/40 via-background/70 to-background" />
          </>
        ) : (
          <div className="h-full w-full bg-surface" />
        )}
      </div>

      <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-8 md:px-10 md:pt-24">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="grid gap-5 md:grid-cols-[280px_1fr] md:gap-8"
        >
          <PosterImage
            path={show.poster_path}
            alt={show.name}
            className="aspect-[2/3] w-32 rounded-2xl md:w-full md:max-w-[280px] border border-border-strong"
          />
          <div className="min-w-0">
            {show.genres && show.genres.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {show.genres.slice(0, 4).map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-border-control px-2.5 py-0.5 font-mono-labels text-[10.5px] uppercase tracking-wide text-faint-foreground"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-widest text-primary">
              Movie
            </div>
            <h1 className="text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
              {show.name}
            </h1>
            {show.tagline && (
              <p className="mt-1 text-sm italic text-muted-foreground">{show.tagline}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {show.first_air_date && <span>{show.first_air_date.slice(0, 4)}</span>}
              {show.runtime_min != null && <span>· {show.runtime_min} min</span>}
              {show.status && <span>· {show.status}</span>}
              {typeof show.vote_average === "number" && show.vote_average > 0 && (
                <span className="inline-flex items-center gap-1 text-primary">
                  <Star className="h-3.5 w-3.5 fill-primary" />
                  {show.vote_average.toFixed(1)}
                  <span className="text-muted-foreground">TMDB</span>
                </span>
              )}
              {show.external_ratings?.imdb && (
                <span>· IMDb {show.external_ratings.imdb}</span>
              )}
              {show.external_ratings?.rotten_tomatoes && (
                <span>· RT {show.external_ratings.rotten_tomatoes}</span>
              )}
              {show.external_ratings?.metacritic && (
                <span>· Metacritic {show.external_ratings.metacritic}</span>
              )}
              {statusLabel && watched && (
                <span className="rounded-full border border-border-control bg-surface px-2 py-0.5 text-[11px] text-muted-foreground">
                  {statusLabel}
                </span>
              )}
            </div>
            <div className="mb-5 mt-5 flex flex-wrap gap-2">
              <Button onClick={() => logWatch.mutate()} disabled={logWatch.isPending}>
                {logWatch.isPending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : watched ? (
                  <Play className="mr-1.5 h-4 w-4" />
                ) : (
                  <Check className="mr-1.5 h-4 w-4" />
                )}
                {watched ? "Watch again" : "Mark watched"}
              </Button>
              {!watched && (
                <Button
                  variant="outline"
                  onClick={onAddToWatchlist}
                  disabled={watchlistPending}
                  className={
                    watchlistStatus === "plan_to_watch"
                      ? "border-primary/50 bg-primary/10 text-primary"
                      : undefined
                  }
                >
                  <Bookmark
                    className={`mr-1.5 h-4 w-4 ${watchlistStatus === "plan_to_watch" ? "fill-current" : ""}`}
                  />
                  {watchlistStatus === "plan_to_watch" ? "On watchlist" : "Watchlist"}
                </Button>
              )}
              <Button
                variant="outline"
                onClick={onToggleFavorite}
                disabled={favoritePending}
                className={isFavorite ? "border-primary/50 bg-primary/10 text-primary" : undefined}
              >
                {favoritePending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Star className={`mr-1.5 h-4 w-4 ${isFavorite ? "fill-current" : ""}`} />
                )}
                {isFavorite ? "Favorited" : "Favorite"}
              </Button>
            </div>

            {show.director && (
              <div className="mt-1 text-xs text-muted-foreground">
                Directed by {show.director}
              </div>
            )}
            {show.awards_summary && (
              <div className="mt-1 text-xs text-muted-foreground">{show.awards_summary}</div>
            )}
            {show.overview && (
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-foreground/80">
                {show.overview}
              </p>
            )}
            {show.cast_members && show.cast_members.length > 0 && (
              <div className="mt-6">
                <CastRow cast={show.cast_members} />
              </div>
            )}

            <div className="mt-5 flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Your rating</span>
              <RatingControl showId={id} />
            </div>
          </div>
        </motion.div>

        {/* Watch history — the movie counterpart of the seasons section. */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, delay: 0.15 }}
          className="mt-14"
        >
          <h2 className="mb-4 text-lg font-semibold tracking-tight">Your watch history</h2>
          {watchesQ.isLoading ? (
            <div className="h-24 animate-pulse rounded-2xl bg-muted" />
          ) : !watched ? (
            <div className="rounded-2xl border border-border bg-card p-8 text-center">
              <p className="text-sm text-muted-foreground">
                You haven't logged this movie yet. Mark it watched and it moves to
                your collection's Watched shelf.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-2xl border border-border bg-card">
              <div className="border-b border-border px-5 py-3 text-xs text-muted-foreground">
                Watched {watches.length} {watches.length === 1 ? "time" : "times"}
              </div>
              <ul className="divide-y divide-border">
                {watches.map((w) => (
                  <li key={w.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0 text-sm">
                      <span className="text-foreground">
                        {new Date(w.watched_at).toLocaleDateString(undefined, {
                          year: "numeric",
                          month: "long",
                          day: "numeric",
                        })}
                      </span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(w.watched_at), { addSuffix: true })}
                      </span>
                      {w.source === "tvtime_import" && (
                        <span className="ml-2 rounded-full border border-border bg-background/60 px-2 py-0.5 text-[10px] text-muted-foreground">
                          imported
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeWatch.mutate(w.id)}
                      disabled={removeWatch.isPending}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-destructive hover:text-destructive-foreground"
                      aria-label="Remove this watch"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </motion.section>
      </div>
    </div>
  );
}
