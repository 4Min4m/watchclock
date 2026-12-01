// Run with: deno test supabase/functions/enrich-shows/movie-match.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { pickMovie, splitYear } from "./movie-match.ts";

const dune = [
  { id: 1, title: "Dune: Part Two", release_date: "2024-02-27" },
  { id: 2, title: "Dune", release_date: "1984-12-14" },
  { id: 3, title: "Dune", release_date: "2021-09-15" },
];

Deno.test("splitYear", () => {
  assertEquals(splitYear("  Dune   (2021) "), { query: "Dune", year: "2021" });
  assertEquals(splitYear("The Office (US)"), { query: "The Office (US)", year: null });
});
Deno.test("pickMovie: the year decides between remakes", () => {
  assertEquals(pickMovie(dune, "Dune (2021)")?.id, 3);
  assertEquals(pickMovie(dune, "Dune (1984)")?.id, 2);
});
Deno.test("pickMovie: without a year, an exact title beats TMDB's first result", () => {
  assertEquals(pickMovie(dune, "Dune")?.id, 2);
  assertEquals(pickMovie(dune, "dune: part two")?.id, 1);
});
Deno.test("pickMovie: no exact title -> TMDB's first result; nothing in the year -> null", () => {
  assertEquals(pickMovie(dune, "Dune Messiah")?.id, 1);
  assertEquals(pickMovie(dune, "Dune (2000)"), null);
  assertEquals(pickMovie([], "Anything"), null);
});
