import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, CalendarDays, ChartNoAxesColumn, Download, Film, ListVideo, Users } from "lucide-react";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { UpNextPreview } from "@/components/marketing/UpNextPreview";
import { Button } from "@/components/ui/button";
import { canonical, seo } from "@/lib/seo";

/**
 * For people looking for a tracker, mostly from search. Server-rendered, and no fade-in on the text:
 * it must be readable before (and without) JavaScript. Say only what the app does today.
 */
export const Route = createFileRoute("/tv-show-tracker")({
  head: () => ({
    meta: seo({
      title: "TV show and movie tracker",
      description:
        "A free tracker for TV shows and movies. See your next episode, when it airs in your time zone, and everything you've watched. No ads.",
    }),
    links: [
      ...canonical("/tv-show-tracker"),
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&display=swap",
      },
    ],
  }),
  component: TrackerPage,
});

const CHECKLIST = [
  {
    icon: ListVideo,
    q: "Does it know your exact episode?",
    a: "Not just the show, the episode. WatchClock keeps your place in every series you're watching and puts the next one at the top. Watched it? One tap, and the following episode moves up.",
  },
  {
    icon: CalendarDays,
    q: "Does it tell you when, where you live?",
    a: "\"Sunday at 9\" means little if you're eight hours away. The calendar lists new episodes of your own shows, with air times in your time zone whenever the time is known.",
  },
  {
    icon: Film,
    q: "Can your movies live there too?",
    a: "Keep a watchlist for film night, log what you've seen, and rate it. Shows and movies share one library.",
  },
  {
    icon: ChartNoAxesColumn,
    q: "Does it remember the whole story?",
    a: "Every episode and movie goes into your history, and the hours add up on your profile. Be warned: the number can be a surprise.",
  },
  {
    icon: Users,
    q: "Is it better with friends?",
    a: "Follow people to see what they're watching, and talk about an episode once you've seen it.",
  },
  {
    icon: Download,
    q: "Can you leave with your history?",
    a: "You should always be able to. Download all your data from Settings, or delete your account, whenever you like.",
  },
];

const FAQ = [
  {
    q: "Is it free?",
    a: "Yes. Tracking shows and movies is free, and there are no ads.",
  },
  {
    q: "Is there an app for my phone?",
    a: "WatchClock runs in your browser on phones, tablets and computers. Choose \"Add to Home Screen\" or \"Install\" in the browser menu and it opens like any other app. It isn't in the app stores.",
  },
  {
    q: "Can I watch shows on WatchClock?",
    a: "No. It keeps track of what you watch. You watch wherever you normally do.",
  },
  {
    q: "I'm in the middle of ten shows. Do I have to tick every episode?",
    a: "No. Mark the seasons you've finished in one go, then tick the last few episodes yourself. For a show you've seen completely, one tap in Browse does it all.",
  },
];

function TrackerPage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />

      <section className="border-b border-border/40">
        <div className="mx-auto grid max-w-7xl gap-12 px-4 pb-20 pt-14 md:grid-cols-[1.1fr_1fr] md:items-center md:px-8 md:pt-24">
          <div>
            <h1 className="font-display max-w-xl text-balance text-5xl font-semibold leading-[1.08] tracking-tight md:text-6xl">
              A TV show and movie tracker that <em className="italic text-primary">keeps your place</em>.
            </h1>
            <p className="mt-6 max-w-lg text-lg leading-relaxed text-muted-foreground">
              Five shows on the go, two on a break, and one you swear you finished. WatchClock
              remembers where you are in all of them, and tells you when the next episode airs.
            </p>
            <div className="mt-9 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
              <SignUp>Start tracking</SignUp>
              <span className="text-sm text-muted-foreground">Free, with no ads.</span>
            </div>
          </div>
          <UpNextPreview className="mx-auto w-full max-w-md md:ml-auto md:mr-0" />
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 py-20 md:px-8">
        <h2 className="font-display max-w-xl text-balance text-3xl font-semibold tracking-tight md:text-4xl">
          Six things to ask before you pick a tracker
        </h2>
        <p className="mt-4 max-w-xl leading-relaxed text-muted-foreground">
          You'll be telling it about years of watching. Here is what matters, and how WatchClock answers.
        </p>
        <div className="mt-10 grid gap-x-12 gap-y-10 sm:grid-cols-2">
          {CHECKLIST.map((c) => (
            <div key={c.q} className="flex gap-4">
              <c.icon className="mt-1 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
              <div>
                <h3 className="text-lg font-semibold">{c.q}</h3>
                <p className="mt-1.5 leading-relaxed text-muted-foreground">{c.a}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-4 md:px-8">
        <div className="rounded-3xl border border-border bg-surface p-8 md:p-10">
          <h2 className="font-display text-3xl font-semibold tracking-tight">Moving from TV Time?</h2>
          <p className="mt-4 max-w-2xl leading-relaxed text-muted-foreground">
            TV Time has shut down, but if you saved your export, your history can come with you. Create
            an account, open Import and choose the .zip, or the CSV files inside it. Your watched
            episodes, movies and followed shows are matched to our catalog. No export? Mark whole
            seasons and shows as watched, and you're caught up again quickly.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-4 py-20 md:px-8">
        <h2 className="font-display text-3xl font-semibold tracking-tight md:text-4xl">Good to know</h2>
        <dl className="mt-8 divide-y divide-border/60">
          {FAQ.map((f) => (
            <div key={f.q} className="py-5">
              <dt className="font-medium">{f.q}</dt>
              <dd className="mt-1.5 leading-relaxed text-muted-foreground">{f.a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="mx-auto max-w-3xl px-4 pb-28 text-center md:px-8">
        <h2 className="font-display text-balance text-4xl font-semibold tracking-tight md:text-5xl">
          So, where were you?
        </h2>
        <p className="mx-auto mb-8 mt-4 max-w-md text-muted-foreground">
          Add the show you're watching tonight. The rest can wait for the credits.
        </p>
        <SignUp>Sign up free</SignUp>
        <p className="mt-5 text-sm text-muted-foreground">
          Or <Link to="/discover" className="text-primary hover:underline">see what's popular this week</Link>.
        </p>
      </section>

      <SiteFooter />
    </div>
  );
}

function SignUp({ children }: { children: string }) {
  return (
    <Button asChild size="lg" className="h-14 rounded-full px-8 text-base font-semibold">
      <Link to="/login" search={{ mode: "signup" }}>
        {children}
        <ArrowRight className="ml-2 h-5 w-5" />
      </Link>
    </Button>
  );
}
