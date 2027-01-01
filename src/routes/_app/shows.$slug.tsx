import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import {
  Play,
  Bookmark,
  Check,
  Loader2,
  Star,
  AlertTriangle,
  ChevronDown,
  X,
} from "lucide-react";
import { supabase, backdropUrl } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/paging";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useAuth } from "@/lib/auth";
import type { Show, Season, Episode, WatchlistStatus } from "@/lib/types";
import { parseShowSlug, WATCHLIST_STATUS_LABEL } from "@/lib/types";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { canonical, seo } from "@/lib/seo";
import { track } from "@/lib/analytics";
import { SeasonAccordion } from "@/components/show-detail/SeasonAccordion";
import { ReactionBar, CharacterPoll } from "@/components/show-detail/EpisodeSocial";
import { CommentThread } from "@/components/show-detail/CommentThread";
import { MovieDetail } from "@/components/show-detail/MovieDetail";
import { RatingControl } from "@/components/show-detail/RatingControl";
import { CastRow } from "@/components/show-detail/CastRow";

const STATUS_MENU: WatchlistStatus[] = [
  "watching", "plan_to_watch", "on_hold", "completed", "dropped", "archived",
];

export const Route = createFileRoute("/_app/shows/$slug")({
  ssr: false,
  // `params` is available in head; we derive the name from the slug because
  // the show data isn't loaded yet at head-evaluation time.
  head: ({ params }) => {
    const name = params.slug
      .split("-")
      .slice(1)                       // drop the leading id
      .join(" ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      meta: seo({
        title: name || "Show",
        description: `Track your progress through ${name || "this show"} — episodes, seasons, and what to watch next.`,
      }),
      // The public, indexable version of this page (audit M9).
      links: canonical(`/title/${params.slug}`),
    };
  },
  component: ShowDetail,
});

