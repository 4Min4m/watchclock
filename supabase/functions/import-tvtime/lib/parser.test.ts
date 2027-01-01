// Run with: deno test --allow-read supabase/functions/import-tvtime/lib/parser.test.ts
//
// These tests build a real zip archive in memory (via fflate) so the whole
// pipeline — unzip -> csv-parse -> column resolution -> classification ->
// normalization — is exercised the same way it runs in production, without
// needing an actual TV Time export file on disk.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { zipSync } from "npm:fflate@0.8.2";
import { Buffer } from "node:buffer";
import { checkUpload, MAX_CSV_BYTES, MAX_LOOSE_FILES, MAX_ZIP_ENTRIES, parseTvTimeExport, parseTvTimeUpload } from "./parser.ts";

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

// ---------------------------------------------------------------------------
// The real 2026 files. The v2 header is the column list production recorded for
// tracking-prod-records-v2.csv (import_row_errors, sorted); values are made up.
// ---------------------------------------------------------------------------
const V2_COLUMNS = ("bulk_type,created_at,ep_id,ep_no,ep_watch_count,episode_id,episode_number,followed_at,gsi,is_archived," +
  "is_followed,is_for_later,is_special,is_unitary,key,most_recent_ep_watched,movie_watch_count,rewatch_count,runtime,s_id,s_no," +
  "season_number,series_follow_count,series_name,total_movies_runtime,total_series_runtime,updated_at,user_id,uuid").split(",");
const v2 = (...rows: Array<Record<string, string | number>>) =>
  [V2_COLUMNS.join(","), ...rows.map((r) => V2_COLUMNS.map((c) => r[c] ?? "").join(","))].join("\n") + "\n";
const file = (name: string, text: string) => ({ name, data: new TextEncoder().encode(text) });
const V2 = "tracking-prod-records-v2.csv";
const V1 = "tracking-prod-records.csv";

Deno.test("v2: both season/episode column pairs, rewatch rows and follows are read; counters are not errors", async () => {
  const r = await parseTvTimeUpload([file(V2, v2(
    { key: "user-series-71", s_id: 71, series_name: "Harbor Lights", created_at: "2024-01-03 19:00:00", is_followed: "true", is_archived: "false" },
    { key: "user-series-72", s_id: 72, series_name: "Old One", created_at: "2023-01-03 19:00:00", is_followed: "true", is_archived: "true" },
    { key: "user-series-73", s_id: 73, series_name: "Not Followed", created_at: "2023-01-03 19:00:00", is_followed: "false" },
    { key: "watch-episode-71-1-1", s_id: 71, series_name: "Harbor Lights", s_no: 1, ep_no: 1, ep_id: 901, created_at: "2024-01-05 20:10:00" },
    { key: "rewatch-episode-71-1-1", s_id: 71, series_name: "Harbor Lights", s_no: 1, ep_no: 1, ep_id: 901, created_at: "2025-02-01 22:00:00" },
    { key: "watch-episode-71-2-1", s_id: 71, series_name: "Harbor Lights", season_number: 2, episode_number: 1, episode_id: 902, created_at: "2024-03-02 20:00:00" },
    { key: "tracking-stats", total_series_runtime: 5000, created_at: "2024-03-02 20:00:00" },
  ))]);
  assertEquals(r.errors, []);
  assertEquals(r.watches.map((w) => [w.showTvdbId, w.episodeTvdbId, w.seasonNumber, w.episodeNumber, w.watchedAt]), [
    [71, 901, 1, 1, "2024-01-05T20:10:00.000Z"],
    [71, 901, 1, 1, "2025-02-01T22:00:00.000Z"],
    [71, 902, 2, 1, "2024-03-02T20:00:00.000Z"],
  ]);
  assertEquals(r.follows.map((f) => [f.showTvdbId, f.archived]), [[71, false], [72, true]]);
});

Deno.test("v2: rewatch_count is used only when the episode has no rewatch rows of its own", async () => {
  const ep = (key: string, e: number, at: string, rewatch_count: number | string = "") =>
    ({ key, s_id: 71, series_name: "X", s_no: 1, ep_no: e, created_at: at, rewatch_count });
  const r = await parseTvTimeUpload([file(V2, v2(
    ep("watch-episode-a", 1, "2024-01-01 10:00:00", 1),
    ep("rewatch-episode-a", 1, "2024-06-01 10:00:00"),
    ep("watch-episode-b", 2, "2024-01-02 10:00:00", 1),
  ))]);
  assertEquals(r.watches.map((w) => `${w.episodeNumber} ${w.watchedAt}`).sort(), [
    "1 2024-01-01T10:00:00.000Z", "1 2024-06-01T10:00:00.000Z",
    "2 2024-01-02T10:00:00.000Z", "2 2024-01-02T10:00:01.000Z",
  ]);
});

