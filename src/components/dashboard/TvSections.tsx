import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Check, Clock, Loader2, Play, Sparkles, Upload } from "lucide-react";
import { useState } from "react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/layout/PageHeader";
import { DismissibleTip } from "@/components/layout/DismissibleTip";
import type { UpNextRow } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";
import { track } from "@/lib/analytics";

const UP_NEXT_COLLAPSED = 6;
const TV_RECENT = 10;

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

export function TvSections({ userId }: { userId?: string }) {
  const upNext = useUpNext(userId, true);
  const recent = useRecentTv(userId, true);

  const [upNextExpanded, setUpNextExpanded] = useState(false);
  const upNextAll = upNext.data ?? [];
  const upNextVisible = upNextExpanded ? upNextAll : upNextAll.slice(0, UP_NEXT_COLLAPSED);

  const recentRows = (recent.data ?? []).filter((r) => r.episodes?.shows);

  if (loadFailed(upNext)) return <LoadError what="your shows" error={upNext.error} />;

  return (
    <>
      {/* Only shown once we know the library isn't empty — EmptyState below
          already has its own prominent Import CTA, so showing this too
          would be redundant for brand-new accounts. */}
      {upNextAll.length > 0 && (
        <DismissibleTip id="dashboard-import-hint" icon={<Upload className="h-4 w-4" />} className="mb-6">
          Still have your TV Time export?{" "}
          <Link to="/import" className="underline underline-offset-2 hover:text-primary">
            Import it
          </Link>{" "}
          in one go.
        </DismissibleTip>
      )}

      <section className="mb-14">
        <SectionHeader
          title="Up next"
          subtitle="Continue watching your active shows"
          icon={<Play className="h-4 w-4" />}
        />
        {upNext.isLoading ? (
          <div>
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 border-b border-border-hairline py-3.5">
                <div className="h-[66px] w-11 shrink-0 rounded-[6px] bg-surface" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-40 rounded bg-surface" />
                  <div className="h-3 w-56 rounded bg-surface" />
                </div>
              </div>
            ))}
          </div>
        ) : upNext.data && upNext.data.length > 0 ? (
          <>
            <div>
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
      track("episode_watched", { source: "up_next" });
      toast.success(`Logged ${item.show_name} ${epCode}`);
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["recent-tv"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["profile-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const aired =
    item.air_date != null
      ? formatDistanceToNow(parseISO(item.air_date), { addSuffix: true })
      : null;

  // Row is a <div>; only the poster + title link. The Watched button is a
  // sibling, not nested inside the link — no preventDefault/stopPropagation,
  // and correct keyboard/tab order.
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut", delay: Math.min(index * 0.04, 0.16) }}
      className="group -mx-3 flex items-center gap-4 rounded-xl border-b border-border-hairline px-3 py-3.5 hover:bg-surface"
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug({ id: item.show_id, name: item.show_name }) }}
        className="flex min-w-0 flex-1 items-center gap-4"
      >
        <PosterImage
          path={item.poster_path}
          alt={item.show_name}
          className="h-[66px] w-11 shrink-0 rounded-[6px]"
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-semibold">{item.show_name}</div>
          <div className="mt-0.5 truncate text-[13px] text-muted-foreground">
            <span className="font-mono-labels text-[#C9C9CF]">{epCode}</span>
            {item.episode_name ? (
              <>
                <span className="text-[#3A3A42]"> · </span>
                {item.episode_name}
              </>
            ) : null}
          </div>
          <div className="mt-2 flex max-w-[260px] items-center gap-2">
            <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-progress-track">
              <div
                className="h-full rounded-full bg-progress-fill transition-[width] duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="shrink-0 font-mono-labels text-[11px] text-faint-foreground">
              {item.watched_count}/{item.aired_count}
            </span>
          </div>
        </div>
      </Link>

      {aired && (
        <span className="hidden w-[86px] shrink-0 text-right text-[12px] text-muted-foreground sm:block">
          {aired}
        </span>
      )}

      <button
        type="button"
        disabled={markWatched.isPending}
        onClick={() => markWatched.mutate()}
        className="flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-primary px-3.5 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
        aria-label={`Mark ${item.show_name} ${epCode} watched`}
      >
        {markWatched.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Check className="h-4 w-4" />
        )}
        <span className="hidden sm:inline">Watched</span>
      </button>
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
        style={{ background: "transparent" }}
      />
      <div className="relative">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-primary">
          <Sparkles className="h-6 w-6" />
        </div>
        <h3 className="text-xl font-semibold">Your library is empty</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Add the shows you're watching and WatchClock keeps track of what's next. Still have your TV
          Time export? It imports in one go.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link to="/shows">Browse shows</Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/import">
              <Upload className="mr-1.5 h-4 w-4" />
              Import a TV Time export
            </Link>
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
