import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Upload,
  CalendarDays,
  RefreshCw,
  Film,
  FileDown,
  FolderInput,
  Tv,
} from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { AppMockup } from "@/components/marketing/AppMockup";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";

/**
 * Runs in <head> before the landing page paints: a stored Supabase session (key
 * "sb-<project>-auth-token", with a refresh token) means "signed in", so go straight to the
 * dashboard — as before M9. An expired access token is fine: the app refreshes it, and the
 * dashboard's own guard sends a dead session to /login. No session (crawlers, visitors): no-op.
 */
const SIGNED_IN_REDIRECT = `try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(k&&/^sb-.+-auth-token$/.test(k)){var s=JSON.parse(localStorage.getItem(k)||"null");if(s&&s.refresh_token){location.replace("/dashboard");break}}}}catch(e){}`;

export const Route = createFileRoute("/")({
  // Server-rendered (audit M9): crawlers and link previews get the content, not an empty shell.
  // Signed-in users still land on the dashboard. The session lives in the browser's
  // localStorage, which the server can't see, so beforeLoad only catches client-side
  // navigation; a full page load is handled by SIGNED_IN_REDIRECT below, before first paint.
  beforeLoad: async () => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session) throw redirect({ to: "/dashboard" });
  },
  head: () => ({
    meta: [
      { title: "Watch'Clock — pick up exactly where you left off" },
      {
        name: "description",
        content:
          "Migrate your entire TV Time library in one file, then track episodes, movies and premieres with a release calendar built to keep up.",
      },
    ],
    scripts: [{ children: SIGNED_IN_REDIRECT }],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&display=swap",
      },
    ],
  }),
  component: Landing,
});

const SUPPORTING = [
  {
    icon: CalendarDays,
    title: "A calendar that knows your shows",
    desc: "Every premiere and finale from your library, laid out by week — not buried in a general TV guide.",
  },
  {
    icon: RefreshCw,
    title: "Nothing to keep in sync",
    desc: "Mark an episode watched on one device, see it everywhere else immediately.",
  },
  {
    icon: Film,
    title: "TV and movies, one library",
    desc: "Full seasons or a one-off film — tracked the same way, side by side.",
  },
];

const STEPS = [
  {
    icon: FileDown,
    title: "Export your TV Time data",
    desc: "TV Time's own settings menu lets you request a full export of your history — it lands in your inbox as a .zip.",
  },
  {
    icon: FolderInput,
    title: "Drop it into Watch'Clock",
    desc: "Upload the export and we rebuild your shows, episodes, watch history and watchlist against TMDB — no manual re-entry.",
  },
  {
    icon: Tv,
    title: "Keep watching, not managing",
    desc: "From here it's one tap per episode — the calendar and progress bars stay current on their own.",
  },
];

function Landing() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      {/* HERO — asymmetric: the product itself is the visual, not a gradient. */}
      <section className="relative overflow-hidden border-b border-border/40">        <div className="relative mx-auto grid max-w-7xl gap-12 px-4 pb-20 pt-20 md:grid-cols-[1.1fr_1fr] md:items-center md:px-8 md:pt-28">
          <div>
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="mb-6 inline-flex -rotate-2 items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
            >
              Now screening
            </motion.div>

            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.05 }}
              className="font-display max-w-xl text-balance text-5xl font-semibold leading-[1.08] tracking-tight md:text-6xl"
            >
              Pick up <em className="italic text-primary">exactly</em> where you left off.
            </motion.h1>

            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.15 }}
              className="mt-6 max-w-lg text-lg leading-relaxed text-muted-foreground"
            >
              Watch'Clock rebuilds your entire TV Time history from one export
              file, then keeps you moving — a release calendar built from your
              own shows, and nothing left to babysit.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.25 }}
              className="mt-10 flex flex-col items-start gap-3 sm:flex-row sm:items-center"
            >
              <Button
                asChild
                size="lg"
                className="h-14 rounded-full px-8 text-base font-semibold"
              >
                <Link to="/login">
                  Import your library
                  <ArrowRight className="ml-2 h-5 w-5" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="ghost"
                className="h-14 rounded-full px-6 text-base font-medium text-muted-foreground hover:text-foreground"
              >
                <Link to="/discover">See what's trending</Link>
              </Button>
            </motion.div>
          </div>

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.2 }}
          >
            <AppMockup className="mx-auto max-w-sm md:ml-auto md:mr-0" />
          </motion.div>
        </div>
      </section>

      {/* CAPABILITIES — one featured item + a supporting list, not four
          identical cards. */}
      <section className="mx-auto max-w-7xl px-4 py-24 md:px-8">
        <div className="grid gap-12 lg:grid-cols-[1fr_0.85fr]">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-60px" }}
            transition={{ duration: 0.5 }}
            className="rounded-3xl border border-border bg-surface p-8 md:p-10"
          >
            <div className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/15 text-primary">
              <Upload className="h-5 w-5" />
            </div>
            <h2 className="font-display mt-6 text-3xl font-semibold tracking-tight md:text-4xl">
              One file. Your whole library, back.
            </h2>
            <p className="mt-4 max-w-md leading-relaxed text-muted-foreground">
              Request your data export from TV Time and drop the file in —
              Watch'Clock reconstructs every show, episode, watch and
              watchlist entry against TMDB metadata. Nothing typed by hand.
            </p>
            <Link
              to="/about"
              className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
            >
              How the import works
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </motion.div>

          <div className="flex flex-col justify-center gap-8 divide-y divide-border/60">
            {SUPPORTING.map((f, i) => (
              <motion.div
                key={f.title}
                initial={{ opacity: 0, y: 12 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.45, delay: i * 0.08 }}
                className={i > 0 ? "flex gap-4 pt-8" : "flex gap-4"}
              >
                <div className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground/80">
                  <f.icon className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="font-medium">{f.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                    {f.desc}
                  </p>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS — a genuine 3-step sequence, so numbering earns its keep. */}
      <section className="border-y border-border/40 bg-[var(--surface)]/40">
        <div className="mx-auto max-w-7xl px-4 py-24 md:px-8">
          <h2 className="font-display max-w-lg text-3xl font-semibold tracking-tight md:text-4xl">
            Migrating takes three steps.
          </h2>
          <div className="mt-12 grid gap-10 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <motion.div
                key={s.title}
                initial={{ opacity: 0, y: 16 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, margin: "-40px" }}
                transition={{ duration: 0.5, delay: i * 0.1 }}
                className="relative"
              >
                <div className="font-display text-5xl font-semibold text-primary/25">
                  {String(i + 1).padStart(2, "0")}
                </div>
                <div className="mt-3 grid h-10 w-10 place-items-center rounded-xl bg-primary/15 text-primary">
                  <s.icon className="h-4.5 w-4.5" />
                </div>
                <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {s.desc}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="relative mx-auto max-w-3xl px-4 py-28 text-center md:px-8">
        <h2 className="font-display text-balance text-4xl font-semibold tracking-tight md:text-5xl">
          Your library is waiting.
        </h2>
        <p className="mx-auto mt-4 max-w-md text-muted-foreground">
          One import, and every show you've ever tracked comes with you.
        </p>
        <Button
          asChild
          size="lg"
          className="mt-8 h-14 rounded-full px-8 text-base font-semibold"
        >
          <Link to="/login">
            Get started free
            <ArrowRight className="ml-2 h-5 w-5" />
          </Link>
        </Button>
      </section>

      <SiteFooter />
    </div>
  );
}
