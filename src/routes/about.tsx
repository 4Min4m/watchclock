import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useState } from "react";
import { ChevronDown, Rocket, Layers, Gauge, HeartHandshake } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/about")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "About — Watch'Clock" },
      {
        name: "description",
        content:
          "Why we built Watch'Clock: the speed-first, cinematic alternative to lagging TV tracker apps.",
      },
    ],
  }),
  component: AboutPage,
});

const PILLARS = [
  {
    icon: Rocket,
    title: "Speed First",
    desc: "Every interaction is measured in milliseconds. No hanging spinners, no phantom taps.",
  },
  {
    icon: Layers,
    title: "Modern Stack",
    desc: "React 19, TanStack Start, Supabase and edge-native infrastructure. Built to scale.",
  },
  {
    icon: Gauge,
    title: "Real-Time Sync",
    desc: "Progress updates flow instantly across every device — the way it should have been.",
  },
  {
    icon: HeartHandshake,
    title: "For the Community",
    desc: "Made by TV lovers who lost patience waiting on stalled apps. Feedback shapes every release.",
  },
];

const FAQ = [
  {
    q: "How does the TV Time import actually work?",
    a: "Request your data export from TV Time, drop the ZIP into our importer, and we reconstruct your entire watched-episode history, watchlist and follows in seconds — mapped to TMDB metadata.",
  },
  {
    q: "Will my progress stay in sync across devices?",
    a: "Yes. Everything syncs in real time via our Supabase backend the moment you mark an episode watched.",
  },
  {
    q: "Do I need to pay for it?",
    a: "Watch'Clock is free during beta. We may introduce an optional supporter tier later, but core tracking stays free.",
  },
  {
    q: "What if I already left TV Time months ago?",
    a: "You can import from an old export, or start fresh — searching TMDB to backfill anything you remember watching.",
  },
  {
    q: "Is my data private?",
    a: "Your library belongs to you. We don't sell data, and you can export or delete everything at any time.",
  },
];

function AboutPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{ background: "var(--gradient-radial-amber)" }}
        />
        <div className="relative mx-auto max-w-4xl px-4 pb-16 pt-24 text-center md:px-8 md:pt-32">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-4 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-medium uppercase tracking-[0.18em] text-primary"
          >
            Our Story
          </motion.div>
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="text-balance text-5xl font-semibold tracking-tight md:text-6xl"
          >
            Built because your library{" "}
            <span className="text-primary">deserves better</span>.
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.2 }}
            className="mx-auto mt-6 max-w-2xl text-lg text-muted-foreground"
          >
            Watch'Clock started as a personal escape hatch from a tracker that
            stopped shipping. Today it's the fastest, most beautiful home for
            the shows you love.
          </motion.p>
        </div>
      </section>

      {/* Manifesto */}
      <section className="mx-auto max-w-3xl px-4 py-16 md:px-8">
        <div className="prose-invert space-y-6 text-lg leading-relaxed text-muted-foreground">
          <p>
            When TV Time went quiet, thousands of us kept opening the app
            waiting for progress that never came. Episodes vanished, sync broke,
            new seasons went untracked. It stopped feeling like a companion —
            and started feeling like a chore.
          </p>
          <p className="text-foreground">
            Watch'Clock is the answer. Not a clone. A rebuild — grounded in
            speed-first architecture, cinematic design and a single obsession:{" "}
            <span className="text-primary">respecting your time as a viewer</span>.
          </p>
          <p>
            We started with the migration path, because your history matters.
            Then we rebuilt the tracker, the release calendar, and the discovery
            layer from the ground up on modern infrastructure that will still be
            here in five years.
          </p>
        </div>
      </section>

      {/* Pillars */}
      <section className="mx-auto max-w-7xl px-4 py-16 md:px-8">
        <div className="mb-12">
          <div className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Our Philosophy
          </div>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight md:text-5xl">
            Four principles. Zero compromise.
          </h2>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {PILLARS.map((p, i) => (
            <motion.div
              key={p.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: i * 0.06 }}
              className="rounded-2xl border border-border/60 bg-[var(--surface)] p-6 transition-colors hover:border-primary/40"
            >
              <div className="mb-4 grid h-11 w-11 place-items-center rounded-xl bg-primary/15 text-primary">
                <p.icon className="h-5 w-5" />
              </div>
              <h3 className="text-lg font-semibold">{p.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {p.desc}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-3xl px-4 py-20 md:px-8">
        <div className="mb-10 text-center">
          <div className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            FAQ
          </div>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight md:text-5xl">
            For migrating viewers
          </h2>
        </div>
        <div className="space-y-3">
          {FAQ.map((item, i) => (
            <FaqItem key={i} q={item.q} a={item.a} />
          ))}
        </div>

        <div className="mt-16 rounded-3xl border border-primary/20 bg-gradient-to-br from-[var(--surface-elevated)] to-[var(--surface)] p-10 text-center">
          <h3 className="text-2xl font-semibold tracking-tight md:text-3xl">
            Ready to bring your library home?
          </h3>
          <p className="mx-auto mt-3 max-w-lg text-muted-foreground">
            One import. Zero data loss. A tracker that finally keeps up.
          </p>
          <Button
            asChild
            size="lg"
            className="mt-6 h-13 rounded-full px-8 font-semibold amber-glow"
          >
            <Link to="/login">Start Your Migration</Link>
          </Button>
        </div>
      </section>

      <SiteFooter />
    </div>
  );
}

function FaqItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border transition-colors",
        open
          ? "border-primary/40 bg-[var(--surface-elevated)]"
          : "border-border/60 bg-[var(--surface)] hover:border-border"
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-4 px-6 py-5 text-left"
      >
        <span className="font-medium text-foreground">{q}</span>
        <ChevronDown
          className={cn(
            "h-5 w-5 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180 text-primary"
          )}
        />
      </button>
      <motion.div
        initial={false}
        animate={{ height: open ? "auto" : 0, opacity: open ? 1 : 0 }}
        transition={{ duration: 0.25 }}
        className="overflow-hidden"
      >
        <p className="px-6 pb-6 text-sm leading-relaxed text-muted-foreground">
          {a}
        </p>
      </motion.div>
    </div>
  );
}