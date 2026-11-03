import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Globe, Search, SearchX, Sparkles, TrendingUp, Tv, Film } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { PageHeader, SectionHeader } from "@/components/layout/PageHeader";
import { ShowCard } from "@/components/media/ShowCard";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { seo } from "@/lib/seo";
import {
  BROWSE_PAGE,
  useBrowseCatalog,
  useBrowseGenres,
  usePersonalRecommendations,
  useMoviePicks,
  useTmdbTrending,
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

/** Server round-trip only after typing pauses. */
const QUERY_DEBOUNCE_MS = 250;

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

  // "For you": TV recs come from show_recommendations edges (seeded + TMDB,
  // refreshed by the recs_refresh job); movie picks from get_movie_picks.
  const tvRecs = usePersonalRecommendations(isMovies ? undefined : user?.id);
  const moviePicks = useMoviePicks(isMovies ? user?.id : undefined);
  const recs = isMovies ? moviePicks : tvRecs;
  const trending = useTmdbTrending(mode);

  const library = useLibraryShowIds(user?.id);
  const inLibrary = (id: number | string) => library.data?.has(Number(id)) ?? false;
  // Recs for titles you already track don't count as recs here.
  const recRows = (recs.data ?? []).filter((r) => !inLibrary(r.rec_show_id));
  const hasRecs = recRows.length > 0;
  const trendingRows = trending.data ?? [];
  // Fallbacks only until the weekly TMDB trending import has run.
  const needFallback = !trending.isLoading && trendingRows.length === 0;
  const popular = usePopularShows(!isMovies && needFallback);
  const newestMovies = useNewestMovies(isMovies && needFallback);

  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortId>("name");
  const [genre, setGenre] = useState<string | null>(null);

  const [debouncedQuery, setDebouncedQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query.trim()), QUERY_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  // Server-side paging: library titles are excluded by the RPC itself.
  const catalog = useBrowseCatalog({ mode, genre, sort, query: debouncedQuery });
  const genres = useBrowseGenres(mode).data ?? [];
  const gridLoading = catalog.isPending;

  // Genre vocabularies differ between catalogs ("Talk" vs "Thriller"); a
  // stale selection would filter the other mode down to zero rows.
  useEffect(() => {
    setGenre(null);
  }, [mode]);

  const pages = catalog.data?.pages;
  const visible = useMemo(() => (pages ?? []).flatMap((p) => p.rows), [pages]);
  // Titles matching the text filter that are hidden because they're already
  // in the library — surfaced in the empty state so "no results" isn't a lie.
  const hiddenMatches = pages?.[0]?.hidden_matches ?? 0;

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

      {/* Rails: "For you" (personal picks), then "Trending this week" (TMDB,
          renewed weekly) — or, until that has been imported, popular on
          WatchClock (TV) / newest in the catalog (movies). */}
      {hasRecs && (
        <Rail title="For you" subtitle="Picked from what you watch" icon={<Sparkles className="h-4 w-4" />}>
          {recRows.map((rec, i) => (
            <div key={rec.rec_show_id} className="w-48 shrink-0 snap-start">
              <RecommendationCard rec={rec} index={i} />
            </div>
          ))}
        </Rail>
      )}
      {trendingRows.length > 0 ? (
        <Rail title="Trending this week" subtitle="Across TMDB, updated weekly" icon={<TrendingUp className="h-4 w-4" />}>
          {trendingRows.map((s, i) => (
            <div key={s.id} className="w-48 shrink-0 snap-start">
              <ShowCard show={s} index={i} />
            </div>
          ))}
        </Rail>
      ) : !isMovies && popularRows.length > 0 ? (
        <Rail title="Popular on WatchClock" subtitle="What people are watching" icon={<TrendingUp className="h-4 w-4" />}>
          {popularRows.map((s, i) => (
            <div key={s.id} className="w-48 shrink-0 snap-start">
              <ShowCard show={s} index={i} />
            </div>
          ))}
        </Rail>
      ) : isMovies && newestRows.length > 0 ? (
        <Rail title="New in movies" subtitle="Latest additions to the catalog" icon={<Sparkles className="h-4 w-4" />}>
          {newestRows.map((s, i) => (
            <div key={s.id} className="w-48 shrink-0 snap-start">
              <ShowCard show={s} index={i} />
            </div>
          ))}
        </Rail>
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
        ) : catalog.isError ? (
          <div className="rounded-2xl border border-border bg-card p-10 text-center text-sm text-muted-foreground">
            Couldn't load the catalog.{" "}
            <button type="button" className="underline" onClick={() => catalog.refetch()}>
              Try again
            </button>
          </div>
        ) : visible.length ? (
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
        {!gridLoading && catalog.hasNextPage && (
          <div className="mt-8 flex justify-center">
            <Button
              variant="outline"
              disabled={catalog.isFetchingNextPage}
              onClick={() => catalog.fetchNextPage()}
            >
              {catalog.isFetchingNextPage ? "Loading…" : `Load ${BROWSE_PAGE} more`}
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}

function Rail({
  title, subtitle, icon, children,
}: {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-14">
      <SectionHeader title={title} subtitle={subtitle} icon={icon} />
      <div className="no-scrollbar -mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto px-6 md:-mx-10 md:px-10">
        {children}
      </div>
    </section>
  );
}
