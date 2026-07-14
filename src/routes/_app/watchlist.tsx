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
import type { Show, WatchlistStatus, WatchlistOverviewItem } from "@/lib/types";
import { showSlug, WATCHLIST_STATUS_LABEL } from "@/lib/types";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_app/watchlist")({
  ssr: false,
  head: () => ({ meta: seo({ title: "My Watchlist" }) }),
  component: WatchlistPage,
});

interface LegacyItem {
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

const PAGE_SIZE = 500;

async function fetchWatchlistOverview(): Promise<WatchlistOverviewItem[]> {
  const all: WatchlistOverviewItem[] = [];
  let offset = 0;
  
  for (let i = 0; i < 25; i++) {
    const { data, error } = await supabase.rpc("get_watchlist_overview", {
      p_limit: PAGE_SIZE,
      p_offset: offset,
    });
    if (error) throw error;
    const batch = (data ?? []) as WatchlistOverviewItem[];
    all.push(...batch);
    const total = batch[0]?.total_items ?? all.length;
    if (batch.length < PAGE_SIZE || all.length >= total) break;
    offset += PAGE_SIZE;
  }
  
  return all;
}

const SEGMENTS = [
  { key: "active" as const, label: "Active", hint: "Shows you're partway through" },
  { key: "not_started" as const, label: "Not started yet", hint: "On your list, zero episodes logged" },
  { key: "caught_up" as const, label: "Caught up", hint: "Every aired episode watched" },
];

function WatchlistPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState<WatchlistStatus | null>(null);

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["watchlist", user?.id],
    queryFn: () => fetchWatchlistOverview(),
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
      qc.invalidateQueries({ queryKey: ["user-stats"] });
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
      qc.invalidateQueries({ queryKey: ["user-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const items = q.data ?? [];
  const filtered = filter ? items.filter((it) => it.status === filter) : items;

  const bySegment = useMemo(() => {
    const map = { 
      active: [] as WatchlistOverviewItem[], 
      not_started: [] as WatchlistOverviewItem[], 
      caught_up: [] as WatchlistOverviewItem[] 
    };
    for (const it of filtered) {
      if (it.segment && map[it.segment]) {
        map[it.segment].push(it);
      }
    }
    return map;
  }, [filtered]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-14">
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
      ) : filter ? (
        // A status filter is active — segments are redundant (explicit statuses
        // force the caught_up segment anyway), so show a flat grid.
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
          {filtered.map((it, i) => (
            <WatchlistCard
              key={it.item_id}
              item={it}
              index={i}
              onRemove={remove.mutate}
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
                  <span className="text-xs text-muted-foreground">{group.length} · {hint}</span>
                </div>
                <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
                  {group.map((it, i) => (
                    <WatchlistCard
                      key={it.item_id}
                      item={it}
                      index={i}
                      onRemove={remove.mutate}
                      onStatusChange={(status) => setStatus.mutate({ id: it.item_id, status })}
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

function WatchlistCard({ 
  item, 
  index,
  onRemove,
  onStatusChange
}: { 
  item: WatchlistOverviewItem;
  index: number;
  onRemove: (id: number) => void;
  onStatusChange: (status: WatchlistStatus) => void;
}) {
  const progress = item.aired_count > 0 
    ? Math.round((item.watched_count / item.aired_count) * 100) 
    : 0;

  return (
    <motion.div
      key={item.item_id}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.03, 0.3) }}
      className="group relative overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
    >
      <Link to="/shows/$slug" params={{ slug: showSlug({ 
        id: item.show_id, 
        name: item.show_name,
        poster_path: item.poster_path,
        type: "tv"
      } as Show) }}>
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
          <span className="shrink-0 text-[11px] text-muted-foreground">
            {new Date(item.added_at).toLocaleDateString()}
          </span>
        </div>
        <div className="mt-1.5 text-[11px] text-muted-foreground">
          {item.watched_count}/{item.aired_count} watched
          {item.aired_count > 0 && (
            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
              <div 
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
            </div>
          )}
        </div>
      </div>
      <div className="absolute inset-x-3 bottom-16 flex gap-2 opacity-0 transition-opacity group-hover:opacity-100">
        <Button size="sm" className="flex-1" asChild>
          <Link to="/shows/$slug" params={{ slug: showSlug({ 
            id: item.show_id, 
            name: item.show_name,
            poster_path: item.poster_path,
            type: "tv"
          } as Show) }}>
            <Play className="mr-1 h-3 w-3" /> 
            {item.segment === "active" ? "Continue" : "Start"}
          </Link>
        </Button>
      </div>
      <button
        type="button"
        onClick={() => onRemove(item.item_id)}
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