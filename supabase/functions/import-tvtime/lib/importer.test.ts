// Run with: deno test supabase/functions/import-tvtime/lib/importer.test.ts
//
// resolveEpisodes against a stub Supabase client that behaves like production:
// seasons/episodes for a show of type 'movie' are rejected the way the DB trigger
// trg_seasons_not_movie does ("Cannot attach seasons/episodes to a movie").
import { assertEquals } from "jsr:@std/assert@1";
import type { SupabaseClient } from "@supabase/supabase-js";
import { resolveEpisodes } from "./importer.ts";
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
