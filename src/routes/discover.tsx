import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Star, Tv, Film, ArrowRight } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/discover")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  head: () => ({
    meta: [
      { title: "Discover — Watch'Clock" },
      {
        name: "description",
        content:
          "What's trending in TV and movies this week, powered by TMDB — sign in to build a personal watchlist from it.",
      },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&display=swap",
      },
    ],
  }),
  component: DiscoverPage,
});

interface TrendingItem {
  tmdb_id: number;
  type: "tv" | "movie";
  name: string;
  year: string;
  poster_path: string;
  overview: string;
  rating: number | null;
}

/** Public — no session required, since this renders for signed-out visitors. */
function useTrending() {
  return useQuery({
    queryKey: ["public-trending"],
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-trending`,
      );
      if (!res.ok) throw new Error(`${res.status}`);
      const json = await res.json();
      return (json.results ?? []) as TrendingItem[];
    },
  });
}

function DiscoverPage() {
  const trending = useTrending();
  const items = trending.data ?? [];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      <section className="relative overflow-hidden border-b border-border/40">
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{ background: "transparent" }}
        />
        <div className="relative mx-auto max-w-7xl px-4 pb-12 pt-24 md:px-8 md:pt-32">
          <h1 className="font-display max-w-2xl text-balance text-5xl font-semibold tracking-tight md:text-6xl">
            Find your next <em className="italic text-primary">obsession</em>.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-muted-foreground">
            What's trending across TV and film this week — refreshed from
            TMDB. Sign in to save anything here straight to your watchlist.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-14 md:px-8">
        {trending.isLoading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="aspect-[2/3] animate-pulse rounded-xl bg-[var(--surface)]" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-border/60 bg-[var(--surface)] p-12 text-center text-muted-foreground">
            Trending titles are taking a moment to load — try refreshing, or
            head straight to sign-in to browse the full catalog.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
            {items.map((item, i) => (
              <motion.div
                key={item.tmdb_id}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.4, delay: Math.min(i * 0.04, 0.3) }}
              >
                <Link
                  to="/login"
                  className="group block overflow-hidden rounded-xl border border-border/60 bg-[var(--surface)] transition-all hover:border-primary/40"
                >
                  <div className="relative aspect-[2/3] overflow-hidden">
                    <img
                      src={item.poster_path}
                      alt={item.name}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-background/80 px-2 py-0.5 text-[10px] font-medium backdrop-blur">
                      {item.type === "tv" ? (
                        <Tv className="h-2.5 w-2.5 text-primary" />
                      ) : (
                        <Film className="h-2.5 w-2.5 text-primary" />
                      )}
                      {item.type === "tv" ? "TV" : "Movie"}
                    </div>
                    {item.rating != null && (
                      <div className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-background/80 px-2 py-0.5 text-[10px] font-medium backdrop-blur">
                        <Star className="h-2.5 w-2.5 fill-primary text-primary" />
                        {item.rating}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5">
                    <div className="truncate text-sm font-medium">{item.name}</div>
                    <div className="text-[11px] text-muted-foreground">{item.year || "—"}</div>
                  </div>
                </Link>
              </motion.div>
            ))}
          </div>
        )}

        <p className="mt-6 text-center text-[11px] text-muted-foreground">
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </p>

        <div className="mt-16 text-center">
          <Button asChild size="lg" className="h-13 rounded-full px-8 font-semibold">
            <Link to="/login">
              Unlock personalized discovery
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
