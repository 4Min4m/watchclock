import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import {
  Play,
  Bookmark,
  ChevronDown,
  Check,
  MessageCircle,
  Sparkles,
  Trash2,
  Vote,
  Loader2,
  Undo2,
  Star,
  AlertTriangle,
} from "lucide-react";
import { supabase, backdropUrl } from "@/lib/supabase";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/auth";
import { formatDistanceToNow } from "date-fns";
import type {
  Show,
  Season,
  Episode,
  EpisodeSocialData,
  CommentRow,
  ReactionType,
} from "@/lib/types";
import {
  parseShowSlug,
  REACTION_TYPES,
  REACTION_META,
  COMMENT_MAX_LENGTH,
  COMMENTS_PAGE_SIZE,
  WATCHLIST_STATUS_LABEL,
} from "@/lib/types";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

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
      const { data, error } = await supabase
        .from("episodes")
        .select("*")
        .eq("show_id", id)
        .order("season_number", { ascending: true })
        .order("episode_number", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Episode[];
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
      const { data, error } = await supabase
        .from("user_watch_history")
        .select("episode_id, episodes!inner(show_id)")
        .eq("user_id", user!.id)
        .eq("episodes.show_id", id);
      if (error) throw error;
      return new Set(
        ((data ?? []) as Array<{ episode_id: number }>).map((r) => r.episode_id),
      );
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

  const isWatching = watchlistEntryQ.data?.status === "watching";
  const isPlanned = watchlistEntryQ.data?.status === "plan_to_watch";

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
      } else {
        const { error } = await supabase.from("user_watch_history").insert({
          user_id: user.id,
          episode_id: ep.id,
          watched_at: new Date().toISOString(),
          source: "manual",
        });
        if (error) throw error;
      }
    },
    onSuccess: () => {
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
    mutationFn: async (status: "watching" | "plan_to_watch") => {
      if (!user) throw new Error("Not signed in");
      const current = watchlistEntryQ.data;
      if (current?.status === status) {
        // Second click on the active state = undo (remove from watchlist).
        const { error } = await supabase
          .from("watchlist_items")
          .delete()
          .eq("id", current.id);
        if (error) throw error;
        return { action: "removed" as const, status };
      }
      const { error } = await supabase.from("watchlist_items").upsert(
        { user_id: user.id, show_id: id, status },
        { onConflict: "user_id,show_id" },
      );
      if (error) throw error;
      return { action: "set" as const, status };
    },
    onSuccess: ({ action, status }) => {
      toast.success(
        action === "removed"
          ? "Removed from your list"
          : status === "watching"
          ? "Marked as watching"
          : "Added to watchlist",
      );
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
          <div
            className="h-full w-full"
            style={{ background: "var(--gradient-radial-amber)" }}
          />
        )}
      </div>

      <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-16 md:px-10 md:pt-24">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="grid gap-8 md:grid-cols-[280px_1fr]"
        >
          <PosterImage
            path={show.poster_path}
            alt={show.name}
            className="aspect-[2/3] w-full max-w-[280px] rounded-2xl border border-border shadow-[var(--shadow-card)]"
          />
          <div className="min-w-0">
            {show.genres && show.genres.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {show.genres.slice(0, 4).map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-border bg-card/60 px-2.5 py-0.5 text-[11px] text-muted-foreground backdrop-blur"
                  >
                    {g}
                  </span>
                ))}
              </div>
            )}
            <h1 className="text-4xl font-semibold tracking-tight text-foreground md:text-5xl">
              {show.name}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {show.first_air_date && <span>{show.first_air_date.slice(0, 4)}</span>}
              {show.status && <span>· {show.status}</span>}
            </div>
            {show.overview && (
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-foreground/80">
                {show.overview}
              </p>
            )}

            <div className="mt-6 max-w-md">
              <div className="mb-2 flex items-center justify-between text-xs">
                <span className="text-muted-foreground">Overall progress</span>
                <span className="text-primary">
                  {watchedEps} / {totalEps} · {overallPct}%
                </span>
              </div>
              <Progress value={overallPct} className="h-1.5" />
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              <Button
                onClick={() => toggleWatchlist.mutate("watching")}
                disabled={toggleWatchlist.isPending}
                variant={isWatching ? "outline" : "default"}
                className={
                  isWatching
                    ? "border-green-500/50 bg-green-500/10 text-green-400 hover:bg-green-500/20 hover:text-green-300"
                    : undefined
                }
              >
                {isWatching ? (
                  <Check className="mr-1.5 h-4 w-4" />
                ) : (
                  <Play className="mr-1.5 h-4 w-4" />
                )}
                {isWatching ? "Watching" : "Mark as watching"}
              </Button>
              <Button
                variant="outline"
                onClick={() => toggleWatchlist.mutate("plan_to_watch")}
                disabled={toggleWatchlist.isPending}
                className={
                  isPlanned
                    ? "border-primary/50 bg-primary/10 text-primary"
                    : undefined
                }
              >
                <Bookmark className={`mr-1.5 h-4 w-4 ${isPlanned ? "fill-current" : ""}`} />
                {isPlanned ? "On watchlist" : "Watchlist"}
              </Button>
              <Button
                variant="outline"
                onClick={() => toggleFavorite.mutate()}
                disabled={toggleFavorite.isPending}
                className={favQ.data ? "border-primary/50 bg-primary/10 text-primary" : undefined}
              >
                {toggleFavorite.isPending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <Star className={`mr-1.5 h-4 w-4 ${favQ.data ? "fill-current" : ""}`} />
                )}
                {favQ.data ? "Favorited" : "Favorite"}
              </Button>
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
                className="cursor-pointer rounded-lg border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus:border-primary/40"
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

