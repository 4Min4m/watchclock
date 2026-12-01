// Run with: deno test supabase/functions/import-tvtime/lib/importer.test.ts
//
// resolveEpisodes against a stub Supabase client that behaves like production:
// seasons/episodes for a show of type 'movie' are rejected the way the DB trigger
// trg_seasons_not_movie does ("Cannot attach seasons/episodes to a movie").
import { assertEquals } from "jsr:@std/assert@1";
import type { SupabaseClient } from "@supabase/supabase-js";
import { importTvtimeMovies, resolveEpisodes } from "./importer.ts";
import type { ParsedExport } from "./types.ts";

function stubAdmin(movieIds: Set<number>) {
  const calls: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];
  let nextId = 1;
  const admin = {
    from(table: string) {
      return {
        upsert(rows: Array<Record<string, unknown>>) {
          calls.push({ table, rows });
          return {
            select() {
              const bad = rows.find((r) => movieIds.has(r.show_id as number));
              if (bad) {
                return Promise.resolve({
                  data: null,
                  error: { message: `Cannot attach seasons/episodes to a movie (show_id=${bad.show_id})` },
                });
              }
              return Promise.resolve({ data: rows.map((r) => ({ ...r, id: nextId++ })), error: null });
            },
          };
        },
      };
    },
  } as unknown as SupabaseClient;
  return { admin, calls };
}

const watch = (tvdb: number, s: number, e: number) => ({
  showTvdbId: tvdb, showName: null, episodeTvdbId: null, seasonNumber: s, episodeNumber: e,
  watchedAt: "2024-01-01T00:00:00Z",
});

Deno.test("resolveEpisodes: episode rows for a catalog movie are skipped, not fatal", async () => {
  const parsed: ParsedExport = {
    watches: [watch(81189, 1, 1), watch(81189, 1, 2), watch(325882, 1, 1)],
    movieWatches: [],
    follows: [], ratings: [], errors: [], rowsParsed: 3, filesScanned: [],
  };
  const showIdByKey = new Map([["tvdb:81189", 10], ["tvdb:325882", 20]]);
  const { admin, calls } = stubAdmin(new Set([20]));
  const failed: string[] = [];

  const { episodeIdByKey, imported } = await resolveEpisodes(
    admin, parsed, showIdByKey, new Set([20]), (reason) => failed.push(reason),
  );

  assertEquals(imported, 2);
  assertEquals([...episodeIdByKey.keys()].sort(), ["10:1:1", "10:1:2"]);
  assertEquals(failed, ["Episode row for a title the catalog has as a movie; skipped"]);
  for (const c of calls) {
    assertEquals(c.rows.some((r) => r.show_id === 20), false, `${c.table} must not include the movie`);
  }
});

Deno.test("importTvtimeMovies: titles resolved once, every watch saved under its movie", async () => {
  const rpcCalls: unknown[] = [];
  const upserts: Array<Record<string, unknown>> = [];
  const admin = {
    rpc(name: string, args: { p_items: Array<{ key: string }> }) {
      rpcCalls.push({ name, n: args.p_items.length });
      return Promise.resolve({
        data: args.p_items.map((it, i) => ({ key: it.key, show_id: 500 + i, created: i === 0 })),
        error: null,
      });
    },
    from(_table: string) {
      return { upsert(rows: Array<Record<string, unknown>>) { upserts.push(...rows); return Promise.resolve({ error: null }); } };
    },
  } as unknown as SupabaseClient;
  const at = (d: string) => `2024-01-0${d}T20:00:00.000Z`;
  const result = await importTvtimeMovies(admin, "u1", [
    { tvtimeMovieId: "1", movieName: "Dune", watchedAt: at("1") },
    { tvtimeMovieId: "1", movieName: "Dune", watchedAt: at("2") },   // rewatch: same title
    { tvtimeMovieId: "1", movieName: "Dune", watchedAt: at("2") },   // exact duplicate row
    { tvtimeMovieId: null, movieName: "Arrival", watchedAt: at("3") },
    { tvtimeMovieId: null, movieName: "  arrival ", watchedAt: at("4") }, // same title by name
  ], () => Promise.resolve());
  assertEquals(rpcCalls, [{ name: "resolve_import_movies", n: 2 }]);
  assertEquals(result, { imported: 4, titlesCreated: 1 });
  assertEquals(upserts.map((r) => `${r.show_id}@${r.watched_at}`).sort(),
    [`500@${at("1")}`, `500@${at("2")}`, `501@${at("3")}`, `501@${at("4")}`]);
});
