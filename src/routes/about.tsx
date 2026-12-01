import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useState } from "react";
import {
  ChevronDown,
  ShieldCheck,
  DatabaseZap,
  RadioTower,
  Clapperboard,
} from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/about")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  head: () => ({
    meta: [
      { title: "About — Watch'Clock" },
      {
        name: "description",
        content:
          "Why Watch'Clock exists, how the TV Time migration works, and what's actually running under the hood.",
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
  component: AboutPage,
});

const SPECS = [
  {
    icon: ShieldCheck,
    label: "Security",
    value: "Row-level security on every table",
    detail: "The browser talks to Postgres directly — there's no separate API layer that could leak your data by mistake.",
  },
  {
    icon: DatabaseZap,
    label: "Backups",
    value: "Encrypted nightly, restore verified",
    detail: "Your library is backed up automatically and encrypted before it ever leaves the database.",
  },
  {
    icon: RadioTower,
    label: "Sync",
    value: "Real-time across every device",
    detail: "Mark an episode watched on your phone, see it update on your laptop without refreshing.",
  },
  {
    icon: Clapperboard,
    label: "Catalog",
    value: "Powered by TMDB",
    detail: "Posters, air dates and episode data come from The Movie Database, and exact air times from TVmaze — not typed in by hand.",
  },
];

const FAQ = [
  {
    q: "How does the TV Time import actually work?",
    a: "Request your data export from TV Time's settings — it arrives as a .zip. Drop it into the importer here and your watched episodes, watchlist and follows are rebuilt against TMDB metadata, usually in under a minute.",
  },
  {
    q: "Will my progress stay in sync across devices?",
    a: "Yes. Every watch event writes straight to Postgres, so it's live on any device the moment it happens — no separate sync step.",
  },
  {
    q: "Do I need to pay for it?",
    a: "No. Tracking your shows and movies is free, with no ads.",
  },
  {
    q: "What if I already left TV Time months ago?",
    a: "You can still import an old export, or skip it entirely and search the catalog to add shows you remember watching.",
  },
  {
    q: "Is my data private?",
    a: "Your library is yours. It's protected by database-level access rules rather than app-level checks, backed up encrypted, and you can delete your account and everything with it at any time.",
  },
];

function AboutPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      {/* Hero */}
      <section className="relative overflow-hidden border-b border-border/40">
        <div
          className="pointer-events-none absolute inset-0 opacity-50"
          style={{ background: "transparent" }}
        />
        <div className="relative mx-auto max-w-3xl px-4 pb-16 pt-24 text-center md:px-8 md:pt-32">
          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="font-display text-balance text-5xl font-semibold tracking-tight md:text-6xl"
          >
            Built because your library deserves{" "}
            <em className="italic text-primary">better</em>.
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground"
          >
            Watch'Clock is a one-person project, built the way I'd want a
            tracker built: fast, honest about what it does with your data,
            and no longer at the mercy of an app that stopped shipping.
          </motion.p>
        </div>
      </section>

      {/* Manifesto + real spec sheet, side by side */}
      <section className="mx-auto max-w-7xl px-4 py-20 md:px-8">
        <div className="grid gap-12 lg:grid-cols-[1fr_0.9fr] lg:items-start">
          <div className="space-y-6 text-lg leading-relaxed text-muted-foreground">
            <p>
              I kept opening TV Time waiting for progress that never came —
              episodes vanishing, sync breaking, new seasons going
              untracked. Eventually the app I was relying on to remember my
              shows became one more thing I had to double-check.
            </p>
            <p className="text-foreground">
              Watch'Clock is the rebuild I wanted: a single person's
              production-grade take on a TV and movie tracker, run on the
              same standards I'd use for infrastructure I'm paid to keep
              running.
            </p>
            <p>
              That's not a marketing line — it's the literal spec sheet on
              the right. Every claim there is something you can go check.
            </p>
            <Button asChild size="lg" className="mt-2 h-13 rounded-full px-7 font-semibold">
              <Link to="/login">Start your migration</Link>
            </Button>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-60px" }}
            transition={{ duration: 0.5 }}
            className="overflow-hidden rounded-2xl border border-border/70 bg-[var(--surface)]"
          >
            <div className="border-b border-border/60 bg-[var(--surface-elevated)] px-5 py-3 text-xs text-muted-foreground">
              Under the hood
            </div>
            <div className="divide-y divide-border/60">
              {SPECS.map((s) => (
                <div key={s.label} className="flex gap-4 p-5">
                  <div className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
                    <s.icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] text-muted-foreground">{s.label}</div>
                    <div className="font-medium">{s.value}</div>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      {s.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-3xl px-4 py-20 md:px-8">
        <h2 className="font-display text-center text-3xl font-semibold tracking-tight md:text-4xl">
          Questions from people migrating
        </h2>
        <div className="mt-10 space-y-3">
          {FAQ.map((item, i) => (
            <FaqItem key={i} q={item.q} a={item.a} />
          ))}
        </div>

        <div className="mt-16 rounded-3xl border border-border bg-surface p-10 text-center">
          <h3 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
            Ready to bring your library home?
          </h3>
          <p className="mx-auto mt-3 max-w-lg text-muted-foreground">
            One import. Zero data loss. A tracker that finally keeps up.
          </p>
          <Button
            asChild
            size="lg"
            className="mt-6 h-13 rounded-full px-8 font-semibold"
          >
            <Link to="/login">Start your migration</Link>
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
