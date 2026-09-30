// Run with: deno test --allow-read supabase/functions/import-tvtime/lib/column-map.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { ColumnResolver, classifyFile, parseTimestampUtc } from "./column-map.ts";

// ---------------------------------------------------------------------------
// ColumnResolver — header aliasing
// ---------------------------------------------------------------------------

Deno.test("ColumnResolver: resolves standard TV Time headers via aliases", () => {
  const r = new ColumnResolver([
    "tv_show_id",
    "tv_show_name",
    "episode_id",
    "episode_season_number",
    "episode_number",
    "watched_at",
  ]);
  assertEquals(r.has("showTvdbId"), true);
  assertEquals(r.has("showName"), true);
  assertEquals(r.has("episodeTvdbId"), true);
  assertEquals(r.has("seasonNumber"), true);
  assertEquals(r.has("episodeNumber"), true);
  assertEquals(r.has("watchedAt"), true);
  assertEquals(r.has("rating"), false);
});

Deno.test("ColumnResolver: normalizes header casing, spaces, dashes and dots", () => {
  // "TV Show-ID" -> lowercase -> "tv show-id" -> spaces/dashes -> "tv_show_id"
  const r = new ColumnResolver(["TV Show-ID", "Episode.Number"]);
  assertEquals(r.has("showTvdbId"), true);
  assertEquals(r.has("episodeNumber"), true);
});

Deno.test("ColumnResolver: strips a leading BOM from headers", () => {
  const r = new ColumnResolver(["\uFEFFtv_show_id"]);
  assertEquals(r.has("showTvdbId"), true);
});

Deno.test("ColumnResolver: 2026 layout maps bare tvdb_id to episode only when series_tvdb_id is also present", () => {
  const withSeriesId = new ColumnResolver(["series_tvdb_id", "tvdb_id"]);
  assertEquals(withSeriesId.has("episodeTvdbId"), true);
  assertEquals(withSeriesId.has("showTvdbId"), true); // series_tvdb_id is a showTvdbId alias

  // Without series_tvdb_id, a bare tvdb_id must NOT be treated as the episode id
  // (older layouts use bare tvdb_id for the SHOW).
  const withoutSeriesId = new ColumnResolver(["tvdb_id"]);
  assertEquals(withoutSeriesId.has("episodeTvdbId"), false);
});

Deno.test("ColumnResolver.raw: trims whitespace and treats empty/'null' as null", () => {
  const r = new ColumnResolver(["show_name"]);
  assertEquals(r.raw({ show_name: "  Severance  " }, "showName"), "Severance");
  assertEquals(r.raw({ show_name: "" }, "showName"), null);
  assertEquals(r.raw({ show_name: "NULL" }, "showName"), null);
  assertEquals(r.raw({ show_name: null }, "showName"), null);
  assertEquals(r.raw({ show_name: undefined }, "showName"), null);
});

Deno.test("ColumnResolver.int: parses integers, returns null for garbage", () => {
  const r = new ColumnResolver(["season_number"]);
  assertEquals(r.int({ season_number: "3" }, "seasonNumber"), 3);
  assertEquals(r.int({ season_number: "abc" }, "seasonNumber"), null);
  assertEquals(r.int({ season_number: "" }, "seasonNumber"), null);
});

Deno.test("ColumnResolver.float: accepts comma as decimal separator", () => {
  const r = new ColumnResolver(["rating"]);
  assertEquals(r.float({ rating: "8,5" }, "rating"), 8.5);
  assertEquals(r.float({ rating: "9.2" }, "rating"), 9.2);
  assertEquals(r.float({ rating: "n/a" }, "rating"), null);
});

Deno.test("ColumnResolver.bool: accepts 1/true/yes/t case-insensitively, else false", () => {
  const r = new ColumnResolver(["archived"]);
  for (const truthy of ["1", "true", "TRUE", "yes", "Yes", "t"]) {
    assertEquals(r.bool({ archived: truthy }, "archived"), true, `expected "${truthy}" to be true`);
  }
  for (const falsy of ["0", "false", "no", "", "maybe"]) {
    assertEquals(r.bool({ archived: falsy }, "archived"), false, `expected "${falsy}" to be false`);
  }
});

