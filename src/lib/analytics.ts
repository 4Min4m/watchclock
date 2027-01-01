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

/** Call on every auth change so events attach to the right person. Mirrors setSentryUser.
 *  Only a real sign-out (a user was known, now none) resets PostHog to a fresh anonymous id.
 *  Supabase reports "no session" on every page load of a signed-out visitor; resetting then
 *  gave each page view a new anonymous visitor and inflated visitor counts. */
export function identifyAnalyticsUser(userId: string | null) {
  const previous = currentUserId;
  currentUserId = userId;
  if (!loaded) return;
  if (userId) {
    if (userId !== previous) posthog.identify(userId);
  } else if (previous) {
    posthog.reset();
  }
}

/**
 * Every product event the app sends, with its properties. This list IS the tracking plan: an event
 * that isn't here can't be sent (TypeScript refuses it), so this is the one place to read to know
 * what PostHog receives.
 *
 * Rules: a small set of meaningful milestones, not every click (pageviews are automatic). No
 * personal data in properties: no names, emails, titles typed by the user, or free text. Catalog
 * ids (show_id) and counts are fine. Only visitors who chose "Allow" in the analytics banner are
 * tracked at all, so treat PostHog numbers as a sample; the weekly health check has the totals.
 *
 * `source` says WHERE in the app it happened, to see which screens people actually use.
 */
export interface AnalyticsEvents {
  /** Account created. email: when the sign-up form is submitted (before the confirmation mail is
   *  clicked). google: first Google sign-in, when the account is less than 10 minutes old. */
  sign_up_completed: { method: "email" | "google" };

  /** TV Time zip (or its CSV files) uploaded and accepted (processing started). */
  import_started: { file_mb: number };
  /** Import finished. rows_failed = rows we couldn't match to a title. */
  import_completed: { status: string; watches_imported: number; rows_failed: number };
  /** Import ended in an error. stage: upload = the file was refused (wrong file, too big,
   *  session expired); processing = it failed while being imported. */
  import_failed: { stage: "upload" | "processing" };

  /** One episode marked watched (not fired when un-marking). */
  episode_watched: { source: "show_page" | "up_next" | "calendar" };
  /** "Mark N watched" on a season (show page): N episodes logged at once. */
  season_marked_watched: { episodes: number };
  /** The tick on a Browse card: every aired episode of a show logged at once. */
  show_marked_watched: { episodes: number };
  /** One movie watch logged. */
  movie_watched: { source: "movie_page" | "dashboard" | "collection" | "browse_card" | "recommendation_card" };

  /** Title added to the watchlist, or its status changed on the show page. */
  watchlist_item_added: {
    source: "show_detail" | "recommendation_card" | "browse_card" | "feed_quick_add";
    status: string;
  };
  /** Star rating given to a title. */
  rating_submitted: { show_id: number; rating: number };

  /** Started following someone (not fired when unfollowing). */
  user_followed: { source: "profile" | "suggestions" };

  /** Account deleted (Settings -> Danger zone). Sent immediately, before the sign-out. */
  account_deleted: Record<string, never>;
}

/**
 * Send one product event from the list above. Does nothing unless analytics is configured and
 * the visitor allowed it. `now: true` sends it at once instead of in the next batch: use it right
 * before the page goes away (sign-out, hard redirect), or the event may be lost.
 */
export function track<E extends keyof AnalyticsEvents>(
  event: E,
  props: AnalyticsEvents[E],
  opts: { now?: boolean } = {},
) {
  if (!loaded) return;
  posthog.capture(
    event,
    props,
    opts.now ? { transport: "sendBeacon", send_instantly: true } : undefined,
  );
}
