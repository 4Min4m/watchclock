import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Bookmark, Play, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader } from "@/components/layout/PageHeader";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import type { Show, WatchlistStatus } from "@/lib/types";
import { showSlug, WATCHLIST_STATUS_LABEL } from "@/lib/types";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/watchlist")({
  ssr: false,
  component: WatchlistPage,
});

interface Item {
  id: number;
  added_at: string;
  status: WatchlistStatus;
  show_id: number;
  shows: Show | Show[] | null;
}

const STATUS_ORDER: WatchlistStatus[] = [
  "watching",
  "plan_to_watch",
  "on_hold",
  "completed",
  "dropped",
  "archived",
];

/**
 * PostgREST enforces a `db-max-rows` cap on every request — on Supabase's
 * default this is 1000 rows, silently truncated (the response even ships a
 * `Content-Range: 0-999/2308` header we weren't reading). That's why our
 * 2308-item imported watchlist was appearing as 1000.
 *
 * Fix: request explicit pages with `.range(from, to)` and stitch them.
 * `count: 'exact'` gives us the true total on every response, so the loop
 * knows when to stop even if new items are added mid-fetch. Page size 800
 * stays comfortably under the cap AND keeps most users to a single request.
 */
const PAGE_SIZE = 800;

async function fetchAllWatchlistItems(userId: string): Promise<Item[]> {
  const all: Item[] = [];
  let offset = 0;

  // Hard safety fuse — we should never need more than a handful of pages.
  // Prevents an infinite loop if the count header ever gets wedged.
  for (let iteration = 0; iteration < 25; iteration++) {
    const { data, count, error } = await supabase
      .from("watchlist_items")
      .select("id, added_at, status, show_id, shows!inner(*)", { count: "exact" })
      .eq("user_id", userId)
      .eq("shows.type", "tv")
      .order("added_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);

    if (error) throw error;

    const batch = (data ?? []) as unknown as Item[];
    all.push(...batch);

    const total = count ?? all.length;
    if (batch.length < PAGE_SIZE || all.length >= total) break;
    offset += PAGE_SIZE;
  }

  return all;
}

function WatchlistPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<WatchlistStatus | null>(null);

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["watchlist", user?.id],
    queryFn: () => fetchAllWatchlistItems(user!.id),
  });

  const remove = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from("watchlist_items").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Removed from watchlist");
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["library"] });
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
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const items = q.data ?? [];
  const counts = useMemo(() => {
    const c = new Map<WatchlistStatus, number>();
    for (const it of items) c.set(it.status, (c.get(it.status) ?? 0) + 1);
    return c;
  }, [items]);
  const filtered = filter ? items.filter((it) => it.status === filter) : items;

  return (
    <div className="mx-auto max-w-7xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Saved for later"
        title="Your watchlist"
        subtitle="A curated queue of shows you're excited to start."
      />

      <div className="mb-8 flex flex-wrap items-center gap-2">
        <FilterChip
          active={!filter}
          label={`All · ${items.length}`}
          onClick={() => setFilter(null)}
        />
        {STATUS_ORDER.filter((s) => (counts.get(s) ?? 0) > 0).map((s) => (
          <FilterChip
            key={s}
            active={filter === s}
            label={`${WATCHLIST_STATUS_LABEL[s]} · ${counts.get(s)}`}
            onClick={() => setFilter(filter === s ? null : s)}
          />
        ))}
      </div>

      {q.isLoading ? (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-border bg-card p-10 text-center">
          <Bookmark className="mx-auto h-8 w-8 text-primary" />
          <h3 className="mt-3 text-xl font-semibold">
            {filter ? "Nothing with this status" : "Nothing saved yet"}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
            Add shows from the directory or a show page to see them here.
          </p>
          <Button asChild className="mt-6">
            <Link to="/shows">Browse shows</Link>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {filtered.map((it, i) => {
            const s = Array.isArray(it.shows) ? it.shows[0] : it.shows;
            if (!s) return null;
            return (
              <motion.div
                key={it.id}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: Math.min(i * 0.03, 0.3) }}
                className="group relative overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
              >
                <Link to="/shows/$slug" params={{ slug: showSlug(s) }}>
                  <PosterImage
                    path={s.poster_path}
                    alt={s.name}
                    className="aspect-[2/3] w-full"
                  />
                </Link>
                <div className="p-3">
                  <div className="truncate text-sm font-medium">{s.name}</div>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <select
                      value={it.status}
                      onChange={(e) =>
                        setStatus.mutate({
                          id: it.id,
                          status: e.target.value as WatchlistStatus,
                        })
                      }
                      className="max-w-full cursor-pointer rounded-md border border-border bg-background/60 px-1.5 py-0.5 text-[11px] text-muted-foreground outline-none transition-colors hover:text-foreground focus:border-primary/40"
                      aria-label={`Status for ${s.name}`}
                    >
                      {STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {WATCHLIST_STATUS_LABEL[st]}
                        </option>
                      ))}
                    </select>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {new Date(it.added_at).toLocaleDateString()}
                    </span>
                  </div>
                </div>
                <div className="absolute inset-x-3 bottom-16 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100">
                  <Button size="sm" className="flex-1" asChild>
                    <Link to="/shows/$slug" params={{ slug: showSlug(s) }}>
                      <Play className="mr-1 h-3 w-3" /> Start
                    </Link>
                  </Button>
                </div>
                <button
                  type="button"
                  onClick={() => remove.mutate(it.id)}
                  className="absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full bg-background/80 text-muted-foreground opacity-0 backdrop-blur transition-all hover:bg-destructive hover:text-destructive-foreground group-hover:opacity-100"
                  aria-label="Remove"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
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