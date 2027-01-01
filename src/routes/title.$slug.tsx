import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { SiteFooter } from "@/components/marketing/SiteFooter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { posterUrl, backdropUrl } from "@/lib/supabase";
import { publicSupabase } from "@/lib/supabase-public";
import { canonical, seo, siteUrl } from "@/lib/seo";
import { parseShowSlug, showSlug } from "@/lib/types";

// Public, server-rendered title page (audit M9). The tracking page (/shows/$slug) needs an
// account; this one is what search engines index and what a shared link previews.

type TitleShow = {
  id: number;
  name: string;
  slug: string | null;
  type: "tv" | "movie";
  overview: string | null;
  tagline: string | null;
  first_air_date: string | null;
  status: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  genres: string[];
  networks: string[] | null;
  created_by: string[] | null;
  director: string | null;
  runtime_min: number | null;
};
type TitleSeason = { season_number: number; name: string | null; air_date: string | null; episode_count: number | null };

const SHOW_COLUMNS =
  "id,name,slug,type,overview,tagline,first_air_date,status,poster_path,backdrop_path,genres,networks,created_by,director,runtime_min";

export const Route = createFileRoute("/title/$slug")({
  loader: async ({ params }) => {
    const id = Number(parseShowSlug(params.slug).id);
    if (!Number.isSafeInteger(id) || id <= 0) throw notFound();
    const { data: show, error } = await publicSupabase.from("shows").select(SHOW_COLUMNS).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!show) throw notFound();
    let seasons: TitleSeason[] = [];
    if (show.type === "tv") {
      const { data } = await publicSupabase
        .from("seasons")
        .select("season_number,name,air_date,episode_count")
        .eq("show_id", id)
        .order("season_number", { ascending: true });
      seasons = (data ?? []) as TitleSeason[];
    }
    return { show: show as TitleShow, seasons };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: seo({ title: "Title not found", noindex: true }) };
    const { show, seasons } = loaderData;
    const year = show.first_air_date?.slice(0, 4);
    const path = `/title/${showSlug(show)}`;
    const kind = show.type === "movie" ? "movie" : "TV show";
    const description =
      (show.overview?.trim() ? truncate(show.overview.trim(), 155) : `Track ${show.name} on WatchClock.`);
    const ld: Record<string, unknown> = {
      "@context": "https://schema.org",
      "@type": show.type === "movie" ? "Movie" : "TVSeries",
      name: show.name,
      url: siteUrl(path),
      ...(show.overview ? { description: show.overview } : {}),
      ...(posterUrl(show.poster_path) ? { image: posterUrl(show.poster_path) } : {}),
      ...(show.first_air_date ? { [show.type === "movie" ? "datePublished" : "startDate"]: show.first_air_date } : {}),
      ...(show.genres.length ? { genre: show.genres } : {}),
      ...(show.director ? { director: { "@type": "Person", name: show.director } } : {}),
      ...(show.type === "tv" && seasons.length ? { numberOfSeasons: seasons.filter((s) => s.season_number > 0).length } : {}),
    };
    return {
      meta: seo({
        title: `${show.name}${year ? ` (${year})` : ""} — ${kind}`,
        description,
        image: posterUrl(show.poster_path) ?? undefined,
      }),
      links: canonical(path),
      // "<" escaped so a title or overview can never close the script tag.
      scripts: [{ type: "application/ld+json", children: JSON.stringify(ld).replace(/</g, "\\u003c") }],
    };
  },
  notFoundComponent: TitleNotFound,
  component: TitlePage,
});

