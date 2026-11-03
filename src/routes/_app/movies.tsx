import { createFileRoute, redirect } from "@tanstack/react-router";

/* Legacy /movies ("My Movies") — superseded by the Library's movie mode, which
   has the same collection, status changes and watch logging. Kept as a
   redirect so old bookmarks still land somewhere useful. The page was always
   movies-only, so it lands in movie mode regardless of any ?mode it carried. */
export const Route = createFileRoute("/_app/movies")({
  beforeLoad: () => {
    throw redirect({ to: "/watchlist", search: { mode: "movie" }, replace: true });
  },
});
