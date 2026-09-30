import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { PageHeader } from "@/components/layout/PageHeader";
import { seo } from "@/lib/seo";
import { TvHistory } from "@/components/history/TvHistory";
import { MovieHistory } from "@/components/history/MovieHistory";

const appRoute = getRouteApi("/_app");

export const Route = createFileRoute("/_app/history")({
  ssr: false,
  head: () => ({
    meta: seo({ title: "History", noindex: true })
  }),
  component: HistoryPage,
});

function HistoryPage() {
  const { mode } = appRoute.useSearch();
  const isMovies = mode === "movie";

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 md:px-10 md:py-14">
      <PageHeader
        eyebrow="Timeline"
        title="Watch history"
        subtitle={
          isMovies
            ? "Every movie you've logged, chronologically."
            : "Every episode you've marked as watched, chronologically."
        }
      />
      {isMovies ? <MovieHistory /> : <TvHistory />}
    </div>
  );
}
