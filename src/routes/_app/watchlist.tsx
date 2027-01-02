import { createFileRoute, Link, getRouteApi } from "@tanstack/react-router";
import type { SearchSchemaInput } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Check, ChevronDown, LayoutGrid, List as ListIcon, MoreHorizontal, RotateCcw,
} from "lucide-react";
import { LoadError } from "@/components/errors/LoadError";
import { loadFailed } from "@/lib/load-error";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import type {
  Show, WatchlistStatus, WatchlistOverviewItem, MovieCollectionItem,
} from "@/lib/types";
import { showSlug, WATCHLIST_STATUS_LABEL } from "@/lib/types";
import { fetchMovieCollection } from "@/lib/movieCollection";
import { toast } from "sonner";
import { seo } from "@/lib/seo";
import { ModeToggle } from "@/components/layout/ModeToggle";
import { track } from "@/lib/analytics";

const appRoute = getRouteApi("/_app");

/* ── Search params: the Library's own view state lives in the URL so views are
   linkable. TV/Movies comes from the app-wide ?mode (the header toggle), not a
   separate param. `filter` accepts both the TV and movie value sets. ──────── */
type LibFilter =
  | "all" | "watching" | "not_started" | "caught_up" | "dropped"
  | "watched" | "unwatched";
type LibSort = "added" | "title" | "progress";
type LibView = "list" | "grid";
type LibSearch = { filter: LibFilter; sort: LibSort; view: LibView };

const TV_FILTERS = new Set(["watching", "not_started", "caught_up", "dropped"]);

export const Route = createFileRoute("/_app/watchlist")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Library" }) }),
  // Input params optional (SearchSchemaInput), output fully resolved — so a
  // bare <Link to="/watchlist"> type-checks and lands on the defaults.
  // Default filter is "watching", not "all": for a 1,000+ title library "all"
  // is a wall of rows; what you're actively watching is the useful default.
  // (Movie mode has no "watching" filter and falls back to all — see
  // MovieLibrary.)
  validateSearch: (
    s: { filter?: LibFilter; sort?: LibSort; view?: LibView } & SearchSchemaInput,
  ): LibSearch => ({
    filter:
      s.filter === "all" || TV_FILTERS.has(s.filter as string) ||
      s.filter === "watched" || s.filter === "unwatched"
        ? (s.filter as LibFilter)
        : "watching",
    sort: s.sort === "title" || s.sort === "progress" ? s.sort : "added",
    view: s.view === "grid" ? "grid" : "list",
  }),
  component: LibraryPage,
});

const STATUS_ORDER: WatchlistStatus[] = [
  "watching", "plan_to_watch", "on_hold", "completed", "dropped", "archived",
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

function LibraryPage() {
  const { mode } = appRoute.useSearch();
  return mode === "movie" ? <MovieLibrary /> : <TvLibrary />;
}

/* ── Shared chrome ────────────────────────────────────────────────────── */

function PageShell({
  count, children, controls, chips,
}: {
  /** null = unknown (couldn't load) */
  count: number | null;
  children: React.ReactNode;
  controls: React.ReactNode;
  chips: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-7 md:py-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight md:text-2xl">Library</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            {count !== null && `${count.toLocaleString()} ${count === 1 ? "title" : "titles"} tracked`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {/* The watch-history timeline (and per-watch deletes) lives only on
              /history; ?mode carries over via the _app search middleware. */}
          <Link
            to="/history"
            className="rounded-full border border-border-control px-3.5 py-1.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
          >
            History
          </Link>
          <ModeToggle />
        </div>
      </div>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-2">{chips}</div>
        <div className="ml-auto flex items-center gap-2">{controls}</div>
      </div>
      {children}
    </div>
  );
}

