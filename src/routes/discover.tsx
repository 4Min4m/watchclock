import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Star, Tv, Film, ArrowRight } from "lucide-react";
import { canonical, seo } from "@/lib/seo";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { useTrending } from "@/lib/trending";

export const Route = createFileRoute("/discover")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  head: () => ({
    meta: seo({
      title: "Discover",
      description:
        "The TV shows and movies everyone is watching this week. Save the ones you like to your own list.",
    }),
    links: [
      ...canonical("/discover"),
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
            The shows and movies everyone is watching this week. See something
            you like? Save it to your list.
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
            We couldn't load this week's titles. Try refreshing the page in a
            moment.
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
                  search={{ mode: "signup" }}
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

        <div className="mt-16 text-center">
          <Button asChild size="lg" className="h-13 rounded-full px-8 font-semibold">
            <Link to="/login" search={{ mode: "signup" }}>
              Start your list
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </Button>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}
