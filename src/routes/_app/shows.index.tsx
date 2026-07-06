import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Search, Sparkles, Tv } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { ShowCard } from "@/components/media/ShowCard";
import { PosterImage } from "@/components/media/PosterImage";
import { Input } from "@/components/ui/input";
import { Link } from "@tanstack/react-router";
import type { Show } from "@/lib/types";
import { showSlug } from "@/lib/types";

export const Route = createFileRoute("/_app/shows/")({
  ssr: false,
  component: ShowsDirectory,
});

const SORTS = [
  { id: "name", label: "A–Z" },
  { id: "recent", label: "Newest" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

function useShows() {
  return useQuery({
    queryKey: ["shows-all"],
    queryFn: async () => {
      const { data } = await supabase
        .from("shows")
        .select("*")
        .order("name", { ascending: true })
        .limit(500);
      return (data ?? []) as Show[];
    },
  });
}

interface RecRow {
  id: number;
  reason: string;
  confidence_score: number;
  source_show_id: number;
  show: Show | Show[] | null;
}

/**
 * Personalized "For you": recommendation edges whose SOURCE is a show in the
 * user's watchlist, best confidence first, deduped by target and excluding
 * shows already in the library. Falls back to the global top edges for brand
 * new accounts. (FK hint `!show_recommendations_recommended_show_id_fkey`-style
 * disambiguation is needed because the table has two FKs to shows.)
 */
function useRecommendations(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["recommendations", userId],
    queryFn: async () => {
      const { data: wl, error: wlErr } = await supabase
        .from("watchlist_items")
        .select("show_id")
        .eq("user_id", userId!);
      if (wlErr) throw wlErr;
      const libraryIds = (wl ?? []).map((r) => r.show_id as number);

      let query = supabase
        .from("show_recommendations")
        .select("id, reason, confidence_score, source_show_id, show:shows!recommended_show_id(*)")
        .order("confidence_score", { ascending: false })
        .limit(40);
      if (libraryIds.length > 0) query = query.in("source_show_id", libraryIds);

      const { data, error } = await query;
      if (error) throw error;

      const rows = (data ?? []) as unknown as RecRow[];
      const inLibrary = new Set(libraryIds);
      const seen = new Set<number>();
      const out: RecRow[] = [];
      for (const r of rows) {
        const s = Array.isArray(r.show) ? r.show[0] : r.show;
        if (!s) continue;
        const id = Number(s.id);
        if (inLibrary.has(id) || seen.has(id)) continue;
        seen.add(id);
        out.push(r);
        if (out.length >= 12) break;
      }
      return out;
    },
  });
}

function ShowsDirectory() {
  const { user } = useAuth();
  const shows = useShows();
  const recs = useRecommendations(user?.id);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortId>("name");
  const [genre, setGenre] = useState<string | null>(null);

  const genres = useMemo(() => {
    const set = new Set<string>();
    for (const s of shows.data ?? [])
      for (const g of s.genres ?? []) set.add(g);
    return Array.from(set).sort().slice(0, 12);
  }, [shows.data]);

  const filtered = useMemo(() => {
    let list = [...(shows.data ?? [])];
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter((s) => s.name.toLowerCase().includes(q));
    }
    if (genre) list = list.filter((s) => s.genres?.includes(genre));
    if (sort === "recent") {
      list.sort((a, b) =>
        (b.first_air_date ?? "").localeCompare(a.first_air_date ?? ""),
      );
    }
    return list;
  }, [shows.data, query, genre, sort]);

  return (
    <div className="mx-auto max-w-7xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Directory"
        title="Discover shows"
        subtitle="Explore the entire universe of stories, powered by your recommendation matrix."
      />

      <div className="mb-8 space-y-4">
        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search shows, genres, moods…"
            className="h-12 rounded-full border-border bg-card pl-11 text-base shadow-[var(--shadow-card)] focus-visible:ring-primary/40"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Chip
            active={!genre}
            onClick={() => setGenre(null)}
            label="All"
          />
          {genres.map((g) => (
            <Chip
              key={g}
              active={genre === g}
              onClick={() => setGenre(g)}
              label={g}
            />
          ))}
          <div className="ml-auto flex items-center gap-2 text-xs">
            {SORTS.map((s) => (
              <button
                type="button"
                key={s.id}
                onClick={() => setSort(s.id)}
                className={`rounded-full px-3 py-1.5 transition-colors ${
                  sort === s.id
                    ? "bg-primary text-primary-foreground"
                    : "border border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {(recs.data ?? []).length > 0 && (
        <section className="mb-14">
          <SectionHeader
            title="For you"
            subtitle="Smart recommendations"
            icon={<Sparkles className="h-4 w-4" />}
          />
          <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
            {(recs.data ?? []).map((r, i) => {
              const s = Array.isArray(r.show) ? r.show[0] : r.show;
              if (!s) return null;
              return (
                <motion.div
                  key={r.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: i * 0.03 }}
                  className="w-48 shrink-0 snap-start"
                >
                  <Link
                    to="/shows/$slug"
                    params={{ slug: showSlug(s) }}
                    className="block overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
                  >
                    <PosterImage
                      path={s.poster_path}
                      alt={s.name}
                      className="aspect-[2/3] w-full"
                    />
                    <div className="p-3">
                      <div className="truncate text-sm font-medium">{s.name}</div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-primary">
                        <Sparkles className="h-3 w-3" />
                        {(r.confidence_score * 100).toFixed(0)}% match
                      </div>
                      <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                        {r.reason}
                      </p>
                    </div>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        </section>
      )}

      <section>
        <SectionHeader
          title="All shows"
          subtitle={`${filtered.length} results`}
          icon={<Tv className="h-4 w-4" />}
        />
        {shows.isLoading ? (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : filtered.length ? (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {filtered.map((s, i) => (
              <ShowCard key={s.id} show={s} index={i} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            No shows match your filters yet.
          </div>
        )}
      </section>
    </div>
  );
}

function Chip({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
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
