const SITE_NAME = "WatchClock";
const DEFAULT_DESCRIPTION =
  "Track every episode, never miss a premiere. WatchClock tracks your TV shows and movies: what's up next, exact air times in your time zone, stats and friends.";
// Canonical site address: set VITE_SITE_URL in Vercel when the custom domain arrives (H5).
export const SITE_URL: string = (import.meta.env.VITE_SITE_URL || "https://watchclockapp.vercel.app").replace(/\/$/, "");

/** Absolute URL on the canonical site. */
export function siteUrl(path = "/"): string {
  return `${SITE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

/** <link rel="canonical"> for TanStack Router's head `links`. */
export function canonical(path: string) {
  return [{ rel: "canonical", href: siteUrl(path) }];
}

interface SeoInput {
  title?: string;
  description?: string;
  image?: string;
  /** Set true on pages that shouldn't be indexed (settings, import). */
  noindex?: boolean;
}

/**
 * Builds the meta array for TanStack Router's `head` option.
 *
 * We use the router's native head API rather than react-helmet: helmet mutates
 * the DOM after hydration, so crawlers that don't execute JS see an empty head.
 * `head` renders the tags server-side, which is what actually gets indexed.
 */
export function seo({ title, description, image, noindex }: SeoInput) {
  const fullTitle = title ? `${title} — ${SITE_NAME}` : `${SITE_NAME} — Your cinematic TV tracker`;
  const desc = description ?? DEFAULT_DESCRIPTION;
  const img = image ?? `${SITE_URL}/og-image.png`;

  const meta: Array<Record<string, string>> = [
    { title: fullTitle },
    { name: "description", content: desc },

    // Open Graph (Facebook, LinkedIn, Discord, iMessage previews)
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: SITE_NAME },
    { property: "og:title", content: fullTitle },
    { property: "og:description", content: desc },
    { property: "og:image", content: img },

    // Twitter/X
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: fullTitle },
    { name: "twitter:description", content: desc },
    { name: "twitter:image", content: img },
  ];

  if (noindex) {
    meta.push({ name: "robots", content: "noindex, nofollow" });
  }

  return meta;
}