function SeasonAccordion({
  season,
  episodes,
  watched,
  onToggle,
  showId,
}: {
  season: Season;
  episodes: Episode[];
  watched: Set<number>;
  onToggle: (ep: Episode) => void;
  showId: number;
}) {
  const [open, setOpen] = useState(false);
  const { user } = useAuth();
  const qc = useQueryClient();

  const todayStr = new Date().toISOString().slice(0, 10);
  const airedEpisodes = episodes.filter((e) => !e.air_date || e.air_date <= todayStr);
  const watchedInSeason = episodes.filter((e) => watched.has(Number(e.id))).length;
  const allAiredWatched =
    airedEpisodes.length > 0 &&
    airedEpisodes.every((e) => watched.has(Number(e.id)));
  const pct = episodes.length ? (watchedInSeason / episodes.length) * 100 : 0;

  const bulkToggle = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const rpc = allAiredWatched ? "unmark_season_watched" : "mark_season_watched";
      const { data, error } = await supabase.rpc(rpc, { p_season_id: season.id });
      if (error) throw error;
      return { count: data as number, wasUndo: allAiredWatched };
    },
    onSuccess: ({ count, wasUndo }) => {
      toast.success(
        wasUndo
          ? `Removed ${count} episodes from history`
          : count === 0
          ? "Season already fully watched"
          : `Logged ${count} episodes`,
      );
      qc.invalidateQueries({ queryKey: ["watched"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["calendar"] });
      qc.invalidateQueries({ queryKey: ["watchlist-entry", showId] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      {/* Header row: expand toggle (flex-1 button) + separate bulk button.
          Two sibling buttons — never nested — so both stay accessible. */}
      <div className="flex items-center gap-2 p-4">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-4 text-left"
        >
          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/10 font-semibold text-primary">
            {season.season_number}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium">
              {season.name ?? `Season ${season.season_number}`}
            </div>
            <div className="text-xs text-muted-foreground">
              {watchedInSeason} / {episodes.length} watched
            </div>
            <Progress value={pct} className="mt-2 h-1" />
          </div>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${
              open ? "rotate-180" : ""
            }`}
          />
        </button>

        {airedEpisodes.length > 0 && (
          <Button
            variant={allAiredWatched ? "ghost" : "outline"}
            size="sm"
            className="shrink-0"
            disabled={bulkToggle.isPending}
            onClick={() => bulkToggle.mutate()}
          >
            {bulkToggle.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            ) : allAiredWatched ? (
              <Undo2 className="mr-1.5 h-3.5 w-3.5" />
            ) : (
              <Check className="mr-1.5 h-3.5 w-3.5" />
            )}
            {allAiredWatched
              ? "Undo season"
              : `Mark ${airedEpisodes.filter((e) => !watched.has(Number(e.id))).length} watched`}
          </Button>
        )}
      </div>
      {open && (
        <motion.ul
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          className="divide-y divide-border border-t border-border"
        >
          {episodes.map((ep) => {
            const on = watched.has(Number(ep.id));
            return (
              <li
                key={ep.id}
                className="flex items-center gap-4 px-4 py-3 transition-colors hover:bg-[color:var(--surface-elevated)]"
              >
                <Checkbox
                  checked={on}
                  onCheckedChange={() => onToggle(ep)}
                  className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
                />
                <div className="grid h-8 w-10 shrink-0 place-items-center rounded-md bg-muted text-xs text-muted-foreground">
                  {ep.episode_number}
                </div>
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate text-sm ${
                      on ? "text-muted-foreground line-through" : "text-foreground"
                    }`}
                  >
                    {ep.name ?? `Episode ${ep.episode_number}`}
                  </div>
                  {ep.air_date && (
                    <div className="text-[11px] text-muted-foreground">{ep.air_date}</div>
                  )}
                </div>
                {on && <Check className="h-4 w-4 text-primary" />}
              </li>
            );
          })}
          {episodes.length === 0 && (
            <li className="p-4 text-center text-xs text-muted-foreground">
              No episodes yet.
            </li>
          )}
        </motion.ul>
      )}
    </div>
  );
}

