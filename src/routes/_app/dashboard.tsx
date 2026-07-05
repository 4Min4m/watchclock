import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Play, Sparkles, Upload, Tv } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/auth";
import { PosterImage } from "@/components/media/PosterImage";
import { ShowCard } from "@/components/media/ShowCard";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/layout/PageHeader";
import type { Show } from "@/lib/types";
import { showSlug } from "@/lib/types";

export const Route = createFileRoute("/_app/dashboard")({
  ssr: false,
  component: Dashboard,
});

function useUserShows(userId?: string) {
  return useQuery({
    enabled: !!userId,
    queryKey: ["user-shows", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_watch_history")
        .select("show_id, shows(*)")
        .eq("user_id", userId!)
        .order("watched_at", { ascending: false })
        .limit(60);
      if (error) return [] as Show[];
      const seen = new Set<string | number>();
      const shows: Show[] = [];
      for (const row of (data ?? []) as unknown as Array<{
        show_id: number;
        shows: Show | Show[] | null;
      }>) {
        const s = Array.isArray(row.shows) ? row.shows[0] : row.shows;
        if (s && !seen.has(s.id)) {
          seen.add(s.id);
          shows.push(s);
        }
      }
      return shows;
    },
  });
}

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Good night";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function Dashboard() {
  const { user } = useAuth();
  const shows = useUserShows(user?.id);

  return (
    <div className="mx-auto max-w-7xl px-6 py-10 md:px-10 md:py-14">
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
            {greeting()},{" "}
            <span className="text-primary">
              {user?.email?.split("@")[0] ?? "there"}
            </span>
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            Pick up where you left off, discover new stories, and keep your library in sync.
          </p>
        </div>
        <Button asChild variant="outline">
          <Link to="/shows">Browse directory</Link>
        </Button>
      </motion.header>

      <section className="mb-14">
        <SectionHeader
          title="Up next"
          subtitle="Continue watching your active shows"
          icon={<Play className="h-4 w-4" />}
        />
        {shows.isLoading ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-40 animate-pulse rounded-2xl bg-muted" />
            ))}
          </div>
        ) : shows.data && shows.data.length > 0 ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {shows.data.slice(0, 3).map((show, i) => (
              <UpNextCard key={show.id} show={show} index={i} />
            ))}
          </div>
        ) : (
          <EmptyState />
        )}
      </section>

      <section>
        <SectionHeader
          title="Your shows"
          subtitle="Everything in your library"
          icon={<Tv className="h-4 w-4" />}
        />
        {shows.data && shows.data.length > 0 ? (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {shows.data.map((show, i) => (
              <ShowCard key={show.id} show={show} index={i} />
            ))}
          </div>
        ) : shows.isLoading ? (
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-muted" />
            ))}
          </div>
        ) : null}
      </section>
    </div>
  );
}

function UpNextCard({ show, index }: { show: Show; index: number }) {
  const progress = 20 + ((Number(show.id) * 37) % 70);
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.05 }}
    >
      <Link
        to="/shows/$slug"
        params={{ slug: showSlug(show) }}
        className="group relative flex overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-card)] transition-all hover:border-primary/40 hover:bg-[color:var(--surface-elevated)]"
      >
        <PosterImage
          path={show.poster_path}
          alt={show.name}
          className="aspect-[2/3] h-40 w-28 shrink-0"
        />
        <div className="flex min-w-0 flex-1 flex-col justify-between p-4">
          <div className="min-w-0">
            <div className="truncate text-base font-semibold">{show.name}</div>
            <div className="mt-1 text-xs text-muted-foreground">
              Next episode ready
            </div>
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
              <span>Season progress</span>
              <span className="text-primary">{progress}%</span>
            </div>
            <Progress value={progress} className="h-1.5" />
            <Button size="sm" className="mt-3 w-full">
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Continue watching
            </Button>
          </div>
        </div>
      </Link>
    </motion.div>
  );
}

function EmptyState() {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4 }}
      className="relative overflow-hidden rounded-3xl border border-border bg-card p-10 text-center"
    >
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{ background: "var(--gradient-radial-amber)" }}
      />
      <div className="relative">
        <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-primary/15 text-primary">
          <Sparkles className="h-6 w-6" />
        </div>
        <h3 className="text-xl font-semibold">Your library is empty</h3>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">
          Start by importing your TV Time backup, or browse the directory to add your first show.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link to="/import">
              <Upload className="mr-1.5 h-4 w-4" />
              Import from TV Time
            </Link>
          </Button>
          <Button variant="outline" asChild>
            <Link to="/shows">Browse shows</Link>
          </Button>
        </div>
      </div>
    </motion.div>
  );
}