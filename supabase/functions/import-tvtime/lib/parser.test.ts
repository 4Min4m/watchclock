// Run with: deno test --allow-read supabase/functions/import-tvtime/lib/parser.test.ts
//
// These tests build a real zip archive in memory (via fflate) so the whole
// pipeline — unzip -> csv-parse -> column resolution -> classification ->
// normalization — is exercised the same way it runs in production, without
// needing an actual TV Time export file on disk.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { zipSync } from "npm:fflate@0.8.2";
import { Buffer } from "node:buffer";
import { MAX_CSV_BYTES, MAX_ZIP_ENTRIES, parseTvTimeExport } from "./parser.ts";

function makeZip(files: Record<string, string>): Buffer {
  const encoded: Record<string, Uint8Array> = {};
  for (const [name, content] of Object.entries(files)) {
    encoded[name] = new TextEncoder().encode(content);
  }
  return Buffer.from(zipSync(encoded));
}

Deno.test("parseTvTimeExport: happy path — a single watch-history row", async () => {
  const zip = makeZip({
    "seen_episode.csv":
      "tv_show_id,tv_show_name,episode_id,episode_season_number,episode_number,watched_at\n" +
      "12345,Severance,999,1,3,2024-03-15 10:30:00\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.filesScanned, ["seen_episode.csv"]);
  assertEquals(result.rowsParsed, 1);
  assertEquals(result.errors.length, 0);
  assertEquals(result.watches.length, 1);
  assertEquals(result.watches[0], {
    showTvdbId: 12345,
    showName: "Severance",
    episodeTvdbId: 999,
    seasonNumber: 1,
    episodeNumber: 3,
    watchedAt: "2024-03-15T10:30:00.000Z",
  });
});

Deno.test("parseTvTimeExport: rewatch_count expands into extra watch events with deterministic +Ns timestamps", async () => {
  const zip = makeZip({
    "seen_episode.csv":
      "tv_show_id,episode_id,watched_at,rewatch_count\n" + "1,2,2024-01-01 00:00:00,2\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.watches.length, 3);
  const timestamps = result.watches.map((w) => w.watchedAt);
  assertEquals(timestamps, [
    "2024-01-01T00:00:00.000Z",
    "2024-01-01T00:00:01.000Z",
    "2024-01-01T00:00:02.000Z",
  ]);
});

Deno.test("parseTvTimeExport: caps expanded rewatches defensively (does not explode on a bogus count)", async () => {
  const zip = makeZip({
    "seen_episode.csv":
      "tv_show_id,episode_id,watched_at,rewatch_count\n" + "1,2,2024-01-01 00:00:00,9999\n",
  });

  const result = await parseTvTimeExport(zip);

  // 1 original + at most MAX_REWATCHES_EXPANDED (10) extras.
  assertEquals(result.watches.length, 11);
});

Deno.test("parseTvTimeExport: a watch row missing an episode identifier becomes a RowError, not a watch", async () => {
  const zip = makeZip({
    "seen_episode.csv": "tv_show_id,tv_show_name,watched_at\n" + "1,Some Show,2024-01-01 00:00:00\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.watches.length, 0);
  assertEquals(result.errors.length, 1);
  assertEquals(result.errors[0].sourceFile, "seen_episode.csv");
  assertEquals(result.errors[0].reason.includes("episode identifier"), true);
});

Deno.test("parseTvTimeExport: an unwatched row in the 2026 is_watched layout is skipped silently", async () => {
  const zip = makeZip({
    "seen_episode.csv":
      "tv_show_id,episode_id,watched_at,is_watched\n" +
      "1,2,2024-01-01 00:00:00,0\n" +
      "1,3,2024-01-02 00:00:00,1\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.errors.length, 0); // not-watched is normal, not an error
  assertEquals(result.watches.length, 1);
  assertEquals(result.watches[0].episodeTvdbId, 3);
});

Deno.test("parseTvTimeExport: followed-shows file", async () => {
  const zip = makeZip({
    "followed_tv_show.csv":
      "tv_show_id,tv_show_name,created_at,archived\n" + "555,The Bear,2023-05-01,0\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.follows.length, 1);
  assertEquals(result.follows[0], {
    showTvdbId: 555,
    showName: "The Bear",
    archived: false,
    followedAt: "2023-05-01T00:00:00.000Z",
  });
});

Deno.test("parseTvTimeExport: ratings file — unrated rows (rating <= 0) are skipped without error, ratings are clamped 0-10", async () => {
  const zip = makeZip({
    "user_tv_show_data.csv":
      "tv_show_id,tv_show_name,rating,created_at\n" +
      "10,Show A,8.5,2024-02-01\n" +
      "11,Show B,0,2024-02-02\n" +
      "12,Show C,15,2024-02-03\n", // out-of-range, should clamp to 10
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.errors.length, 0);
  assertEquals(result.ratings.length, 2); // Show B's unrated row is skipped
  assertEquals(result.ratings[0].rating, 8.5);
  assertEquals(result.ratings[1].showTvdbId, 12);
  assertEquals(result.ratings[1].rating, 10);
});

Deno.test("parseTvTimeExport: non-CSV entries and macOS junk files are ignored", async () => {
  const zip = makeZip({
    "readme.txt": "this is not a csv",
    "__MACOSX/._seen_episode.csv": "junk",
    "seen_episode.csv":
      "tv_show_id,episode_id,watched_at\n" + "1,2,2024-01-01 00:00:00\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.filesScanned, ["seen_episode.csv"]);
  assertEquals(result.watches.length, 1);
});

Deno.test("parseTvTimeExport: a file with unrecognizable headers only counts its first row and is otherwise skipped", async () => {
  // Documents current behavior: classification happens on the first row, and
  // once a file is classified 'unknown' the rest of that file is abandoned
  // (an intentional short-circuit, not a bug) — so rowsParsed reflects only
  // the one row that was actually looked at.
  const zip = makeZip({
    "weird_data.csv": "foo,bar\n" + "1,2\n" + "3,4\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.rowsParsed, 1);
  assertEquals(result.watches.length, 0);
  assertEquals(result.follows.length, 0);
  assertEquals(result.ratings.length, 0);
  assertEquals(result.errors.length, 0);
});

Deno.test("parseTvTimeExport: multiple files in one archive are all scanned", async () => {
  const zip = makeZip({
    "seen_episode.csv": "tv_show_id,episode_id,watched_at\n" + "1,2,2024-01-01 00:00:00\n",
    "followed_tv_show.csv": "tv_show_id,tv_show_name,created_at\n" + "1,Some Show,2023-01-01\n",
  });

  const result = await parseTvTimeExport(zip);

  assertEquals(result.filesScanned.length, 2);
  assertEquals(result.watches.length, 1);
  assertEquals(result.follows.length, 1);
});

Deno.test("parseTvTimeExport: throws when the archive has no CSV files at all", async () => {
  const zip = makeZip({ "readme.txt": "nothing to see here" });
  await assertRejects(() => parseTvTimeExport(zip), Error, "No CSV files found");
});

Deno.test("parseTvTimeExport: throws on a buffer that isn't a valid zip", async () => {
  const notAZip = Buffer.from(new Uint8Array([1, 2, 3, 4]));
  await assertRejects(() => parseTvTimeExport(notAZip), Error, "not a readable zip archive");
});

// ---------------------------------------------------------------------------
// Zip limits (audit 2026-11-30 H2): checked from the archive directory before
// anything is inflated.
// ---------------------------------------------------------------------------

/** Rewrite the declared uncompressed size of every entry (or only `onlyName`) in both
 *  the local header and the central directory. */
function declareSize(zip: Buffer, size: number, onlyName?: string): Buffer {
  const out = Buffer.from(zip);
  for (let i = 0; i < out.length - 4; i++) {
    const sig = out.readUInt32LE(i);
    if (sig === 0x04034b50) {
      const name = out.toString("utf8", i + 30, i + 30 + out.readUInt16LE(i + 26));
      if (!onlyName || name === onlyName) out.writeUInt32LE(size, i + 22);
    }
    if (sig === 0x02014b50) {
      const name = out.toString("utf8", i + 46, i + 46 + out.readUInt16LE(i + 28));
      if (!onlyName || name === onlyName) out.writeUInt32LE(size, i + 24);
    }
  }
  return out;
}

const HEADER = "tv_show_id,tv_show_name,episode_id,episode_season_number,episode_number,watched_at\n";
const ROW = "12345,Severance,999,1,3,2024-03-15 10:30:00\n";

Deno.test("zip limits: CSVs declaring more than MAX_CSV_BYTES are refused before inflating", async () => {
  const zip = declareSize(makeZip({ "seen_episode.csv": HEADER + ROW }), MAX_CSV_BYTES + 1);
  await assertRejects(() => parseTvTimeExport(zip), Error, "more than the 100 MB");
});

Deno.test("zip limits: a real 101 MB CSV (compresses to ~100 KB) is refused", async () => {
  const big = HEADER + ROW.repeat(Math.ceil((101 * 1024 * 1024) / ROW.length));
  await assertRejects(() => parseTvTimeExport(makeZip({ "seen_episode.csv": big })), Error, "more than the 100 MB");
});

Deno.test("zip limits: too many entries are refused", async () => {
  const files: Record<string, string> = { "seen_episode.csv": HEADER + ROW };
  for (let i = 0; i < MAX_ZIP_ENTRIES; i++) files[`junk/${i}.txt`] = "x";
  await assertRejects(() => parseTvTimeExport(makeZip(files)), Error, "files; a TV Time export");
});

Deno.test("zip limits: a non-CSV entry claiming 2 GB is skipped, never inflated", async () => {
  const zip = declareSize(
    makeZip({ "seen_episode.csv": HEADER + ROW, "photo.jpg": "x".repeat(1000) }),
    2 ** 31,
    "photo.jpg",
  );
  const result = await parseTvTimeExport(zip); // inflating it would allocate 2 GB
  assertEquals(result.filesScanned, ["seen_episode.csv"]);
  assertEquals(result.watches.length, 1);
});

Deno.test("zip limits: an entry claiming fewer bytes than it holds is truncated, not inflated in full", async () => {
  const csv = HEADER + ROW.repeat(10_000);
  const zip = declareSize(makeZip({ "seen_episode.csv": csv }), HEADER.length + ROW.length);
  const result = await parseTvTimeExport(zip);
  assertEquals(result.watches.length, 1);
});

Deno.test("zip limits: CSVs are parsed one by one and all of them are read", async () => {
  const result = await parseTvTimeExport(makeZip({
    "a/seen_episode.csv": HEADER + ROW,
    "b/seen_episode.csv": HEADER + "777,Other,1,2,5,2024-04-01 10:00:00\n",
    "followed_tv_show.csv": "tv_show_id,tv_show_name\n555,Followed Show\n",
  }));
  assertEquals(result.filesScanned.length, 3);
  assertEquals(result.watches.length, 2);
});

Deno.test("hostile CSV headers (__proto__, constructor) parse without polluting prototypes", async () => {
  // Guard only: csv-parse 5 passed this too; the csv-parse advisory fixed in 7.0.2 is a
  // different path. Kept so a future parser change can't regress on hostile headers.
  const csv = "__proto__,constructor," + HEADER + "x,y," + ROW;
  const result = await parseTvTimeExport(makeZip({ "seen_episode.csv": csv }));
  assertEquals(result.watches.length, 1);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "x"), false);
});

// ---------------------------------------------------------------------------
// Movies (audit H4). The tracking-records layout (entity_type / entity_id) is what the
// existing code assumed; layouts we can't read produce row errors, never silent drops.
// ---------------------------------------------------------------------------
Deno.test("movies: entity_type=movie rows in tracking records become movie watches", async () => {
  const result = await parseTvTimeExport(makeZip({
    "tracking-prod-records.csv":
      "entity_type,entity_id,movie_name,tv_show_id,episode_season_number,episode_number,created_at\n" +
      "movie,555,Dune (2021),,,,2024-03-01 21:00:00\n" +
      "episode,999,,12345,1,3,2024-03-02 21:00:00\n",
  }));
  assertEquals(result.movieWatches, [{ tvtimeMovieId: "555", movieName: "Dune (2021)", watchedAt: "2024-03-01T21:00:00.000Z" }]);
  assertEquals(result.watches.length, 1);
  assertEquals(result.errors.length, 0);
});

Deno.test("movies: a movie row without a title column is reported with its columns", async () => {
  const result = await parseTvTimeExport(makeZip({
    "tracking-prod-records.csv": "entity_type,entity_id,created_at\nmovie,555,2024-03-01 21:00:00\n",
  }));
  assertEquals(result.movieWatches.length, 0);
  assertEquals(result.errors.length, 1);
  assertEquals(result.errors[0].reason.startsWith("Movie row without a recognisable title column (columns: entity_type, entity_id, created_at)"), true);
});

Deno.test("movies: unknown entity types are reported, not dropped silently", async () => {
  const result = await parseTvTimeExport(makeZip({
    "tracking-prod-records.csv": "entity_type,entity_id,tv_show_name,created_at\nlist,1,Some List,2024-03-01 21:00:00\n",
  }));
  assertEquals(result.errors.length, 1);
  assertEquals(result.errors[0].reason, "Unsupported entity_type 'list'; row skipped");
});

Deno.test("movies: a dedicated movie file is read", async () => {
  const result = await parseTvTimeExport(makeZip({
    "seen_movie.csv": "movie_id,movie_name,watched_at\n77,Arrival,2023-11-01 20:00:00\n",
  }));
  assertEquals(result.movieWatches, [{ tvtimeMovieId: "77", movieName: "Arrival", watchedAt: "2023-11-01T20:00:00.000Z" }]);
});

Deno.test("movies: movie rows in a ratings file are reported (not imported yet)", async () => {
  const result = await parseTvTimeExport(makeZip({
    "ratings.csv": "entity_type,tv_show_id,tv_show_name,rating\nmovie,1,Arrival,8\n",
  }));
  assertEquals(result.errors.map((e) => e.reason), ["Movie rows in this file (follows/ratings) are not imported yet"]);
});
