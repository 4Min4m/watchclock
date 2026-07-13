import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Search, Sparkles, Tv, Bookmark, Loader2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { ShowCard } from "@/components/media/ShowCard";
import { PosterImage } from "@/components/media/PosterImage";
import { Input } from "@/components/ui/input";
import { Link } from "@tanstack/react-router";
import type { Show } from "@/lib/types";
import { showSlug } from "@/lib/types";
import { toast } from "sonner";
import { seo } from "@/lib/seo";

export const Route = createFileRoute("/_app/shows/")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Browse Shows" }) }),
  component: ShowsDirectory,
});

const SORTS = [
  { id: "name", label: "A–Z" },
  { id: "recent", label: "Newest" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

interface PersonalRecommendation {
  rec_show_id: number;
  rec_show_name: string;
  poster_path: string | null;
  source_show_id: number;
  source_show_name: string;
  reason: string;
  confidence_score: number;
}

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

function usePersonalRecommendations(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["personal-recs", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_personal_recommendations", {
        p_limit: 12,
      });
      if (error) throw error;
      return (data ?? []) as PersonalRecommendation[];
    },
  });
}

function RecommendationCard({ rec, index }: { rec: PersonalRecommendation; index: number }) {
  const { user } = useAuth();
  const qc = useQueryClient();

  const bookmark = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const { error } = await supabase.from("watchlist_items").upsert(
        { user_id: user.id, show_id: rec.rec_show_id, status: "plan_to_watch" },
        { onConflict: "user_id,show_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`${rec.rec_show_name} added to watchlist`);
      // Dedupe is server-side, so refetching the recs makes the card
      // disappear and a new suggestion slide in — satisfying feedback loop.
      qc.invalidateQueries({ queryKey: ["personal-recs"] });
      qc.invalidateQueries({ queryKey: ["watchlist"] });
    },
    onError: (e) => toast.error((e as Error).message),
  });

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index * 0.04, 0.3) }}
      className="group relative overflow-hidden rounded-xl border border-border bg-card transition-all hover:border-primary/40"
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug({ id: rec.rec_show_id, name: rec.rec_show_name }) }}
      >
        <PosterImage
          path={rec.poster_path}
          alt={rec.rec_show_name}
          className="aspect-[2/3] w-full"
        />
      </Link>
      {/* 1-tap bookmark overlay */}
      <button
        type="button"
        onClick={() => bookmark.mutate()}
        disabled={bookmark.isPending}
        className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-background/80 text-muted-foreground opacity-0 backdrop-blur transition-all hover:bg-primary hover:text-primary-foreground group-hover:opacity-100"
        aria-label={`Add ${rec.rec_show_name} to watchlist`}
      >
        {bookmark.isPending ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Bookmark className="h-4 w-4" />
        )}
      </button>
      <div className="p-3">
        <div className="truncate text-sm font-medium">{rec.rec_show_name}</div>
        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-primary">
          <Sparkles className="h-3 w-3 shrink-0" />
          <span className="truncate">Because you liked {rec.source_show_name}</span>
        </div>
        <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
          {rec.reason}
        </p>
      </div>
    </motion.div>
  );
}

function ShowsDirectory() {
  const { user } = useAuth();
  const shows = useShows();
  const recs = usePersonalRecommendations(user?.id);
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
            {(recs.data ?? []).map((rec, i) => (
              <div key={rec.rec_show_id} className="w-48 shrink-0 snap-start">
                <RecommendationCard rec={rec} index={i} />
              </div>
            ))}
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