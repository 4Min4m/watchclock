import * as Sentry from "@sentry/react";

/**
 * Init Sentry. Called once from the app entry, BEFORE React renders, so early
 * boot errors are captured too.
 *
 * Dev is deliberately excluded: local stack traces belong in your console, and
 * dev noise burns your (free-tier) event quota. Errors you want to see while
 * developing you'll see in the terminal anyway.
 */
export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;

  // No DSN configured (e.g. a contributor's local clone) → silently no-op
  // rather than crash the app on boot.
  if (!dsn || import.meta.env.DEV) return;

  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,

    // Performance sampling. 10% is plenty to spot slow routes without
    // blowing through the free tier on a small user base.
    tracesSampleRate: 0.1,

    // Session Replay: record only sessions that ERROR. Full-rate replay would
    // be both expensive and a privacy problem.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 1.0,

    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        // Never ship user content to Sentry. Watch history and comments are
        // personal; masking them is the difference between a debugging tool
        // and a privacy incident.
        maskAllText: true,
        blockAllMedia: true,
      }),
    ],

    // Drop noise that isn't actionable.
    ignoreErrors: [
      "ResizeObserver loop limit exceeded",
      "ResizeObserver loop completed with undelivered notifications",
      "Non-Error promise rejection captured",
      /Failed to fetch/i,           // user's network dropped, not our bug
      /NetworkError/i,
      /Load failed/i,
    ],

    beforeSend(event) {
      // Strip anything that could carry a token or personal data.
      if (event.request?.url) {
        try {
          const url = new URL(event.request.url);
          url.searchParams.delete("access_token");
          url.searchParams.delete("refresh_token");
          event.request.url = url.toString();
        } catch {
          // malformed URL — leave it alone
        }
      }
      return event;
    },
  });
}

/** Attach the signed-in user so errors are attributable. Email is NOT sent. */
export function setSentryUser(userId: string | null) {
  if (!import.meta.env.VITE_SENTRY_DSN || import.meta.env.DEV) return;
  Sentry.setUser(userId ? { id: userId } : null);
}

export { Sentry };