const V1_CSV =
  "type,entity_type,uuid,movie_name,release_date,created_at,s_id,series_name,season_number,episode_number\n" +
  "watch,movie,u1,Arrival,2016-11-11 00:00:00,2024-01-01 10:00:00,,,,\n" +
  "rewatch,movie,u1,Arrival,2016-11-11 00:00:00,2024-05-01 10:00:00,,,,\n" +
  "towatch,movie,u2,Dune,2021-10-22 00:00:00,2024-01-01 10:00:00,,,,\n" +
  "follow,movie,u3,Heat,0001-01-01 00:00:00,2024-01-01 10:00:00,,,,\n" +
  "watch,movie,u4,Unknown Date,0001-01-01 00:00:00,2024-02-01 10:00:00,,,,\n" +
  "watch,episode,u5,,,2024-01-05 20:10:09,71,Harbor Lights,1,1\n" +
  "mystery,movie,u6,Alien,1979-05-25 00:00:00,2024-02-01 10:00:00,,,,\n";

Deno.test("v1: saved or followed movies are not watches; the release year is kept; unknown types are reported", async () => {
  const r = await parseTvTimeUpload([file(V1, V1_CSV)]);
  assertEquals(r.movieWatches.map((m) => m.movieName), ["Arrival (2016)", "Arrival (2016)", "Unknown Date"]);
  assertEquals(r.watches.length, 1); // no v2 file: v1's episodes are used
  assertEquals(r.errors.map((e) => e.reason), ["Unsupported type 'mystery'; row skipped"]);
});

Deno.test("v1 + v2: episodes come from v2 only, in any file order, loose or zipped", async () => {
  const v2csv = v2({ key: "watch-episode-71-1-1", s_id: 71, series_name: "Harbor Lights", s_no: 1, ep_no: 1, created_at: "2024-01-05 20:10:00" });
  for (const r of [
    await parseTvTimeUpload([file(V1, V1_CSV), file(V2, v2csv)]),
    await parseTvTimeUpload([file(V2, v2csv), file(V1, V1_CSV)]),
    await parseTvTimeUpload([{ name: "export.zip", data: makeZip({ [V1]: V1_CSV, [V2]: v2csv }) }]),
  ]) {
    assertEquals(r.watches.map((w) => w.watchedAt), ["2024-01-05T20:10:00.000Z"]);
    assertEquals(r.movieWatches.length, 3);
  }
});

Deno.test("comments and votes are not watches or follows, and don't fill the error log", async () => {
  const r = await parseTvTimeExport(makeZip({
    "comments-prod-comments.csv": "uuid,episode_id,show_id,created_at,text\nu,5,71,2024-01-01 10:00:00,hi\nu,,,2024-01-01 10:00:00,hi\n",
    "ratings-live-votes.csv": "uuid,show_id,episode_id,vote_key,created_at\nu,71,5,3,2024-01-01 10:00:00\n",
  }));
  assertEquals([r.watches.length, r.follows.length, r.errors.length], [0, 0, 0]);
});

Deno.test("app export: tvtime-movies-<date>.csv holds movies, not shows to follow", async () => {
  const r = await parseTvTimeUpload([file("tvtime-movies-2026-07-06.csv",
    "uuid,imdb_id,title,year,created_at,is_watched,watched_at\n" +
    "u1,tt2543164,Arrival,2016,2024-01-01 10:00:00,true,2024-01-02 10:00:00\n" +
    "u2,tt1160419,Dune,2021,2024-01-01 10:00:00,false,\n")]);
  assertEquals(r.movieWatches, [{ tvtimeMovieId: null, movieName: "Arrival (2016)", watchedAt: "2024-01-02T10:00:00.000Z" }]);
  assertEquals([r.follows.length, r.errors.length], [0, 0]);
});

Deno.test("loose files: a browser-renamed copy and a renamed file still import", async () => {
  const csv = v2({ key: "watch-episode-71-1-1", s_id: 71, series_name: "X", s_no: 1, ep_no: 1, created_at: "2024-01-05 20:10:00" });
  for (const name of ["tracking-prod-records-v2 (1).csv", "my shows.CSV"]) {
    assertEquals((await parseTvTimeUpload([file(name, csv)])).watches.length, 1, name);
  }
});

Deno.test("loose files: refused uploads say why", async () => {
  const ok = file("seen_episode.csv", HEADER + ROW);
  const zip = { name: "export.zip", data: makeZip({ "seen_episode.csv": HEADER + ROW }) };
  assertEquals(checkUpload([ok]), null);
  assertEquals(checkUpload([zip]), null);
  const says = (files: Parameters<typeof checkUpload>[0], text: string) => assertEquals(checkUpload(files)?.includes(text), true, text);
  says([], "No file received");
  says([ok, zip], "not both together");
  says([file("empty.csv", "")], "is empty");
  says([file("photo.jpg", "x")], "not a zip or CSV file");
  says([{ name: "fake.csv", data: new Uint8Array([0x89, 0x50, 0, 0, 1]) }], "not a zip or CSV file");
  says(Array.from({ length: MAX_LOOSE_FILES + 1 }, () => ok), "at most 50 files");
  const half = { name: "big.csv", data: new Uint8Array(MAX_CSV_BYTES / 2 + 1).fill(65) };
  says([half, half], "more than the 100 MB");
  await assertRejects(() => parseTvTimeUpload([file("budget.csv", "a,b\n1,2\n")]), Error, "nothing to import in this file");
});
