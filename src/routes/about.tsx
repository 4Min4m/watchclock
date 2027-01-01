import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { useState } from "react";
import {
  ChevronDown,
  CalendarDays,
  ChartNoAxesColumn,
  MessagesSquare,
  Play,
} from "lucide-react";
import { canonical, seo } from "@/lib/seo";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/about")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  head: () => ({
    meta: seo({
      title: "About",
      description:
        "Why WatchClock exists, and what it does for people who love TV shows and movies.",
    }),
    links: [
      ...canonical("/about"),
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

const FEATURES = [
  {
    icon: Play,
    title: "Know what's next",
    text: "Every show you're in the middle of, with the episode you're on. Finish one and the next is waiting.",
  },
  {
    icon: CalendarDays,
    title: "Never miss an episode night",
    text: "A calendar of your own shows, with air times converted to where you live.",
  },
  {
    icon: MessagesSquare,
    title: "Talk about it",
    text: "React to an episode, vote for your favorite character, and see what your friends are watching.",
  },
  {
    icon: ChartNoAxesColumn,
    title: "See it add up",
    text: "Episodes, movies and hours watched, plus a shelf on your profile for your all-time favorites.",
  },
];

const FAQ = [
  {
    q: "How do I get started?",
    a: "Create an account, search for the shows you're watching and mark where you are — an episode or a whole season at a time. Up Next and the calendar follow from there.",
  },
  {
    q: "Will my progress stay in sync across devices?",
    a: "Yes. Sign in on your phone, tablet or computer and everything is there, up to date.",
  },
  {
    q: "Do I need to pay for it?",
    a: "No. Tracking your shows and movies is free, with no ads.",
  },
  {
    q: "I still have my TV Time export. Can I use it?",
    a: "Yes, it imports in one go. TV Time has shut down, so new exports can't be made, but a saved one works: the .zip, or the CSV files from it if you unzipped it. Your watched episodes, movies and followed shows are matched to our catalog.",
  },
  {
    q: "Who can see what I watch?",
    a: "Your library, full history and ratings lists are only visible to you. People who follow you see your recent activity, and your profile shows your totals and favorites. You can download your data or delete your account whenever you like.",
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
            For people who never stop at{" "}
            <em className="italic text-primary">one episode</em>.
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground"
          >
            WatchClock remembers every show and movie you watch, where you left
            off, and when the next episode airs.
          </motion.p>
        </div>
      </section>

      {/* What it does for you, and who makes it */}
      <section className="mx-auto max-w-5xl px-4 py-20 md:px-8">
        <div className="grid gap-4 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-2xl border border-border bg-surface p-6">
              <f.icon className="h-5 w-5 text-primary" aria-hidden="true" />
              <h2 className="mt-4 text-lg font-semibold">{f.title}</h2>
              <p className="mt-1.5 leading-relaxed text-muted-foreground">{f.text}</p>
            </div>
          ))}
        </div>

        <div className="mx-auto mt-20 max-w-2xl space-y-5 text-lg leading-relaxed text-muted-foreground">
          <h2 className="font-display text-3xl font-semibold tracking-tight text-foreground md:text-4xl">
            Made by someone who watches too much TV
          </h2>
          <p>
            I kept losing my place. Which season was I on? Did the new one start already? The
            trackers I used to rely on lost episodes, missed new seasons, or stopped being looked
            after.
          </p>
          <p>
            So I made the one I wanted. WatchClock is a one-person project: no ads, no clutter, and
            nothing between you and the next episode.
          </p>
          <Button asChild size="lg" className="mt-2 h-13 rounded-full px-7 font-semibold">
            <Link to="/login" search={{ mode: "signup" }}>Start tracking</Link>
          </Button>
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-3xl px-4 py-20 md:px-8">
        <h2 className="font-display text-center text-3xl font-semibold tracking-tight md:text-4xl">
          Common questions
        </h2>
        <div className="mt-10 space-y-3">
          {FAQ.map((item, i) => (
            <FaqItem key={i} q={item.q} a={item.a} />
          ))}
        </div>

        <div className="mt-16 rounded-3xl border border-border bg-surface p-10 text-center">
          <h3 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
            Ready to keep up with your shows?
          </h3>
          <p className="mx-auto mt-3 max-w-lg text-muted-foreground">
            Free, no ads, and a calendar that knows your time zone.
          </p>
          <Button
            asChild
            size="lg"
            className="mt-6 h-13 rounded-full px-8 font-semibold"
          >
            <Link to="/login" search={{ mode: "signup" }}>Sign up free</Link>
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
