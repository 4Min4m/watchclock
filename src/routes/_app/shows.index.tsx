import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Globe, Search, SearchX, Sparkles, Tv, Film } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { ShowCard } from "@/components/media/ShowCard";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";
import {
  useCatalog,
  usePersonalRecommendations,
  usePopularShows,
  useNewestMovies,
  useLibraryShowIds,
} from "@/components/shows-directory/hooks";
import { RecommendationCard } from "@/components/shows-directory/RecommendationCard";
import { Chip } from "@/components/shows-directory/Controls";
import { ModeToggle } from "@/components/layout/ModeToggle";
import { useOpenSearch } from "@/components/layout/search-context";

// TV/Movies is the app-wide ?mode (validated on the _app layout). This page
// used to re-declare `mode` in its own validateSearch and render a second
// toggle — two sources of truth for one param.
const appRoute = getRouteApi("/_app");

export const Route = createFileRoute("/_app/shows/")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Browse" }) }),
  component: ShowsDirectory,
});

/** Cards rendered per step in the "All" grid (a full catalog is 1,000+). */
const GRID_STEP = 60;

const SORTS = [
  { id: "name", label: "A–Z" },
  { id: "recent", label: "Newest" },
] as const;
type SortId = (typeof SORTS)[number]["id"];

function ShowsDirectory() {
  const { user } = useAuth();
  const { mode } = appRoute.useSearch();
  const openSearch = useOpenSearch();
  const isMovies = mode === "movie";

  const catalog = useCatalog(mode);
  // Personal recs are TV-seeded (show_recommendations edges) — movie mode
  // skips the query entirely instead of firing it and discarding results.
  const recs = usePersonalRecommendations(isMovies ? undefined : user?.id);

  const library = useLibraryShowIds(user?.id);
  const inLibrary = (id: number | string) => library.data?.has(Number(id)) ?? false;
  // Recs for titles you already track don't count as recs here.
  const recRows = (recs.data ?? []).filter((r) => !inLibrary(r.rec_show_id));
  const hasRecs = !isMovies && recRows.length > 0;
  // Only fetch the TV fallback once we KNOW recs came back empty.
  const popular = usePopularShows(!isMovies && !recs.isLoading && !hasRecs);
  const newestMovies = useNewestMovies(isMovies);
  // Hold the grid until we know what to hide, so tracked titles don't flash in.
  const gridLoading = catalog.isLoading || (!!user?.id && library.isPending);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortId>("name");
  const [genre, setGenre] = useState<string | null>(null);

  // Genre vocabularies differ between catalogs ("Talk" vs "Thriller"); a
  // stale selection would filter the other mode down to zero rows.
  useEffect(() => {
    setGenre(null);
  }, [mode]);

  const genres = useMemo(() => {
    const set = new Set<string>();
    for (const s of catalog.data ?? []) for (const g of s.genres ?? []) set.add(g);
    return Array.from(set).sort().slice(0, 12);
  }, [catalog.data]);

  // Titles matching the text filter that are hidden because they're already
  // in the library — surfaced in the empty state so "no results" isn't a lie.
  const [filtered, hiddenMatches] = useMemo(() => {
    let list = [...(catalog.data ?? [])];
    let hidden = 0;
    if (query.trim()) {
      const q = query.toLowerCase();
      list = list.filter((s) => s.name.toLowerCase().includes(q));
    }
    const before = list.length;
    list = list.filter((s) => !inLibrary(s.id));
    if (query.trim()) hidden = before - list.length;
    if (genre) list = list.filter((s) => s.genres?.includes(genre));
    if (sort === "recent") {
      list.sort((a, b) =>
        (b.first_air_date ?? "").localeCompare(a.first_air_date ?? ""),
      );
    }
    return [list, hidden] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog.data, library.data, query, genre, sort]);

  const [shown, setShown] = useState({ key: "", n: GRID_STEP });
  const gridKey = `${mode}|${query}|${genre}|${sort}`;
  const limit = shown.key === gridKey ? shown.n : GRID_STEP;
  const visible = filtered.slice(0, limit);

  const popularRows = (popular.data ?? []).filter((s) => !inLibrary(s.id));
  const newestRows = (newestMovies.data ?? []).filter((s) => !inLibrary(s.id));

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Directory"
        title={isMovies ? "Discover movies" : "Discover shows"}
        subtitle={
          isMovies
            ? "Movies in the WatchClock catalog you haven't added yet."
            : "Explore the entire universe of stories, powered by your recommendation matrix."
        }
        actions={<ModeToggle />}
      />

      <div className="mb-8 space-y-4">
        <div className="relative max-w-xl">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // "Filter", not "Search" — this narrows the grid below. Global
            // search is ⌘K. Distinct labels keep the two from reading as
            // duplicate search fields.
            placeholder={isMovies ? "Filter these movies…" : "Filter these shows…"}
            className="h-12 rounded-full border-border bg-card pl-11 text-base focus-visible:ring-primary/40"
          />
        </div>
        <button
          type="button"
          onClick={() => openSearch(query.trim())}
          className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <Globe className="h-3.5 w-3.5" />
          Not in the catalog? Search TMDB and add it
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <Chip active={!genre} onClick={() => setGenre(null)} label="All" />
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

      {/* Rails: personal recs (TV) → popular fallback (TV) → newest (movies). */}
      {hasRecs ? (
        <section className="mb-14">
          <SectionHeader
            title="For you"
            subtitle="Smart recommendations"
            icon={<Sparkles className="h-4 w-4" />}
          />
          <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
            {recRows.map((rec, i) => (
              <div key={rec.rec_show_id} className="w-48 shrink-0 snap-start">
                <RecommendationCard rec={rec} index={i} />
              </div>
            ))}
          </div>
        </section>
      ) : !isMovies && popularRows.length > 0 ? (
        <section className="mb-14">
          <SectionHeader
            title="Popular on WatchClock"
            subtitle="Track a show to unlock personal picks"
            icon={<Sparkles className="h-4 w-4" />}
          />
          <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
            {popularRows.map((s, i) => (
              <div key={s.id} className="w-48 shrink-0 snap-start">
                <ShowCard show={s} index={i} />
              </div>
            ))}
          </div>
        </section>
      ) : isMovies && newestRows.length > 0 ? (
        <section className="mb-14">
          <SectionHeader
            title="New in movies"
            subtitle="Latest additions to the catalog"
            icon={<Sparkles className="h-4 w-4" />}
          />
          <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
            {newestRows.map((s, i) => (
              <div key={s.id} className="w-48 shrink-0 snap-start">
                <ShowCard show={s} index={i} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section>
        <SectionHeader
          title={isMovies ? "All movies" : "All shows"}
          subtitle="Not in your library yet"
          icon={isMovies ? <Film className="h-4 w-4" /> : <Tv className="h-4 w-4" />}
        />
        {gridLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : filtered.length ? (
          <div className="grid grid-cols-2 gap-3 sm:gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {visible.map((s, i) => (
              <ShowCard key={s.id} show={s} index={i} />
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-border bg-card p-10 text-center">
            <SearchX className="mx-auto h-8 w-8 text-primary" />
            <h3 className="mt-3 text-lg font-semibold">
              {isMovies ? "No movies match your filters" : "No shows match your filters"}
            </h3>
            <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
              {hiddenMatches > 0
                ? `${hiddenMatches} matching ${hiddenMatches === 1 ? "title is" : "titles are"} already in your Library.`
                : query.trim()
                  ? "It may not be in the WatchClock catalog yet."
                  : "Try a different genre."}
            </p>
            {query.trim() && (
              <Button className="mt-6 mr-2" onClick={() => openSearch(query.trim())}>
                <Globe className="mr-2 h-4 w-4" />
                Search TMDB for “{query.trim()}”
              </Button>
            )}
            {(query.trim() || genre) && (
              <Button
                variant="outline"
                className="mt-6"
                onClick={() => {
                  setQuery("");
                  setGenre(null);
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
        {!gridLoading && visible.length < filtered.length && (
          <div className="mt-8 flex justify-center">
            <Button
              variant="outline"
              onClick={() => setShown({ key: gridKey, n: limit + GRID_STEP })}
            >
              Load more
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
