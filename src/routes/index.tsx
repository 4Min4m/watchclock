import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Upload,
  Zap,
  CalendarDays,
  BarChart3,
  Sparkles,
  Clock,
  CheckCircle2,
} from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";

export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session) throw redirect({ to: "/dashboard" });
  },
  head: () => ({
    meta: [
      { title: "Watch'Clock — Your TV Time, Upgraded" },
      {
        name: "description",
        content:
          "Instantly migrate from TV Time. Track progress, get a personal release calendar, and enjoy zero-lag sync for every show you love.",
      },
    ],
  }),
  component: Landing,
});

const FEATURES = [
  {
    icon: Upload,
    title: "Instant Data Import",
    desc: "Drop your TV Time export and we rebuild your entire watch history in seconds — no missed episodes, no manual entry.",
  },
  {
    icon: Zap,
    title: "Lightning-Fast Tracker",
    desc: "A speed-first engine that logs episodes, updates progress and syncs across devices without the spinner-fest.",
  },
  {
    icon: CalendarDays,
    title: "Personal Release Calendar",
    desc: "See exactly what's airing tonight, this week, or next month across every show in your library.",
  },
  {
    icon: BarChart3,
    title: "Deep TMDB Analytics",
    desc: "Rich metadata, cast insights and viewing stats powered by TMDB — beautifully surfaced, never buried.",
  },
];

const STATS = [
  { value: "2,300+", label: "Shows Cataloged" },
  { value: "180K", label: "Episodes Tracked" },
  { value: "< 3s", label: "Average Import Time" },
  { value: "0-Lag", label: "Real-Time Sync" },
];

function Landing() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      {/* HERO */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0">
          <div
            className="absolute inset-0 opacity-80"
            style={{ background: "var(--gradient-radial-amber)" }}
          />
          <div className="absolute -left-40 top-20 h-[28rem] w-[28rem] rounded-full bg-primary/20 blur-3xl" />
          <div className="absolute -right-40 top-40 h-[32rem] w-[32rem] rounded-full bg-primary/10 blur-3xl" />
          <div
            className="absolute inset-0 opacity-[0.04]"
            style={{
              backgroundImage:
                "radial-gradient(circle at 1px 1px, white 1px, transparent 0)",
              backgroundSize: "28px 28px",
            }}
          />
        </div>

        <div className="relative mx-auto flex max-w-7xl flex-col items-center px-4 pb-24 pt-20 text-center md:px-8 md:pt-28">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
            className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-4 py-1.5 text-xs font-medium uppercase tracking-[0.18em] text-primary"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Built for TV Time refugees
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.05 }}
            className="max-w-4xl text-balance text-5xl font-semibold leading-[1.05] tracking-tight md:text-7xl"
          >
            Your TV Time,{" "}
            <span className="bg-gradient-to-r from-primary via-primary to-[oklch(0.82_0.13_82)] bg-clip-text text-transparent">
              Upgraded.
            </span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.15 }}
            className="mt-6 max-w-2xl text-balance text-lg text-muted-foreground md:text-xl"
          >
            Instant migration, zero-lag tracking and a cinematic release calendar
            for every show you love. The tracker your library actually deserves.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.25 }}
            className="mt-10 flex flex-col items-center gap-3 sm:flex-row"
          >
            <Button
              asChild
              size="lg"
              className="h-14 rounded-full px-8 text-base font-semibold amber-glow"
            >
              <Link to="/login">
                Import Your History Now
                <ArrowRight className="ml-2 h-5 w-5" />
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              variant="ghost"
              className="h-14 rounded-full px-8 text-base font-medium text-muted-foreground hover:text-foreground"
            >
              <Link to="/about">See how it works</Link>
            </Button>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.4 }}
            className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted-foreground"
          >
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-primary" /> Free during beta
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-primary" /> One-click TV Time import
            </span>
            <span className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-primary" /> No ads, ever
            </span>
          </motion.div>
        </div>
      </section>

      {/* FEATURES */}
      <section className="relative mx-auto max-w-7xl px-4 py-24 md:px-8">
        <div className="mb-14 max-w-2xl">
          <div className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">
            Why Watch'Clock
          </div>
          <h2 className="mt-3 text-4xl font-semibold tracking-tight md:text-5xl">
            Everything TV Time promised. Actually delivered.
          </h2>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((f, i) => (
            <motion.div
              key={f.title}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.5, delay: i * 0.06 }}
              className="group relative overflow-hidden rounded-2xl border border-border/60 bg-[var(--surface)] p-6 transition-all hover:border-primary/40 hover:bg-[var(--surface-elevated)]"
            >
              <div className="absolute inset-x-0 -top-px h-px bg-gradient-to-r from-transparent via-primary/40 to-transparent opacity-0 transition-opacity group-hover:opacity-100" />
              <div className="mb-5 grid h-11 w-11 place-items-center rounded-xl bg-primary/15 text-primary">
                <f.icon className="h-5 w-5" />
              </div>
              <h3 className="text-lg font-semibold tracking-tight">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {f.desc}
              </p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* STATS */}
      <section className="relative mx-auto max-w-7xl px-4 pb-24 md:px-8">
        <div className="relative overflow-hidden rounded-3xl border border-primary/20 bg-gradient-to-br from-[var(--surface-elevated)] via-[var(--surface)] to-background p-10 md:p-14">
          <div
            className="pointer-events-none absolute inset-0 opacity-60"
            style={{ background: "var(--gradient-radial-amber)" }}
          />
          <div className="relative grid gap-8 md:grid-cols-4">
            {STATS.map((s, i) => (
              <motion.div
                key={s.label}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: i * 0.08 }}
                className="text-center md:text-left"
              >
                <div className="bg-gradient-to-b from-primary to-[oklch(0.72_0.14_65)] bg-clip-text text-5xl font-semibold tracking-tight text-transparent md:text-6xl">
                  {s.value}
                </div>
                <div className="mt-2 text-sm uppercase tracking-[0.16em] text-muted-foreground">
                  {s.label}
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="relative mx-auto max-w-4xl px-4 pb-32 text-center md:px-8">
        <Clock className="mx-auto mb-6 h-10 w-10 text-primary" />
        <h2 className="text-balance text-4xl font-semibold tracking-tight md:text-5xl">
          Stop losing track. Start watching smarter.
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
          Your entire TV Time library, migrated in one click — with a UI that
          finally matches the shows you love.
        </p>
        <Button
          asChild
          size="lg"
          className="mt-8 h-14 rounded-full px-8 text-base font-semibold amber-glow"
        >
          <Link to="/login">
            Get Started Free
            <ArrowRight className="ml-2 h-5 w-5" />
          </Link>
        </Button>
      </section>

      <SiteFooter />
    </div>
  );
}
