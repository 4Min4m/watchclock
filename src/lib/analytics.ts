import posthog from "posthog-js";
import { getConsent, setConsent } from "@/lib/consent";

/**
 * Product analytics — separate from Sentry (which is error tracking, not
 * usage). Deliberately minimal:
 *   - autocapture off: we log specific product events, not every click
 *   - session recording off: matches the privacy stance in Sentry's replay
 *     config (mask/block everything) — just don't record at all here
 *   - anonymous visitors don't get a persistent profile; only identified
 *     (signed-in) users do, so PostHog isn't building a shadow profile of
 *     people who never made an account
 *
 * Silently no-ops without a key (e.g. a contributor's local clone) or in
 * dev, same as initSentry().
 */
function enabled(): boolean {
  return !!import.meta.env.VITE_POSTHOG_KEY && !import.meta.env.DEV;
}

/** Analytics can run at all (key configured, not dev) — decides whether to ask for consent. */
export function analyticsAvailable(): boolean {
  return enabled() && typeof window !== "undefined";
}

// Opt-in only (audit H7): nothing loads, and no cookie or storage is set by PostHog, until the
// visitor chooses "Allow" (src/lib/consent.ts). Events and identify calls before that do nothing.
let loaded = false;
let currentUserId: string | null = null;

export function initAnalytics() {
  if (!analyticsAvailable() || loaded || getConsent() !== "granted") return;
  posthog.init(import.meta.env.VITE_POSTHOG_KEY, {
    api_host: import.meta.env.VITE_POSTHOG_HOST || "https://us.i.posthog.com",
    autocapture: false,
    capture_pageview: true,
    disable_session_recording: true,
    person_profiles: "identified_only",
  });
  loaded = true;
  if (currentUserId) posthog.identify(currentUserId);
}

/** The visitor allowed analytics (banner or Settings). */
export function grantAnalytics() {
  setConsent("granted");
  if (loaded) posthog.opt_in_capturing();
  else initAnalytics();
}

/** The visitor declined, or withdrew consent: stop and clear what PostHog stored. */
export function denyAnalytics() {
  setConsent("denied");
  if (loaded) {
    posthog.opt_out_capturing();
    posthog.reset();
  }
}

/** Call on sign-in/sign-out so events after this point attach to the right
 *  person (or go back to anonymous on sign-out). Mirrors setSentryUser. */
export function identifyAnalyticsUser(userId: string | null) {
  currentUserId = userId;
  if (!loaded) return;
  if (userId) posthog.identify(userId);
  else posthog.reset();
}

/**
 * Fire a product event. Keep this to a small set of meaningful, coarse
 * milestones (signup, import completed, watchlist add, rating given) —
 * not every click or every episode watched. A handful of high-signal
 * events answers "are people activating and engaging?"; instrumenting
 * everything just burns quota and produces noise nobody reads.
 */
export function track(event: string, props?: Record<string, unknown>) {
  if (!loaded) return;
  posthog.capture(event, props);
}
