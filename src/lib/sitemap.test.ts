import { test } from "node:test";
import assert from "node:assert/strict";
import { DISALLOWED_PATHS, SITEMAP_MAX_URLS, robotsTxt, sitemapXml } from "./sitemap.ts";

const BASE = "https://example.test";

test("sitemap: absolute, escaped URLs with a date-only lastmod", () => {
  const xml = sitemapXml(BASE, [{ path: "/" }, { path: "/title/1-tom-&-jerry", lastmod: "2026-11-30T10:00:00Z" }]);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.ok(xml.includes("<url><loc>https://example.test/</loc></url>"));
  assert.ok(xml.includes("<url><loc>https://example.test/title/1-tom-&amp;-jerry</loc><lastmod>2026-11-30</lastmod></url>"));
});

test("sitemap: capped at the 50,000-URL limit", () => {
  const entries = Array.from({ length: SITEMAP_MAX_URLS + 10 }, (_, i) => ({ path: `/title/${i}` }));
  assert.equal(sitemapXml(BASE, entries).match(/<url>/g)?.length, SITEMAP_MAX_URLS);
});

test("robots: blocks the signed-in app, allows public pages, links the sitemap", () => {
  const txt = robotsTxt(BASE);
  for (const p of DISALLOWED_PATHS) assert.ok(txt.includes(`\nDisallow: ${p}\n`), p);
  for (const p of ["/title/", "/u/", "/discover", "/tv-show-tracker", "/about"]) {
    assert.ok(!DISALLOWED_PATHS.some((d) => p.startsWith(d)), `${p} must stay crawlable`);
  }
  assert.ok(txt.trimEnd().endsWith("Sitemap: https://example.test/sitemap.xml"));
});
