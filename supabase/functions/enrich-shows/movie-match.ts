// Which TMDB movie a title from a TV Time import means (audit H4). Pure, so it is unit-tested
// (movie-match.test.ts); index.ts does the /search/movie request.

export interface MovieCandidate {
  id: number;
  title: string;
  release_date?: string;
  popularity?: number;
}

/** "Dune (2021)" -> { query: "Dune", year: "2021" }. */
export function splitYear(rawName: string): { query: string; year: string | null } {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  const m = /\s\((\d{4})\)$/.exec(trimmed);
  return m ? { query: trimmed.slice(0, m.index).trim(), year: m[1] } : { query: trimmed, year: null };
}

/** With a year: only movies released within a year of it. Then an exact (case-insensitive) title
 *  match, else TMDB's first result (its relevance order). null when nothing qualifies. */
export function pickMovie(results: MovieCandidate[], rawName: string): MovieCandidate | null {
  const { query, year } = splitYear(rawName);
  if (!query) return null;
  const yearOf = (r: MovieCandidate) => Number((r.release_date ?? "").slice(0, 4)) || null;
  const pool = year
    ? results.filter((r) => { const y = yearOf(r); return y !== null && Math.abs(y - Number(year)) <= 1; })
    : results;
  if (pool.length === 0) return null;
  const q = query.toLowerCase();
  return pool.find((r) => r.title.toLowerCase() === q) ?? pool[0];
}
