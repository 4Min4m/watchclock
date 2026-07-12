import { createClient } from "npm:@supabase/supabase-js@2";

const TMDB_KEY = Deno.env.get("TMDB_API_KEY")!;

Deno.serve(async (req) => {
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, content-type",
  };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const auth = req.headers.get("Authorization");
    if (!auth) return new Response("Unauthorized", { status: 401, headers: cors });
    const sb = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: auth } } },
    );
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return new Response("Unauthorized", { status: 401, headers: cors });

    const q = new URL(req.url).searchParams.get("q")?.trim() ?? "";
    if (q.length < 2) {
      return new Response(JSON.stringify({ results: [] }),
        { headers: { ...cors, "Content-Type": "application/json" } });
    }

    const url = `https://api.themoviedb.org/3/search/tv?api_key=${TMDB_KEY}` +
                `&query=${encodeURIComponent(q)}&page=1`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`TMDB ${res.status}`);
    const json = await res.json();

    const tmdbIds = (json.results ?? []).slice(0, 6).map((r: any) => r.id);
    const { data: existing } = await sb.from("shows")
      .select("tmdb_id").in("tmdb_id", tmdbIds.length ? tmdbIds : [0]);
    const have = new Set((existing ?? []).map((r: any) => r.tmdb_id));

    const results = (json.results ?? [])
      .filter((r: any) => !have.has(r.id))
      .slice(0, 6)
      .map((r: any) => ({
        tmdb_id: r.id,
        name: r.name,
        year: r.first_air_date ? String(r.first_air_date).slice(0, 4) : "",
        poster_path: r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null,
      }));

    return new Response(JSON.stringify({ results }),
      { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e), results: [] }),
      { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});