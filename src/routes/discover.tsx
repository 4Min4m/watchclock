import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Compass, Sparkles } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/discover")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Discover — Watch'Clock" },
      {
        name: "description",
        content:
          "Discover what's trending, what's new and what to watch next — powered by TMDB.",
      },
    ],
  }),
  component: DiscoverPage,
});

const TILES = [
  { title: "Trending This Week", tag: "Hot" },
  { title: "Critically Acclaimed", tag: "Editor's picks" },
  { title: "New Seasons Just Dropped", tag: "Fresh" },
  { title: "Hidden Gems", tag: "Underrated" },
  { title: "Airing Tonight", tag: "Live" },
  { title: "Finales You Can't Miss", tag: "Ending soon" },
];

function DiscoverPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <section className="relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{ background: "var(--gradient-radial-amber)" }}
        />
        <div className="relative mx-auto max-w-7xl px-4 pb-10 pt-24 md:px-8 md:pt-32">
          <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-medium uppercase tracking-[0.18em] text-primary">
            <Compass className="h-3.5 w-3.5" /> Discover
          </div>
          <h1 className="mt-3 max-w-3xl text-balance text-5xl font-semibold tracking-tight md:text-6xl">
            Find your next{" "}
            <span className="text-primary">obsession</span>.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-muted-foreground">
            Curated collections, trending shows and personalized picks — updated
            daily from TMDB.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-10 md:px-8">
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {TILES.map((t, i) => (
            <motion.div
              key={t.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: i * 0.05 }}
              className="group relative h-64 overflow-hidden rounded-2xl border border-border/60 bg-gradient-to-br from-[var(--surface-elevated)] via-[var(--surface)] to-background p-6 transition-all hover:border-primary/40"
            >
              <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-primary/10 blur-3xl transition-opacity group-hover:bg-primary/20" />
              <div className="relative flex h-full flex-col justify-between">
                <div className="inline-flex w-fit items-center gap-1.5 rounded-full border border-border bg-background/60 px-3 py-1 text-[10px] font-medium uppercase tracking-widest text-muted-foreground">
                  <Sparkles className="h-3 w-3 text-primary" />
                  {t.tag}
                </div>
                <div>
                  <h3 className="text-2xl font-semibold tracking-tight">
                    {t.title}
                  </h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Coming soon — sign in to preview.
                  </p>
                </div>
              </div>
            </motion.div>
          ))}
        </div>

        <div className="mt-16 text-center">
          <Button asChild size="lg" className="h-13 rounded-full px-8 font-semibold amber-glow">
            <Link to="/login">Unlock Personalized Discovery</Link>
          </Button>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}