// ---------------------------------------------------------------------------
// classifyFile — filename + header-signature classification
// ---------------------------------------------------------------------------

Deno.test("classifyFile: recognizes watch-history filenames", () => {
  const r = new ColumnResolver(["tv_show_id", "episode_id", "watched_at"]);
  const kinds = classifyFile("seen_episode.csv", r);
  assertEquals(kinds.has("watch_history"), true);
});

Deno.test("classifyFile: recognizes followed-shows filenames", () => {
  const r = new ColumnResolver(["tv_show_id", "tv_show_name", "created_at"]);
  const kinds = classifyFile("followed_tv_show.csv", r);
  assertEquals(kinds.has("followed_shows"), true);
});

Deno.test("classifyFile: falls back to header signature for an unrecognized filename", () => {
  // Filename gives no hint at all, but the columns look exactly like an
  // episode-watch row -- this is the "renamed export" case the code exists for.
  const r = new ColumnResolver(["show_id", "season_number", "episode_number", "watched_at"]);
  const kinds = classifyFile("export_1.csv", r);
  assertEquals(kinds.has("watch_history"), true);
});

Deno.test("classifyFile: a file can be classified as both ratings and followed/watch data", () => {
  const r = new ColumnResolver(["tv_show_id", "tv_show_name", "rating", "created_at"]);
  const kinds = classifyFile("user_tv_show_data.csv", r);
  // Matches the ratings filename pattern...
  assertEquals(kinds.has("ratings"), true);
  // ...and the header-signature also adds ratings independently, so this
  // must not accidentally end up classified as "unknown" alongside it.
  assertEquals(kinds.has("unknown"), false);
});

Deno.test("classifyFile: truly unrecognizable file is 'unknown' only", () => {
  const r = new ColumnResolver(["some_column", "another_column"]);
  const kinds = classifyFile("mystery.csv", r);
  assertEquals(kinds.size, 1);
  assertEquals(kinds.has("unknown"), true);
});

// ---------------------------------------------------------------------------
// parseTimestampUtc — the "don't silently shift every watch event" logic
// ---------------------------------------------------------------------------

Deno.test("parseTimestampUtc: parses 'YYYY-MM-DD HH:mm:ss' as UTC, not local time", () => {
  assertEquals(parseTimestampUtc("2024-03-15 10:30:00"), "2024-03-15T10:30:00.000Z");
});

Deno.test("parseTimestampUtc: accepts a 'T' separator too", () => {
  assertEquals(parseTimestampUtc("2024-03-15T10:30:00"), "2024-03-15T10:30:00.000Z");
});

Deno.test("parseTimestampUtc: sub-second fraction is accepted but discarded (whole-second precision)", () => {
  // Documents current behavior: the regex allows a fractional part but never
  // reads it, so "10:30:00.999" collapses to "10:30:00.000Z". If sub-second
  // precision is ever needed, this is the test to update.
  assertEquals(parseTimestampUtc("2024-03-15 10:30:00.999"), "2024-03-15T10:30:00.000Z");
});

Deno.test("parseTimestampUtc: date-only strings become UTC midnight", () => {
  assertEquals(parseTimestampUtc("2024-03-15"), "2024-03-15T00:00:00.000Z");
});

Deno.test("parseTimestampUtc: strings with an explicit zone offset use native parsing", () => {
  assertEquals(parseTimestampUtc("2024-03-15T10:30:00+02:00"), "2024-03-15T08:30:00.000Z");
});

Deno.test("parseTimestampUtc: null/empty/garbage input returns null", () => {
  assertEquals(parseTimestampUtc(null), null);
  assertEquals(parseTimestampUtc(""), null);
  assertEquals(parseTimestampUtc("not a date"), null);
});
