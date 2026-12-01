import { createFileRoute } from "@tanstack/react-router";
import { SITE_URL } from "@/lib/seo";
import { publicSupabase } from "@/lib/supabase-public";
import { showSlug } from "@/lib/types";
import { SITEMAP_MAX_URLS, STATIC_PATHS, sitemapXml, type SitemapEntry } from "@/lib/sitemap";

// /sitemap.xml (audit M9): the static pages plus every enriched title's public page.
const PAGE = 1000; // PostgREST's row cap

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const entries: SitemapEntry[] = STATIC_PATHS.map((path) => ({ path }));
        for (let from = 0; entries.length < SITEMAP_MAX_URLS; from += PAGE) {
          const { data, error } = await publicSupabase
            .from("shows")
            .select("id,name,slug,updated_at")
            .eq("needs_enrichment", false)
            .order("id", { ascending: true })
            .range(from, from + PAGE - 1);
          if (error) return new Response("sitemap unavailable", { status: 503 });
          for (const s of data ?? []) entries.push({ path: `/title/${showSlug(s)}`, lastmod: s.updated_at });
          if (!data || data.length < PAGE) break;
        }
        return new Response(sitemapXml(SITE_URL, entries), {
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=0, s-maxage=21600, stale-while-revalidate=86400",
          },
        });
      },
    },
  },
});