/** One RPC feeds both social widgets: tallies + my state in a single trip. */
function useEpisodeSocial(episodeId: number) {
  return useQuery({
    queryKey: ["episode-social", episodeId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_episode_social", {
        p_episode_id: episodeId,
      });
      if (error) throw error;
      return data as EpisodeSocialData;
    },
  });
}

function ReactionBar({ episodeId }: { episodeId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useEpisodeSocial(episodeId);

  const toggle = useMutation({
    mutationFn: async (reaction: ReactionType) => {
      if (!user) throw new Error("Sign in to react");
      // Toggle: delete first; if nothing was deleted, insert.
      const { data: deleted, error: delErr } = await supabase
        .from("episode_reactions")
        .delete()
        .eq("user_id", user.id)
        .eq("episode_id", episodeId)
        .eq("reaction", reaction)
        .select("reaction");
      if (delErr) throw delErr;
      if (deleted && deleted.length > 0) return;
      const { error: insErr } = await supabase
        .from("episode_reactions")
        .insert({ user_id: user.id, episode_id: episodeId, reaction });
      if (insErr && insErr.code !== "23505") throw insErr;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["episode-social", episodeId] }),
    onError: (e) => toast.error((e as Error).message),
  });

  const mine = new Set(q.data?.my_reactions ?? []);

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Sparkles className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Reactions
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        {REACTION_TYPES.map((reaction) => {
          const active = mine.has(reaction);
          const { emoji, label } = REACTION_META[reaction];
          return (
            <motion.button
              whileHover={{ scale: 1.08, y: -2 }}
              whileTap={{ scale: 0.9 }}
              key={reaction}
              type="button"
              aria-pressed={active}
              aria-label={label}
              onClick={() => toggle.mutate(reaction)}
              className={`flex items-center gap-2 rounded-full border px-3 py-2 text-sm transition-colors ${
                active
                  ? "border-primary/60 bg-primary/10"
                  : "border-border bg-background hover:border-primary/40"
              }`}
            >
              <span className="text-lg">{emoji}</span>
              <span
                className={`text-xs ${active ? "text-primary" : "text-muted-foreground"}`}
              >
                {q.data?.reactions?.[reaction] ?? 0}
              </span>
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

function CharacterPoll({ episodeId }: { episodeId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const q = useEpisodeSocial(episodeId);
  const [writeIn, setWriteIn] = useState("");

  const vote = useMutation({
    mutationFn: async (name: string) => {
      if (!user) throw new Error("Sign in to vote");
      const clean = name.trim().replace(/\s+/g, " ");
      if (!clean) return;
      // One vote per user per episode; voting again switches it.
      const { error } = await supabase.from("character_votes").upsert(
        { user_id: user.id, episode_id: episodeId, character_name: clean },
        { onConflict: "user_id,episode_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      setWriteIn("");
      qc.invalidateQueries({ queryKey: ["episode-social", episodeId] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const entries = q.data?.character_poll ?? [];
  const total = Math.max(1, q.data?.total_character_votes ?? 0);
  const myVote = q.data?.my_character_vote?.trim().toLowerCase() ?? null;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center gap-2 text-primary">
        <Vote className="h-4 w-4" />
        <span className="text-xs font-semibold uppercase tracking-widest">
          Fan favorite
        </span>
      </div>
      <div className="space-y-3">
        {entries.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No votes yet — put someone on the board.
          </p>
        )}
        {entries.map((c) => {
          const pct = (c.votes / total) * 100;
          const active = c.name.trim().toLowerCase() === myVote;
          return (
            <button
              key={c.name}
              type="button"
              onClick={() => vote.mutate(c.name)}
              disabled={vote.isPending}
              className="relative block w-full overflow-hidden rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/40"
            >
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${pct}%` }}
                transition={{ duration: 0.6, ease: "easeOut" }}
                className={`absolute inset-y-0 left-0 ${
                  active ? "bg-primary/25" : "bg-primary/10"
                }`}
              />
              <div className="relative flex items-center justify-between text-sm">
                <span className="font-medium">
                  {c.name}
                  {active && (
                    <span className="ml-2 text-[10px] uppercase tracking-wider text-primary">
                      your pick
                    </span>
                  )}
                </span>
                <span className="text-xs text-muted-foreground">
                  {c.votes} vote{c.votes === 1 ? "" : "s"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          vote.mutate(writeIn);
        }}
      >
        <input
          value={writeIn}
          onChange={(e) => setWriteIn(e.target.value)}
          maxLength={80}
          placeholder="Vote for someone else…"
          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary/40"
        />
        <Button type="submit" size="sm" disabled={!writeIn.trim() || vote.isPending}>
          Vote
        </Button>
      </form>
    </div>
  );
}

function CommentThread({ episodeId }: { episodeId: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [pages, setPages] = useState(1);

  const q = useQuery({
    queryKey: ["comments", episodeId, pages],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_episode_comments", {
        p_episode_id: episodeId,
        p_limit: COMMENTS_PAGE_SIZE * pages,
        p_offset: 0,
      });
      if (error) throw error;
      return (data ?? []) as CommentRow[];
    },
    placeholderData: (prev) => prev,
  });

  const post = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Sign in to comment");
      const content = text.trim();
      if (!content) return;
      if (content.length > COMMENT_MAX_LENGTH) {
        throw new Error(`Comments are limited to ${COMMENT_MAX_LENGTH} characters`);
      }
      const { error } = await supabase.from("episode_comments").insert({
        user_id: user.id,
        episode_id: episodeId,
        content,
      });
      if (error) throw error;
      setText("");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", episodeId] }),
    onError: (e) => toast.error((e as Error).message),
  });

  /** Soft delete: threads keep their shape; RLS restricts to own rows. */
  const remove = useMutation({
    mutationFn: async (commentId: string) => {
      const { error } = await supabase
        .from("episode_comments")
        .update({ content: "", deleted_at: new Date().toISOString() })
        .eq("id", commentId)
        .eq("user_id", user!.id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["comments", episodeId] }),
    onError: (e) => toast.error((e as Error).message),
  });

  const comments = q.data ?? [];
  const total = comments[0]?.total_toplevel ?? 0;

  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2 text-primary">
          <MessageCircle className="h-4 w-4" />
          <span className="text-xs font-semibold uppercase tracking-widest">
            Discussion
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {total} comment{total === 1 ? "" : "s"}
        </span>
      </div>
      <div className="mb-6 flex gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">
          {(user?.email ?? "?").slice(0, 2).toUpperCase()}
        </div>
        <div className="flex-1 space-y-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Share your take on this episode…"
            maxLength={COMMENT_MAX_LENGTH}
            className="min-h-[80px] resize-none bg-background/50"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              onClick={() => post.mutate()}
              disabled={!text.trim() || post.isPending}
            >
              Post
            </Button>
          </div>
        </div>
      </div>
      <div className="space-y-4">
        {comments.length ? (
          comments.map((c) => {
            const removed = c.deleted_at !== null;
            return (
              <div key={c.id} className="flex gap-3">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-muted text-xs font-bold uppercase">
                  {c.author_name.slice(0, 2)}
                </div>
                <div className="min-w-0 flex-1 rounded-xl bg-background/50 p-3">
                  <div className="mb-1 flex items-center gap-2 text-xs">
                    <span className="font-medium text-foreground">{c.author_name}</span>
                    <span className="text-muted-foreground">
                      {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}
                    </span>
                    {!removed && user?.id === c.user_id && (
                      <button
                        type="button"
                        onClick={() => remove.mutate(c.id)}
                        className="ml-auto rounded p-1 text-muted-foreground transition-colors hover:text-destructive"
                        aria-label="Delete your comment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {removed ? (
                    <p className="text-sm italic text-muted-foreground">
                      Comment removed by its author
                    </p>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-sm text-foreground/90">
                      {c.content}
                    </p>
                  )}
                </div>
              </div>
            );
          })
        ) : (
          <div className="text-center text-sm text-muted-foreground">
            No comments yet — be the first.
          </div>
        )}
        {comments.length < total && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPages((p) => p + 1)}
              disabled={q.isFetching}
            >
              Load {Math.min(COMMENTS_PAGE_SIZE, total - comments.length)} more
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

function MovieDetail({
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
          <div className="h-full w-full" style={{ background: "var(--gradient-radial-amber)" }} />
        )}
      </div>

      <div className="relative mx-auto max-w-7xl px-6 pb-20 pt-16 md:px-10 md:pt-24">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="grid gap-8 md:grid-cols-[280px_1fr]"
        >
          <PosterImage
            path={show.poster_path}
            alt={show.name}
            className="aspect-[2/3] w-full max-w-[280px] rounded-2xl border border-border shadow-[var(--shadow-card)]"
          />
          <div className="min-w-0">
            {show.genres && show.genres.length > 0 && (
              <div className="mb-3 flex flex-wrap gap-1.5">
                {show.genres.slice(0, 4).map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-border bg-card/60 px-2.5 py-0.5 text-[11px] text-muted-foreground backdrop-blur"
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
            <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              {show.first_air_date && <span>{show.first_air_date.slice(0, 4)}</span>}
              {show.runtime_min != null && <span>· {show.runtime_min} min</span>}
              {show.status && <span>· {show.status}</span>}
              {statusLabel && watched && (
                <span className="rounded-full border border-green-500/40 bg-green-500/10 px-2 py-0.5 text-[11px] text-green-400">
                  {statusLabel}
                </span>
              )}
            </div>
            {show.overview && (
              <p className="mt-4 max-w-2xl text-sm leading-relaxed text-foreground/80">
                {show.overview}
              </p>
            )}

            <div className="mt-6 flex flex-wrap gap-2">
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