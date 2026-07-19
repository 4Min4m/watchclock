import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Film, Check, RotateCcw, Clock, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import type { Show, WatchlistStatus, MovieCollectionItem } from "@/lib/types";
import { showSlug, WATCHLIST_STATUS_LABEL } from "@/lib/types";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_app/movies")({
  ssr: false,
  head: () => ({ meta: seo({ title: "My Movies" }) }),
  component: MoviesPage,
});

const STATUS_ORDER: WatchlistStatus[] = [
  "watching",
  "plan_to_watch",
  "on_hold",
  "completed",
  "dropped",
  "archived",
];

const PAGE_SIZE = 500;

// Same defensive pagination as the watchlist: get_movie_collection returns
// total_items on every row (count(*) over ()), and the loop cap prevents a
// server bug from ever turning this into an infinite request storm.
async function fetchMovieCollection(): Promise<MovieCollectionItem[]> {
  const all: MovieCollectionItem[] = [];
  let offset = 0;

  for (let i = 0; i < 25; i++) {
    const { data, error } = await supabase.rpc("get_movie_collection", {
      p_limit: PAGE_SIZE,
      p_offset: offset,
    });
    if (error) throw error;
    const batch = (data ?? []) as MovieCollectionItem[];
    all.push(...batch);
    const total = batch[0]?.total_items ?? all.length;
    if (batch.length < PAGE_SIZE || all.length >= total) break;
    offset += PAGE_SIZE;
  }

  return all;
}

const SEGMENTS = [
  { key: "unwatched" as const, label: "Not watched yet", hint: "In your collection, no watch logged" },
  { key: "watched" as const, label: "Watched", hint: "Logged at least once" },
];

function MoviesPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<WatchlistStatus | null>(null);

  const q = useQuery({
    // Strict boolean — `user?.id && true` is the exact shape that crashed
    // every show detail page in Phase 1.
    enabled: !!user?.id,
    queryKey: ["movie-collection", user?.id],
    queryFn: () => fetchMovieCollection(),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["movie-collection"] });
    // Profile stats read from `profiles` directly once the profile page
    // learns about movies; invalidating user-stats now is harmless prep.
    qc.invalidateQueries({ queryKey: ["user-stats"] });
  };

  const logWatch = useMutation({
    mutationFn: async (showId: number) => {
      if (!user) throw new Error("Not signed in");
      // Direct insert under RLS — no RPC needed, mirroring how episode
      // logging works. Returning the id enables precise undo.
      const { data, error } = await supabase
        .from("user_movie_watches")
        .insert({
          user_id: user.id,
          show_id: showId,
          watched_at: new Date().toISOString(),
        })
        .select("id")
        .single();
      if (error) throw error;
      return data.id as number;
    },
    onSuccess: (watchId) => {
      // Undo deletes the exact row we just created. Note: the DB trigger has
      // already flipped the watchlist status to 'completed', and undo does
      // NOT revert that — status is a shelf label the user manages, and
      // guessing what it "was" would be a second source of truth.
      toast.success("Watch logged", {
        action: {
          label: "Undo",
          onClick: () => undoWatch.mutate(watchId),
        },
      });
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const undoWatch = useMutation({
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

  const remove = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from("watchlist_items").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Removed from collection");
      invalidate();
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const setStatus = useMutation({
    mutationFn: async (args: { id: number; status: WatchlistStatus }) => {
      const { error } = await supabase
        .from("watchlist_items")
        .update({ status: args.status })
        .eq("id", args.id);
      if (error) throw error;
    },
    onSuccess: () => invalidate(),
    onError: (e) => toast.error((e as Error).message),
  });

  const items = q.data ?? [];
  const filtered = filter ? items.filter((it) => it.status === filter) : items;

  const bySegment = useMemo(() => {
    const map = {
      unwatched: [] as MovieCollectionItem[],
      watched: [] as MovieCollectionItem[],
    };
    for (const it of filtered) {
      if (it.segment && map[it.segment]) map[it.segment].push(it);
    }
    return map;
  }, [filtered]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Your collection"
        title="Movies"
        subtitle="Everything you've tracked — watched, rewatched, or saved for later."
      />

      <div className="mb-8 flex flex-wrap items-center gap-2">
        <FilterChip
          active={!filter}
          label={`All · ${items.length}`}
          onClick={() => setFilter(null)}
        />
        {STATUS_ORDER.map((s) => {
          const count = items.filter((it) => it.status === s).length;
          if (count === 0) return null;
          return (
            <FilterChip
              key={s}
              active={filter === s}
              label={`${WATCHLIST_STATUS_LABEL[s]} · ${count}`}
              onClick={() => setFilter(filter === s ? null : s)}
            />
          );
        })}
      </div>

      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card p-10 text-center">
          <Film className="mx-auto h-8 w-8 text-primary" />
          <h3 className="mt-3 text-xl font-semibold">
            {filter ? "Nothing with this status" : "No movies yet"}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Movies you track will appear here, split into watched and unwatched.
          </p>
        </div>
      ) : filter ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {filtered.map((it, i) => (
            <MovieCard
              key={it.item_id}
              item={it}
              index={i}
              busy={logWatch.isPending}
              onLogWatch={() => logWatch.mutate(it.show_id)}
              onRemove={() => remove.mutate(it.item_id)}
              onStatusChange={(status) => setStatus.mutate({ id: it.item_id, status })}
            />
          ))}
        </div>
      ) : (
        <>
          {SEGMENTS.map(({ key, label, hint }) => {
            const group = bySegment[key];
            if (!group || group.length === 0) return null;

            return (
              <section key={key} className="mb-10">
                <div className="mb-4 flex items-baseline gap-3">
                  <h2 className="text-lg font-semibold tracking-tight">{label}</h2>
                  <span className="text-xs text-muted-foreground">
                    {group.length} · {hint}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {group.map((it, i) => (
                    <MovieCard
                      key={it.item_id}
                      item={it}
                      index={i}
                      busy={logWatch.isPending}
                      onLogWatch={() => logWatch.mutate(it.show_id)}
                      onRemove={() => remove.mutate(it.item_id)}
                      onStatusChange={(status) =>
                        setStatus.mutate({ id: it.item_id, status })
                      }
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function MovieCard({
  item,
  index,
  busy,
  onLogWatch,
  onRemove,
  onStatusChange,
}: {
  item: MovieCollectionItem;
  index: number;
  busy: boolean;
  onLogWatch: () => void;
  onRemove: () => void;
  onStatusChange: (status: WatchlistStatus) => void;
}) {
  const watched = item.segment === "watched";

  return (
    <motion.div
      key={item.item_id}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.03, 0.3) }}
      className="group relative overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
    >
      {/* Detail page's movie branch is a later chunk — until then this lands
          on the TV-shaped page, which renders sparse for movies but works. */}
      <Link
        to="/shows/$slug"
        params={{
          slug: showSlug({
            id: item.show_id,
            name: item.show_name,
            poster_path: item.poster_path,
            type: "movie",
          } as Show),
        }}
      >
        <PosterImage
          path={item.poster_path}
          alt={item.show_name}
          className="aspect-[2/3] w-full"
        />
      </Link>

      <div className="p-3">
        <div className="truncate text-sm font-medium">{item.show_name}</div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <select
            value={item.status}
            onChange={(e) => onStatusChange(e.target.value as WatchlistStatus)}
            className="max-w-full cursor-pointer rounded-md border border-border bg-background/60 px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus:border-primary/40"
            aria-label={`Status for ${item.show_name}`}
          >
            {STATUS_ORDER.map((st) => (
              <option key={st} value={st}>
                {WATCHLIST_STATUS_LABEL[st]}
              </option>
            ))}
          </select>
          {item.runtime_min != null && (
            <span className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3" />
              {item.runtime_min}m
            </span>
          )}
        </div>
        <div className="mt-1.5 text-[11px] text-muted-foreground">
          {watched ? (
            <>
              {item.watch_count > 1 ? `Watched ×${item.watch_count}` : "Watched"}
              {item.last_watched_at &&
                ` · ${new Date(item.last_watched_at).toLocaleDateString()}`}
            </>
          ) : (
            <>Added {new Date(item.added_at).toLocaleDateString()}</>
          )}
        </div>
      </div>

      <div className="absolute inset-x-3 bottom-14 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100">
        <Button size="sm" className="flex-1" onClick={onLogWatch} disabled={busy}>
          {watched ? (
            <>
              <RotateCcw className="mr-1 h-3 w-3" /> Rewatch
            </>
          ) : (
            <>
              <Check className="mr-1 h-3 w-3" /> Mark watched
            </>
          )}
        </Button>
      </div>

      <button
        type="button"
        onClick={onRemove}
        className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-background/80 text-muted-foreground opacity-0 backdrop-blur transition-all hover:bg-destructive hover:text-destructive-foreground group-hover:opacity-100"
        aria-label="Remove"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </motion.div>
  );
}

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-4 py-1.5 text-xs font-medium transition-all ${
        active
          ? "border-primary/60 bg-primary/10 text-primary"
          : "border-border text-muted-foreground hover:border-primary/30 hover:text-foreground"
      }`}
    >
      {label}
    </button>
  );
}