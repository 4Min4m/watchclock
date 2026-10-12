import { createFileRoute, Link, getRouteApi } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { StatsStrip } from "@/components/dashboard/StatsStrip";
import { TvSections } from "@/components/dashboard/TvSections";
import { MovieSections } from "@/components/dashboard/MovieSections";
import { ModeToggle } from "@/components/layout/ModeToggle";
import { useOwnProfile } from "@/components/profile/hooks";
import { seo } from "@/lib/seo";

// The mode lives on the _app layout's validated search params.
const appRoute = getRouteApi("/_app");

export const Route = createFileRoute("/_app/dashboard")({
  ssr: false,
  head: () => ({ meta: seo({ title: "Dashboard" }) }),
  component: Dashboard,
});

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Good night";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function Dashboard() {
  const { user } = useAuth();
  const { mode } = appRoute.useSearch();
  const isMovies = mode === "movie";
  const profile = useOwnProfile(user?.id);

  // While the profile row is loading, render NO name rather than the email
  // local-part: the old fallback flashed "yourname@gmail" for a frame before
  // the username arrived. The email part is only a last resort once loaded.
  const displayName = profile.isPending
    ? null
    : profile.data?.display_name?.trim() ||
      profile.data?.username?.trim() ||
      user?.email?.split("@")[0] ||
      "there";

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 md:px-10 md:py-14">
      <motion.header
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="mb-10 flex flex-wrap items-end justify-between gap-4"
      >
        <div className="min-w-0">
          <div className="text-xs uppercase tracking-[0.2em] text-muted-foreground">
            Welcome back
          </div>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight md:text-4xl">
            {greeting()}
            {displayName !== null && (
              <>
                ,{" "}
                <span className="text-primary">{displayName}</span>
              </>
            )}
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            {isMovies
              ? "Your movie collection — what's waiting, what you've seen, all in one place."
              : "Pick up where you left off and keep your library in sync."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ModeToggle />
          {/* Desktop reaches Browse from the rail; mobile has no Browse tab,
              so the shortcut stays here for small screens only. */}
          <Button asChild variant="outline" className="md:hidden">
            <Link to="/shows">Browse</Link>
          </Button>
        </div>
      </motion.header>

      <StatsStrip userId={user?.id} mode={mode} />

      {isMovies ? <MovieSections userId={user?.id} /> : <TvSections userId={user?.id} />}
    </div>
  );
}