function ShowDetail() {
  const { slug } = Route.useParams();
  const id = Number(parseShowSlug(slug).id);
  const { user } = useAuth();
  const qc = useQueryClient();

  const showQ = useQuery({
    queryKey: ["show", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shows")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data as Show | null;
    },
  });

  const isMovie = showQ.data?.type === "movie";
  // Un-enriched shell rows have null `type`; assume TV so they don't get
  // stuck showing the movie placeholder before enrichment lands.
  const isTv = !!showQ.data && (showQ.data.type === "tv" || !showQ.data.type);

  const seasonsQ = useQuery({
    enabled: isTv,
    queryKey: ["seasons", id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("seasons")
        .select("*")
        .eq("show_id", id)
        .order("season_number", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Season[];
    },
  });

  const episodesQ = useQuery({
    enabled: isTv,
    queryKey: ["episodes", id],
    queryFn: async () => {
      // Paged: long-running shows have more than PostgREST's 1,000-row cap
      // (largest in the catalog: 3,461 episodes).
      return fetchAllRows<Episode>((from, to) =>
        supabase
          .from("episodes")
          .select("*")
          .eq("show_id", id)
          .order("season_number", { ascending: true })
          .order("episode_number", { ascending: true })
          .order("id", { ascending: true })
          .range(from, to),
      );
    },
  });

  /**
   * Schema note: user_watch_history has no show_id — filter through the
   * episodes FK with an inner embed.
   */
  const watchedQ = useQuery({
    enabled: !!user?.id && isTv,
    queryKey: ["watched", id, user?.id],
    queryFn: async () => {
      // One row per watch (rewatches included), so paged like episodes.
      const rows = await fetchAllRows<{ episode_id: number }>((from, to) =>
        supabase
          .from("user_watch_history")
          .select("episode_id, episodes!inner(show_id)")
          .eq("user_id", user!.id)
          .eq("episodes.show_id", id)
          .order("id", { ascending: true })
          .range(from, to),
      );
      return new Set(rows.map((r) => Number(r.episode_id)));
    },
  });

  // Stabilize watchedSet to prevent unnecessary re-renders
  const watchedSet = useMemo(() => {
    return watchedQ.data ?? new Set<number>();
  }, [watchedQ.data]);

  const watchlistEntryQ = useQuery({
    enabled: !!user?.id,
    queryKey: ["watchlist-entry", id, user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("watchlist_items")
        .select("id, status")
        .eq("user_id", user!.id)
        .eq("show_id", id)
        .maybeSingle();
      if (error) throw error;
      return data as { id: number; status: string } | null;
    },
  });

  const currentStatus = (watchlistEntryQ.data?.status ?? null) as WatchlistStatus | null;

  // Favorite query
  const favQ = useQuery({
    // Favorites apply to both types — the table has no type restriction and
    // profile favorites already render whatever's pinned.
    enabled: !!user?.id && !!showQ.data,
    queryKey: ["is-favorite", id, user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("favorites")
        .select("show_id")
        .eq("user_id", user!.id)
        .eq("show_id", id)
        .maybeSingle();
      if (error) throw error;
      return !!data;
    },
  });

  const toggleEp = useMutation({
    mutationFn: async (ep: Episode) => {
      if (!user) throw new Error("Not signed in");
      const isWatched = watchedSet.has(Number(ep.id));
      if (isWatched) {
        // Removes all watch events for this episode (incl. rewatches) —
        // that's what an explicit "unwatch" toggle means.
        const { error } = await supabase
          .from("user_watch_history")
          .delete()
          .eq("user_id", user.id)
          .eq("episode_id", ep.id);
        if (error) throw error;
        return "unwatched" as const;
      }
      const { error } = await supabase.from("user_watch_history").insert({
        user_id: user.id,
        episode_id: ep.id,
        watched_at: new Date().toISOString(),
        source: "manual",
      });
      if (error) throw error;
      return "watched" as const;
    },
    onSuccess: (result) => {
      if (result === "watched") track("episode_watched", { source: "show_page" });
      qc.invalidateQueries({ queryKey: ["watched", id] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist-entry", id] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const toggleWatchlist = useMutation({
    // A status sets it (adding the show if needed); "remove" takes it out of
    // the library.
    mutationFn: async (status: WatchlistStatus | "remove") => {
      if (!user) throw new Error("Not signed in");
      const current = watchlistEntryQ.data;
      if (status === "remove") {
        if (!current) return { action: "removed" as const, status };
        const { error } = await supabase
          .from("watchlist_items")
          .delete()
          .eq("id", current.id);
        if (error) throw error;
        return { action: "removed" as const, status };
      }
      if (current?.status === status) return { action: "unchanged" as const, status };
      const { error } = await supabase.from("watchlist_items").upsert(
        { user_id: user.id, show_id: id, status },
        { onConflict: "user_id,show_id" },
      );
      if (error) throw error;
      return { action: "set" as const, status };
    },
    onSuccess: ({ action, status }) => {
      if (action === "unchanged") return;
      toast.success(
        action === "removed"
          ? "Removed from your library"
          : `Status: ${WATCHLIST_STATUS_LABEL[status as WatchlistStatus]}`,
      );
      if (action === "set") {
        track("watchlist_item_added", { source: "show_detail", status });
      }
      qc.invalidateQueries({ queryKey: ["watchlist-entry", id] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["movie-collection"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const toggleFavorite = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      if (favQ.data) {
        const { error } = await supabase
          .from("favorites")
          .delete()
          .eq("user_id", user.id)
          .eq("show_id", id);
        if (error) throw error;
      } else {
        // find the next free position 1..5
        const { data: existing } = await supabase
          .from("favorites")
          .select("position")
          .eq("user_id", user.id)
          .order("position");
        const used = new Set((existing ?? []).map((r: { position: number }) => r.position));
        let pos = 1;
        while (used.has(pos) && pos <= 5) pos++;
        if (pos > 5) throw new Error("You can only pin 5 favorites — remove one first");
        const { error } = await supabase
          .from("favorites")
          .insert({ user_id: user.id, show_id: id, position: pos });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      toast.success(favQ.data ? "Removed from favorites" : "Pinned to favorites");
      qc.invalidateQueries({ queryKey: ["is-favorite", id] });
      qc.invalidateQueries({ queryKey: ["favorites"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const show = showQ.data;
  const seasonsList = seasonsQ.data ?? [];
  const episodesBySeason = useMemo(() => {
    const map = new Map<number, Episode[]>();
    for (const e of episodesQ.data ?? []) {
      if (!map.has(e.season_number)) map.set(e.season_number, []);
      map.get(e.season_number)!.push(e);
    }
    return map;
  }, [episodesQ.data]);

  const totalEps = episodesQ.data?.length ?? 0;
  const watchedEps = (episodesQ.data ?? []).filter((e) => watchedSet.has(Number(e.id))).length;
  const overallPct = totalEps ? Math.round((watchedEps / totalEps) * 100) : 0;

  // The social hub is EPISODE-scoped (schema invariant). Default focus:
  // the first aired, unwatched episode; if fully caught up, the latest aired.
  const focusDefault = useMemo(() => {
    const eps = (episodesQ.data ?? []).filter(
      (e) =>
        e.season_number > 0 &&
        (!e.air_date || e.air_date <= new Date().toISOString().slice(0, 10)),
    );
    return eps.find((e) => !watchedSet.has(Number(e.id))) ?? eps[eps.length - 1] ?? null;
  }, [episodesQ.data, watchedSet]);

  const [focusEpisodeId, setFocusEpisodeId] = useState<number | null>(null);
  useEffect(() => {
    if (focusEpisodeId === null && focusDefault) setFocusEpisodeId(Number(focusDefault.id));
  }, [focusDefault, focusEpisodeId]);
  const focusEpisode =
    (episodesQ.data ?? []).find((e) => Number(e.id) === focusEpisodeId) ?? focusDefault;

  if (showQ.isLoading) {
    return (
      <div className="min-h-screen p-10">
        <div className="h-96 animate-pulse rounded-3xl bg-muted" />
      </div>
    );
  }
  // Without the watched list every episode would look unwatched, and ticking one would log it twice.
  const failed = [showQ, seasonsQ, episodesQ, watchedQ].find((q) => loadFailed(q));
  if (failed) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24">
        <LoadError what="this title" error={failed.error} />
      </div>
    );
  }
  if (!show) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="text-2xl font-semibold">Show not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This show doesn't exist or hasn't been enriched yet.
        </p>
        <Button asChild className="mt-6">
          <Link to="/shows">Back to directory</Link>
        </Button>
      </div>
    );
  }

  if (isMovie) {
    return (
      <MovieDetail
        show={show}
        watchlistStatus={watchlistEntryQ.data?.status ?? null}
        onAddToWatchlist={() => toggleWatchlist.mutate("plan_to_watch")}
        watchlistPending={toggleWatchlist.isPending}
        isFavorite={!!favQ.data}
        onToggleFavorite={() => toggleFavorite.mutate()}
        favoritePending={toggleFavorite.isPending}
      />
    );
  }

  const bg = backdropUrl(show.backdrop_path);

  return (
    <div className="relative min-h-screen">
      {/* Backdrop */}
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
            <h1 className="text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
              {show.name}
            </h1>
            {show.tagline && (
              <p className="mt-1 text-sm italic text-muted-foreground">{show.tagline}</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {show.first_air_date && <span>{show.first_air_date.slice(0, 4)}</span>}
              {show.status && <span>· {show.status}</span>}
              {show.networks && show.networks.length > 0 && (
                <span>· {show.networks.join(", ")}</span>
              )}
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
            </div>
            <div className="mb-5 mt-5 flex flex-wrap gap-2">
              {currentStatus ? (
                // In the library: one menu with every status (same set as the
                // Library page) plus remove.
                <DropdownMenu>
                  <DropdownMenuTrigger
                    disabled={toggleWatchlist.isPending}
                    className="flex h-10 items-center gap-1.5 rounded-[10px] border border-border-control px-4 text-[13px] font-bold text-foreground transition-colors hover:bg-surface-elevated disabled:opacity-60"
                  >
                    {toggleWatchlist.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : currentStatus === "plan_to_watch" ? (
                      <Bookmark className="h-4 w-4 fill-current" />
                    ) : (
                      <Check className="h-4 w-4" />
                    )}
                    {WATCHLIST_STATUS_LABEL[currentStatus]}
                    <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {STATUS_MENU.map((st) => (
                      <DropdownMenuItem key={st} onSelect={() => toggleWatchlist.mutate(st)}>
                        <Check className={`mr-2 h-3.5 w-3.5 ${st === currentStatus ? "" : "opacity-0"}`} />
                        {WATCHLIST_STATUS_LABEL[st]}
                      </DropdownMenuItem>
                    ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => toggleWatchlist.mutate("remove")}
                      className="text-destructive focus:text-destructive"
                    >
                      <X className="mr-2 h-3.5 w-3.5" />
                      Remove from library
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => toggleWatchlist.mutate("watching")}
                    disabled={toggleWatchlist.isPending}
                    className="flex h-10 items-center gap-1.5 rounded-[10px] bg-primary px-4 text-[13px] font-bold text-primary-foreground transition-colors hover:bg-[#E3B765] disabled:opacity-60"
                  >
                    <Play className="h-4 w-4" />
                    Mark as watching
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleWatchlist.mutate("plan_to_watch")}
                    disabled={toggleWatchlist.isPending}
                    className="flex h-10 items-center gap-1.5 rounded-[10px] border border-border-control px-4 text-[13px] font-semibold text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60"
                  >
                    <Bookmark className="h-4 w-4" />
                    Watchlist
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => toggleFavorite.mutate()}
                disabled={toggleFavorite.isPending}
                className={`grid h-10 w-10 place-items-center rounded-[10px] border transition-colors disabled:opacity-60 ${
                  favQ.data
                    ? "border-primary text-primary"
                    : "border-border-control text-muted-foreground hover:text-foreground"
                }`}
                aria-label={favQ.data ? "Remove from favorites" : "Add to favorites"}
              >
                {toggleFavorite.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Star className={`h-4 w-4 ${favQ.data ? "fill-current" : ""}`} />
                )}
              </button>
            </div>

            {show.created_by && show.created_by.length > 0 && (
              <div className="mt-1 text-xs text-muted-foreground">
                Created by {show.created_by.join(", ")}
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

            <div className="mt-6 max-w-md">
              <div className="mb-2 flex items-center justify-between text-[12.5px]">
                <span className="text-muted-foreground">Overall progress</span>
                <span className="font-mono-labels text-faint-foreground">
                  {watchedEps}/{totalEps} · {overallPct}%
                </span>
              </div>
              <div className="h-[3px] w-full overflow-hidden rounded-full bg-progress-track">
                <div
                  className="h-full rounded-full bg-progress-fill transition-[width] duration-300"
                  style={{ width: `${overallPct}%` }}
                />
              </div>
            </div>

            <div className="mt-5 flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Your rating</span>
              <RatingControl showId={id} />
            </div>
          </div>
        </motion.div>

        {/* Seasons */}
        <section className="mt-14">
          <h2 className="mb-4 text-lg font-semibold tracking-tight">
            Seasons & episodes
          </h2>
          <div className="space-y-3">
            {seasonsList.length === 0 ? (
              show?.needs_enrichment ? (
                (show.enrichment_attempts ?? 0) >= 5 ? (
                  // Retired: enrichment gave up after 5 attempts
                  <div className="rounded-2xl border border-border bg-card p-8 text-center">
                    <AlertTriangle className="mx-auto mb-3 h-5 w-5 text-muted-foreground" />
                    <div className="text-sm font-medium">Details unavailable</div>
                    <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                      We couldn't match this title to a database entry. You can still track
                      it manually, but episode data isn't available.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-primary/30 bg-primary/5 p-8 text-center">
                    <Loader2 className="mx-auto mb-3 h-5 w-5 animate-spin text-primary" />
                    <div className="text-sm font-medium">Fetching details…</div>
                    <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                      Pulling seasons and episodes from TMDB — usually under a minute.
                    </p>
                  </div>
                )
              ) : (
                <div className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
                  No seasons on file yet.
                </div>
              )
            ) : (
              seasonsList.map((season) => (
                <SeasonAccordion
                  key={season.id}
                  season={season}
                  episodes={episodesBySeason.get(season.season_number) ?? []}
                  watched={watchedSet}
                  onToggle={(ep) => toggleEp.mutate(ep)}
                  showId={id}
                />
              ))
            )}
          </div>
        </section>

        {/* Social hub — scoped to one episode of this show */}
        {focusEpisode && (
          <>
            <div className="mt-16 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold tracking-tight">
                Episode talk
              </h2>
              <select
                value={String(focusEpisode.id)}
                onChange={(e) => setFocusEpisodeId(Number(e.target.value))}
                className="cursor-pointer rounded-lg border border-border-control bg-surface px-3 py-1.5 font-mono-labels text-[12px] text-muted-foreground outline-none transition-colors hover:text-foreground"
                aria-label="Choose the episode to discuss"
              >
                {(episodesQ.data ?? [])
                  .filter((e) => e.season_number > 0)
                  .map((e) => (
                    <option key={e.id} value={String(e.id)}>
                      S{e.season_number}·E{e.episode_number}
                      {e.name ? ` — ${e.name}` : ""}
                    </option>
                  ))}
              </select>
            </div>
            <section className="mt-4 grid gap-6 md:grid-cols-2">
              <ReactionBar episodeId={Number(focusEpisode.id)} />
              <CharacterPoll episodeId={Number(focusEpisode.id)} />
            </section>
            <section className="mt-8">
              <CommentThread episodeId={Number(focusEpisode.id)} />
            </section>
          </>
        )}
      </div>
    </div>
  );
}