function truncate(s: string, n: number) {
  return s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`;
}

function TitlePage() {
  const { show, seasons } = Route.useLoaderData();
  const { user } = useAuth();
  const slug = showSlug(show);
  const year = show.first_air_date?.slice(0, 4);
  const poster = posterUrl(show.poster_path);
  const backdrop = backdropUrl(show.backdrop_path);
  const realSeasons = seasons.filter((s) => s.season_number > 0);
  const episodes = realSeasons.reduce((n, s) => n + (s.episode_count ?? 0), 0);
  const credits = show.type === "movie" ? (show.director ? [`Directed by ${show.director}`] : [])
    : [show.created_by?.length ? `Created by ${show.created_by.join(", ")}` : null,
       show.networks?.length ? show.networks.join(", ") : null].filter((x): x is string => !!x);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <div className="relative">
        {backdrop && (
          <div
            aria-hidden
            className="absolute inset-0 -z-0 h-80 bg-cover bg-center opacity-20"
            style={{ backgroundImage: `url(${backdrop})` }}
          />
        )}
        <article className="relative mx-auto grid max-w-5xl gap-8 px-6 py-12 md:grid-cols-[220px_1fr] md:px-8 md:py-20">
          <div className="mx-auto w-44 md:w-full">
            {poster ? (
              <img src={poster} alt={`${show.name} poster`} className="aspect-[2/3] w-full rounded-lg object-cover shadow-lg" />
            ) : (
              <div className="aspect-[2/3] w-full rounded-lg bg-muted" />
            )}
          </div>
          <div>
            <div className="mb-2 text-xs uppercase tracking-[0.2em] text-muted-foreground">
              {show.type === "movie" ? "Movie" : "TV show"}
              {year ? ` · ${year}` : ""}
              {show.type === "movie" && show.runtime_min ? ` · ${show.runtime_min} min` : ""}
              {show.type === "tv" && show.status ? ` · ${show.status}` : ""}
            </div>
            <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">{show.name}</h1>
            {show.tagline && <p className="mt-2 text-lg italic text-muted-foreground">{show.tagline}</p>}
            {show.genres.length > 0 && (
              <ul className="mt-4 flex flex-wrap gap-2">
                {show.genres.map((g) => (
                  <li key={g} className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">{g}</li>
                ))}
              </ul>
            )}
            {show.overview && <p className="mt-6 max-w-2xl leading-relaxed text-foreground/85">{show.overview}</p>}
            {credits.length > 0 && <p className="mt-4 text-sm text-muted-foreground">{credits.join(" · ")}</p>}

            <div className="mt-8 flex flex-wrap items-center gap-3">
              {user ? (
                <Button asChild>
                  <Link to="/shows/$slug" params={{ slug }}>Track it in your library</Link>
                </Button>
              ) : (
                <Button asChild>
                  <Link to="/login" search={{ redirect: `/shows/${slug}`, mode: "signup" }}>Sign up free to track it</Link>
                </Button>
              )}
              {show.type === "tv" && realSeasons.length > 0 && (
                <span className="text-sm text-muted-foreground">
                  {realSeasons.length} season{realSeasons.length === 1 ? "" : "s"}
                  {episodes ? ` · ${episodes.toLocaleString("en")} episodes` : ""}
                </span>
              )}
            </div>

            {show.type === "tv" && realSeasons.length > 0 && (
              <section className="mt-12">
                <h2 className="mb-4 text-lg font-semibold tracking-tight">Seasons</h2>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {realSeasons.map((s) => (
                    <li key={s.season_number} className="flex items-center justify-between px-4 py-3 text-sm">
                      <span>{s.name || `Season ${s.season_number}`}</span>
                      <span className="text-muted-foreground">
                        {s.episode_count ? `${s.episode_count} episodes` : ""}
                        {s.air_date ? `${s.episode_count ? " · " : ""}${s.air_date.slice(0, 4)}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </article>
      </div>
      <SiteFooter />
    </div>
  );
}

function TitleNotFound() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <div className="mx-auto max-w-2xl px-6 py-24 text-center">
        <h1 className="text-3xl font-semibold tracking-tight">We couldn't find that title</h1>
        <p className="mt-3 text-muted-foreground">It may have been merged into another entry.</p>
        <Link to="/discover" className="mt-6 inline-block text-primary underline underline-offset-2">Browse what's popular</Link>
      </div>
      <SiteFooter />
    </div>
  );
}
