// Sitemap and robots.txt bodies (audit M9). Pure functions (the caller passes the site URL) so
// node's test runner can load them without Vite.

/** Public pages that are always in the sitemap. Profiles are not listed: users haven't opted in. */
export const STATIC_PATHS = ["/", "/discover", "/tv-show-tracker", "/about", "/privacy", "/terms"] as const;

/** Signed-in app routes: nothing for crawlers there (they redirect to /login). */
export const DISALLOWED_PATHS = [
  "/dashboard", "/settings", "/import", "/history", "/watchlist", "/calendar",
  "/feed", "/admin", "/profile", "/shows", "/movies", "/auth/",
] as const;

/** One file holds at most 50,000 URLs (sitemaps.org). */
export const SITEMAP_MAX_URLS = 50_000;

export type SitemapEntry = { path: string; lastmod?: string | null };

const xmlEscape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function sitemapXml(base: string, entries: SitemapEntry[]): string {
  const urls = entries.slice(0, SITEMAP_MAX_URLS).map(({ path, lastmod }) =>
    `  <url><loc>${xmlEscape(base + path)}</loc>${lastmod ? `<lastmod>${lastmod.slice(0, 10)}</lastmod>` : ""}</url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

export function robotsTxt(base: string): string {
  return [
    "User-agent: *",
    "Allow: /",
    ...DISALLOWED_PATHS.map((p) => `Disallow: ${p}`),
    "",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}