function FilterChip({ active, label, to }: { active: boolean; label: string; to: LibSearch }) {
  return (
    <Link
      to="/watchlist"
      search={to}
      className={`rounded-full px-3.5 py-1.5 text-[12.5px] transition-colors ${
        active
          ? "bg-surface-elevated font-bold text-foreground"
          : "border border-border-control text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
    </Link>
  );
}

function SortMenu({
  value, options, base,
}: {
  value: LibSort;
  options: { key: LibSort; label: string }[];
  base: LibSearch;
}) {
  const current = options.find((o) => o.key === value)?.label ?? options[0]?.label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-8 items-center gap-1.5 rounded-lg border border-border-control px-3 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground">
        {current}
        <ChevronDown className="h-3.5 w-3.5" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map((o) => (
          <DropdownMenuItem key={o.key} asChild>
            <Link to="/watchlist" search={{ ...base, sort: o.key }}>{o.label}</Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ViewToggle({ base, view }: { base: LibSearch; view: LibView }) {
  return (
    <div className="flex items-center rounded-lg border border-border-control p-0.5">
      <Link to="/watchlist" search={{ ...base, view: "list" }}
        className={`grid h-7 w-7 place-items-center rounded-[6px] ${view === "list" ? "bg-surface-elevated text-foreground" : "text-faint-foreground"}`}
        aria-label="List view">
        <ListIcon className="h-4 w-4" />
      </Link>
      <Link to="/watchlist" search={{ ...base, view: "grid" }}
        className={`grid h-7 w-7 place-items-center rounded-[6px] ${view === "grid" ? "bg-surface-elevated text-foreground" : "text-faint-foreground"}`}
        aria-label="Grid view">
        <LayoutGrid className="h-4 w-4" />
      </Link>
    </div>
  );
}

function EmptyLibrary({ filtered }: { filtered: boolean }) {
  return (
    <div className="rounded-[14px] border border-border p-10 text-center">
      <h3 className="text-lg font-bold">{filtered ? "Nothing here" : "Nothing tracked yet"}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-[13px] text-muted-foreground">
        {filtered ? "No titles match this filter." : "Browse the catalog to start tracking, or import a saved TV Time export."}
      </p>
      <div className="mt-6 flex justify-center gap-2.5">
        {filtered ? (
          <Button asChild variant="outline">
            <Link to="/watchlist" search={{ filter: "all", sort: "added", view: "list" }}>Clear filter</Link>
          </Button>
        ) : (
          <>
            <Button asChild><Link to="/shows">Browse the catalog</Link></Button>
            <Button asChild variant="outline"><Link to="/import">Import a TV Time export</Link></Button>
          </>
        )}
      </div>
    </div>
  );
}

function ProgressBar({ pct }: { pct: number }) {
  return (
    <div className="h-[3px] w-full overflow-hidden rounded-full bg-progress-track">
      <div className="h-full rounded-full bg-progress-fill transition-[width] duration-300" style={{ width: `${pct}%` }} />
    </div>
  );
}

function ColumnHead({ cols, labels }: { cols: string; labels: string[] }) {
  return (
    <div className={`hidden ${cols} gap-4 border-b border-border pb-2 md:grid`}>
      {labels.map((l, idx) => (
        <div key={idx} className="font-mono-labels text-[10.5px] uppercase tracking-[0.10em] text-faint-foreground">{l}</div>
      ))}
    </div>
  );
}

function GridCard({
  showId, name, poster, meta, i,
}: {
  showId: number; name: string; poster: string | null; meta: string; i: number;
}) {
  const slug = showSlug({ id: showId, name } as Show);
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut", delay: Math.min(i * 0.03, 0.16) }}
    >
      <Link to="/shows/$slug" params={{ slug }} className="group block">
        <PosterImage path={poster} alt={name} className="aspect-[2/3] w-full rounded-[9px] border border-border-strong" />
        <div className="mt-2 truncate text-[13px] font-semibold">{name}</div>
        <div className="font-mono-labels text-[10.5px] text-faint-foreground">{meta}</div>
      </Link>
    </motion.div>
  );
}

function ListSkeleton() {
  return (
    <div>
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 border-b border-border-hairline py-3">
          <div className="h-[51px] w-[34px] shrink-0 rounded-[5px] bg-surface" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-44 rounded bg-surface" />
            <div className="h-3 w-24 rounded bg-surface" />
          </div>
        </div>
      ))}
    </div>
  );
}

/* ── Windowed rendering ────────────────────────────────────────────────
   The full library is still fetched (the filter-chip counts need every row),
   but only RENDER_STEP rows are rendered at a time. Rendering 1,000+ animated
   rows, each with a dropdown menu and a poster, was the expensive part — not
   the fetch. The window resets whenever mode/filter/sort/view change, tracked
   by a key rather than an effect so there's no one-frame flash of the old
   length. */
const RENDER_STEP = 50;

function useRenderWindow(resetKey: string): [number, () => void] {
  const [state, setState] = useState({ key: resetKey, n: RENDER_STEP });
  const n = state.key === resetKey ? state.n : RENDER_STEP;
  return [n, () => setState({ key: resetKey, n: n + RENDER_STEP })];
}

function LoadMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  if (shown >= total) return null;
  return (
    <div className="mt-6 flex flex-col items-center gap-2">
      <Button variant="outline" onClick={onMore}>
        Load {Math.min(RENDER_STEP, total - shown)} more
      </Button>
      <div className="font-mono-labels text-[11px] text-faint-foreground">
        Showing {shown.toLocaleString()} of {total.toLocaleString()}
      </div>
    </div>
  );
}

/* ── TV library ───────────────────────────────────────────────────────── */

function TvLibrary() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const search = Route.useSearch();
  const { filter, sort, view } = search;

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["watchlist", user?.id],
    queryFn: fetchWatchlistOverview,
  });

  const remove = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from("watchlist_items").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Removed from library");
      qc.invalidateQueries({ queryKey: ["watchlist"] });
      qc.invalidateQueries({ queryKey: ["up-next"] });
      qc.invalidateQueries({ queryKey: ["user-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const setStatus = useMutation({
    mutationFn: async (args: { id: number; status: WatchlistStatus }) => {
      const { error } = await supabase.from("watchlist_items").update({ status: args.status }).eq("id", args.id);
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
  const pct = (it: WatchlistOverviewItem) =>
    it.aired_count > 0 ? Math.round((it.watched_count / it.aired_count) * 100) : 0;

  const matches = (it: WatchlistOverviewItem, f: LibFilter) =>
    f === "watching" ? it.segment === "active"
    : f === "not_started" ? it.segment === "not_started"
    : f === "caught_up" ? it.segment === "caught_up"
    : f === "dropped" ? it.status === "dropped"
    : true;

  const counts = useMemo(() => ({
    all: items.length,
    watching: items.filter((it) => matches(it, "watching")).length,
    not_started: items.filter((it) => matches(it, "not_started")).length,
    caught_up: items.filter((it) => matches(it, "caught_up")).length,
    dropped: items.filter((it) => matches(it, "dropped")).length,
  }), [items]);

  const rows = useMemo(() => {
    const list = items.filter((it) => matches(it, filter));
    list.sort((a, b) =>
      sort === "title" ? a.show_name.localeCompare(b.show_name)
      : sort === "progress" ? pct(b) - pct(a)
      : +new Date(b.added_at) - +new Date(a.added_at));
    return list;
  }, [items, filter, sort]);

  const [limit, showMore] = useRenderWindow(`tv|${filter}|${sort}|${view}`);
  const visible = rows.slice(0, limit);

  const chip = (key: LibFilter, label: string, n: number) => (
    <FilterChip active={filter === key} label={`${label} · ${n}`} to={{ filter: key, sort, view }} />
  );

  if (loadFailed(q)) {
    return (
      <PageShell count={null} chips={null} controls={null}>
        <LoadError what="your library" error={q.error} />
      </PageShell>
    );
  }

  return (
    <PageShell
      count={items.length}
      chips={
        <>
          {chip("watching", "Watching", counts.watching)}
          {chip("all", "All", counts.all)}
          {chip("not_started", "Not started", counts.not_started)}
          {chip("caught_up", "Caught up", counts.caught_up)}
          {chip("dropped", "Dropped", counts.dropped)}
        </>
      }
      controls={
        <>
          <SortMenu value={sort} base={search} options={[
            { key: "added", label: "Recently added" },
            { key: "title", label: "Title" },
            { key: "progress", label: "Progress" },
          ]} />
          <ViewToggle base={search} view={view} />
        </>
      }
    >
      {q.isLoading ? (
        <ListSkeleton />
      ) : rows.length === 0 ? (
        <EmptyLibrary filtered={filter !== "all"} />
      ) : view === "grid" ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {visible.map((it, i) => (
            <GridCard key={it.item_id} i={i} showId={it.show_id} name={it.show_name}
              poster={it.poster_path} meta={`${it.watched_count}/${it.aired_count}`} />
          ))}
        </div>
      ) : (
        <div>
          <ColumnHead cols="grid-cols-[1fr_130px_120px_110px]" labels={["Title", "Progress", "Added", "Status"]} />
          {visible.map((it, i) => (
            <TvRow key={it.item_id} i={i} it={it} pct={pct(it)}
              onStatus={(status) => setStatus.mutate({ id: it.item_id, status })}
              onRemove={() => remove.mutate(it.item_id)} />
          ))}
        </div>
      )}
      {!q.isLoading && <LoadMore shown={visible.length} total={rows.length} onMore={showMore} />}
    </PageShell>
  );
}

function TvRow({
  it, i, pct, onStatus, onRemove,
}: {
  it: WatchlistOverviewItem; i: number; pct: number;
  onStatus: (s: WatchlistStatus) => void; onRemove: () => void;
}) {
  const slug = showSlug({ id: it.show_id, name: it.show_name, poster_path: it.poster_path, type: "tv" } as Show);
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut", delay: Math.min(i * 0.04, 0.16) }}
      className="grid grid-cols-[1fr_auto] items-center gap-4 border-b border-border-hairline py-3 md:grid-cols-[1fr_130px_120px_110px]"
    >
      <Link to="/shows/$slug" params={{ slug }} className="flex min-w-0 items-center gap-3">
        <PosterImage path={it.poster_path} alt={it.show_name} className="h-[51px] w-[34px] shrink-0 rounded-[5px]" />
        <div className="min-w-0">
          <div className="truncate text-[14.5px] font-semibold">{it.show_name}</div>
          <div className="font-mono-labels text-[11px] text-faint-foreground">TV</div>
        </div>
      </Link>

      <div className="hidden min-w-0 md:block">
        <ProgressBar pct={pct} />
        <div className="mt-1 font-mono-labels text-[10.5px] text-faint-foreground">{it.watched_count}/{it.aired_count}</div>
      </div>

      <div className="hidden text-[12.5px] text-muted-foreground md:block">
        {it.added_at ? new Date(it.added_at).toLocaleDateString() : "—"}
      </div>

      <div className="flex items-center justify-end gap-1 md:justify-start">
        <DropdownMenu>
          <DropdownMenuTrigger className="rounded-[7px] border border-border-control px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:text-foreground">
            {WATCHLIST_STATUS_LABEL[it.status]}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {STATUS_ORDER.map((st) => (
              <DropdownMenuItem key={st} onClick={() => onStatus(st)}>{WATCHLIST_STATUS_LABEL[st]}</DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={onRemove}>
              Remove from library
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </motion.div>
  );
}

/* ── Movie library ────────────────────────────────────────────────────── */

function MovieLibrary() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const search = Route.useSearch();
  const { sort, view } = search;
  const filter = search.filter === "watched" || search.filter === "unwatched" ? search.filter : "all";

  const q = useQuery({
    enabled: !!user?.id,
    queryKey: ["movie-collection", user?.id],
    queryFn: fetchMovieCollection,
  });

  const logWatch = useMutation({
    mutationFn: async (showId: number) => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("user_movie_watches").insert({
        user_id: user.id, show_id: showId, watched_at: new Date().toISOString(),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      track("movie_watched", { source: "collection" });
      toast.success("Watch logged");
      qc.invalidateQueries({ queryKey: ["movie-collection"] });
      qc.invalidateQueries({ queryKey: ["user-stats"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  const items = q.data ?? [];
  const counts = {
    all: items.length,
    unwatched: items.filter((m) => m.segment === "unwatched").length,
    watched: items.filter((m) => m.segment === "watched").length,
  };
  const rows = useMemo(() => {
    const list = items.filter((m) => (filter === "all" ? true : m.segment === filter));
    list.sort((a, b) =>
      sort === "title" ? a.show_name.localeCompare(b.show_name)
      : sort === "progress" ? b.watch_count - a.watch_count
      : +new Date(b.added_at) - +new Date(a.added_at));
    return list;
  }, [items, filter, sort]);

  const [limit, showMore] = useRenderWindow(`movie|${filter}|${sort}|${view}`);
  const visible = rows.slice(0, limit);

  // Active state uses the RESOLVED filter: the URL may still say "watching"
  // (the TV default), which movie mode shows as All.
  const chip = (key: LibFilter, label: string, n: number) => (
    <FilterChip active={filter === key} label={`${label} · ${n}`} to={{ filter: key, sort, view }} />
  );

  if (loadFailed(q)) {
    return (
      <PageShell count={null} chips={null} controls={null}>
        <LoadError what="your movies" error={q.error} />
      </PageShell>
    );
  }

  return (
    <PageShell
      count={items.length}
      chips={
        <>
          {chip("all", "All", counts.all)}
          {chip("unwatched", "Not watched", counts.unwatched)}
          {chip("watched", "Watched", counts.watched)}
        </>
      }
      controls={
        <>
          <SortMenu value={sort} base={search} options={[
            { key: "added", label: "Recently added" },
            { key: "title", label: "Title" },
            { key: "progress", label: "Times watched" },
          ]} />
          <ViewToggle base={search} view={view} />
        </>
      }
    >
      {q.isLoading ? (
        <ListSkeleton />
      ) : rows.length === 0 ? (
        <EmptyLibrary filtered={filter !== "all"} />
      ) : view === "grid" ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {visible.map((m, i) => (
            <GridCard key={m.item_id} i={i} showId={m.show_id} name={m.show_name} poster={m.poster_path}
              meta={m.watch_count > 0 ? `Seen ${m.watch_count}x` : "Not watched"} />
          ))}
        </div>
      ) : (
        <div>
          <ColumnHead cols="grid-cols-[1fr_130px_120px_110px]" labels={["Title", "Status", "Last watched", ""]} />
          {visible.map((m, i) => (
            <MovieRow key={m.item_id} i={i} m={m} onLog={() => logWatch.mutate(m.show_id)} pending={logWatch.isPending} />
          ))}
        </div>
      )}
      {!q.isLoading && <LoadMore shown={visible.length} total={rows.length} onMore={showMore} />}
    </PageShell>
  );
}

function MovieRow({
  m, i, onLog, pending,
}: {
  m: MovieCollectionItem; i: number; onLog: () => void; pending: boolean;
}) {
  const slug = showSlug({ id: m.show_id, name: m.show_name, poster_path: m.poster_path, type: "movie" } as Show);
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut", delay: Math.min(i * 0.04, 0.16) }}
      className="grid grid-cols-[1fr_auto] items-center gap-4 border-b border-border-hairline py-3 md:grid-cols-[1fr_130px_120px_110px]"
    >
      <Link to="/shows/$slug" params={{ slug }} className="flex min-w-0 items-center gap-3">
        <PosterImage path={m.poster_path} alt={m.show_name} className="h-[51px] w-[34px] shrink-0 rounded-[5px]" />
        <div className="min-w-0">
          <div className="truncate text-[14.5px] font-semibold">{m.show_name}</div>
          <div className="font-mono-labels text-[11px] text-faint-foreground">Movie</div>
        </div>
      </Link>

      <div className="hidden text-[12.5px] text-muted-foreground md:block">
        {m.segment === "watched" ? `Seen ${m.watch_count}x` : "Not watched"}
      </div>
      <div className="hidden text-[12.5px] text-muted-foreground md:block">
        {m.last_watched_at ? new Date(m.last_watched_at).toLocaleDateString() : "—"}
      </div>

      <div className="flex justify-end md:justify-start">
        <button type="button" disabled={pending} onClick={onLog}
          className="flex h-[34px] items-center gap-1.5 rounded-lg border border-primary px-3 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/10 disabled:opacity-60"
          aria-label={`Log a watch of ${m.show_name}`}>
          {m.segment === "watched" ? <RotateCcw className="h-4 w-4" /> : <Check className="h-4 w-4" />}
          <span className="hidden sm:inline">{m.segment === "watched" ? "Again" : "Watched"}</span>
        </button>
      </div>
    </motion.div>
  );
}
