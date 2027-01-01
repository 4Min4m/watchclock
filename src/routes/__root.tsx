import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { AuthProvider } from "../lib/auth";
import { siteUrl } from "../lib/seo";
import { Toaster } from "../components/ui/sonner";
import { ReportProblem } from "../components/moderation/ReportProblem";
import { AnalyticsConsentBanner } from "../components/layout/AnalyticsConsentBanner";
import { AlertTriangle, Home, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sentry } from "@/lib/sentry";

/* ----------------------------- Root Error Boundary ----------------------------- */

/**
 * Root error boundary. Catches render/layout crashes anywhere in the tree and
 * shows a recovery screen instead of a white page.
 *
 * TanStack's errorComponent does NOT auto-report to Sentry — the router
 * swallows the error once it renders this. So we capture explicitly on mount,
 * or these crashes would be invisible in telemetry.
 */
function RootErrorComponent({ error: raw }: { error: unknown }) {
  const router = useRouter();
  // The router types `error` as unknown (anything can be thrown, not just
  // Error). Normalize once so the message/stack rendering below stays safe.
  const error = raw instanceof Error ? raw : new Error(String(raw));

  useEffect(() => {
    Sentry.captureException(error, {
      tags: { boundary: "root" },
    });
    // keyed on the raw value: `error` may be a fresh wrapper each render
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raw]);

  return (
    <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div className="relative w-full max-w-md text-center">
        <div
          className="pointer-events-none absolute inset-0 -z-10 opacity-60"
          style={{ background: "transparent" }}
        />

        <div className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-2xl border border-destructive/40 bg-destructive/10 text-destructive">
          <AlertTriangle className="h-7 w-7" />
        </div>

        <h1 className="text-3xl font-semibold tracking-tight">
          Something went wrong
        </h1>
        <p className="mx-auto mt-3 max-w-sm text-sm leading-relaxed text-muted-foreground">
          The app hit an unexpected error. It's been reported automatically —
          refreshing usually gets you back on track.
        </p>

        {/* Dev only: the real message. Users never see internals. */}
        {import.meta.env.DEV && (
          <pre className="mt-6 overflow-x-auto rounded-xl border border-border bg-card p-4 text-left text-[11px] leading-relaxed text-destructive">
            {error.message}
            {error.stack ? `\n\n${error.stack.split("\n").slice(0, 6).join("\n")}` : ""}
          </pre>
        )}

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button onClick={() => router.invalidate()}>
            <RotateCw className="mr-1.5 h-4 w-4" />
            Try again
          </Button>
          <Button variant="outline" onClick={() => window.location.reload()}>
            Refresh page
          </Button>
          <Button variant="ghost" asChild>
            <Link to="/">
              <Home className="mr-1.5 h-4 w-4" />
              Go home
            </Link>
          </Button>
        </div>
        <ReportProblem>
          <Button variant="link" className="mt-4 text-muted-foreground">Report a problem</Button>
        </ReportProblem>
      </div>
    </div>
  );
}

/* ----------------------------- Root 404 Boundary ----------------------------- */

/** 404 — same aesthetic, different message. */
function RootNotFoundComponent() {
  return (
    <div className="grid min-h-screen place-items-center bg-background px-6 text-foreground">
      <div className="text-center">
        <div className="text-6xl font-semibold tracking-tight text-primary">404</div>
        <h1 className="mt-3 text-2xl font-semibold">Page not found</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
          That page doesn't exist — it may have moved, or the link is wrong.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild>
            <Link to="/">Back to home</Link>
          </Button>
          <ReportProblem>
            <Button variant="ghost">Report a problem</Button>
          </ReportProblem>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "WatchClock — TV & movie tracker" },
      { name: "description", content: "Track TV shows and movies: what's up next, a calendar with exact air times in your time zone, stats and friends. Free, no ads." },
      { name: "author", content: "WatchClock" },
      { property: "og:title", content: "WatchClock — TV & movie tracker" },
      { property: "og:description", content: "Know what's up next, when it airs in your time zone, and what your friends are watching. Free, no ads." },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "WatchClock" },
      // Pages that use seo() override these with their own.
      { property: "og:image", content: siteUrl("/og-image.png") },
      { name: "twitter:image", content: siteUrl("/og-image.png") },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "theme-color", content: "#0E0E10" },
      // iOS Safari ignores the web manifest's install prompt entirely — these
      // are what make "Add to Home Screen" open without browser chrome and
      // use a sensible title/status bar there.
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "WatchClock" },
    ],
    links: [
      // App/body type (Manrope) + numerals/codes/labels (JetBrains Mono),
      // loaded globally. The marketing display serif (Instrument Serif) is
      // loaded per-route on the four public pages only.
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap",
      },
      {
        rel: "stylesheet",
        href: appCss,
      },
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  errorComponent: RootErrorComponent,
  notFoundComponent: RootNotFoundComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
        <Outlet />
        <Toaster theme="dark" position="bottom-right" />
        <AnalyticsConsentBanner />
      </AuthProvider>
    </QueryClientProvider>
  );
}
