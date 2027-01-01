import type { SupabaseClient } from '@supabase/supabase-js';
import { parseTvTimeUpload, type UploadedFile } from './parser.ts';
import type {
  ImportSummary,
  NormalizedFollowRecord,
  NormalizedRatingRecord,
  NormalizedMovieWatchRecord,
  NormalizedWatchRecord,
  ParsedExport,
  RowError,
} from './types.ts';

const BATCH_SIZE = 1_000;
const IMPORT_SOURCE = 'tvtime_import';

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------
function chunk<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) chunks.push(arr.slice(i, i + size));
  return chunks;
}

function normalizeName(name: string): string {
  return name.toLowerCase().trim();
}

function showKey(tvdbId: number | null, name: string | null): string | null {
  if (tvdbId !== null) return `tvdb:${tvdbId}`;
  if (name) return `name:${normalizeName(name)}`;
  return null;
}

/**
 * Which resolved shows are movies RIGHT NOW? This routes watch records that
 * have no season/episode numbers: type='movie' → user_movie_watches, anything
 * else → row error (unchanged behavior). Chunked .in() keeps PostgREST URLs
 * under length limits at catalog scale.
 */
async function fetchMovieShowIds(
  admin: SupabaseClient,
  showIds: number[],
): Promise<Set<number>> {
  const movieIds = new Set<number>();
  for (const batch of chunk(showIds, 500)) {
    const { data, error } = await admin
      .from('shows')
      .select('id')
      .eq('type', 'movie')
      .in('id', batch);
    if (error) throw new ImportError('shows (type lookup)', error);
    for (const row of data ?? []) movieIds.add(row.id as number);
  }
  return movieIds;
}

class ImportError extends Error {
  constructor(phase: string, cause: { message?: string } | null) {
    super(`Import failed during "${phase}": ${cause?.message ?? 'unknown database error'}`);
    this.name = 'ImportError';
  }
}

// ---------------------------------------------------------------------------
// Job bookkeeping
// ---------------------------------------------------------------------------
async function updateJob(
  admin: SupabaseClient,
  jobId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  const { error } = await admin.from('import_jobs').update(patch).eq('id', jobId);
  if (error) console.error(`[import:${jobId}] failed to update job:`, error.message);
}

async function persistRowErrors(
  admin: SupabaseClient,
  jobId: string,
  errors: RowError[],
): Promise<void> {
  if (errors.length === 0) return;
  const rows = errors.map((e) => ({
    job_id: jobId,
    source_file: e.sourceFile,
    line_number: e.lineNumber,
    raw_row: e.rawRow,
    reason: e.reason,
  }));
  for (const batch of chunk(rows, BATCH_SIZE)) {
    const { error } = await admin.from('import_row_errors').insert(batch);
    if (error) console.error(`[import:${jobId}] failed to persist row errors:`, error.message);
  }
}

// ---------------------------------------------------------------------------
// Phase 1 — resolve shows (bulk upsert by tvdb_id, name-match fallback)
// ---------------------------------------------------------------------------
async function resolveShows(
  admin: SupabaseClient,
  parsed: ParsedExport,
): Promise<{ showIdByKey: Map<string, number>; imported: number }> {
  // Collect every distinct show reference across all record types. When the
  // same show appears both with and without a tvdb_id, the id-bearing variant
  // wins, and we alias the name-key to it.
  const refs = new Map<string, { tvdbId: number | null; name: string | null }>();
  const nameToTvdbKey = new Map<string, string>();

  const collect = (tvdbId: number | null, name: string | null) => {
    const key = showKey(tvdbId, name);
    if (!key) return;
    const existing = refs.get(key);
    if (!existing) refs.set(key, { tvdbId, name });
    else if (!existing.name && name) existing.name = name;
    if (tvdbId !== null && name) nameToTvdbKey.set(`name:${normalizeName(name)}`, key);
  };

  for (const w of parsed.watches) collect(w.showTvdbId, w.showName);
  for (const f of parsed.follows) collect(f.showTvdbId, f.showName);
  for (const r of parsed.ratings) collect(r.showTvdbId, r.showName);

  const showIdByKey = new Map<string, number>();
  let imported = 0;

  // 1a. Shows with a TVDB id → single idempotent upsert per batch.
  //
  // Aliases first: when two catalog rows turned out to be the same show and
  // were merged, the surviving row can hold only one tvdb_id; the other id is
  // kept in show_tvdb_aliases. Without this lookup the upsert below would
  // re-create a duplicate shell for every importer of that show.
  const allTvdb = [...refs.values()].filter((s) => s.tvdbId !== null);
  const aliased = new Set<number>();
  for (const batch of chunk(allTvdb, BATCH_SIZE)) {
    const { data, error } = await admin
      .from('show_tvdb_aliases')
      .select('tvdb_id, show_id')
      .in('tvdb_id', batch.map((s) => s.tvdbId as number));
    if (error) throw new ImportError('shows (tvdb aliases)', error);
    for (const row of data ?? []) {
      showIdByKey.set(`tvdb:${row.tvdb_id}`, row.show_id);
      aliased.add(row.tvdb_id);
    }
  }
  const withTvdb = allTvdb.filter((s) => !aliased.has(s.tvdbId as number));
  for (const batch of chunk(withTvdb, BATCH_SIZE)) {
    // Insert shells only for TVDB ids the catalog doesn't know yet. Existing
    // rows are left untouched (ON CONFLICT DO NOTHING): they keep their
    // enriched name/metadata, and re-importing doesn't re-queue the whole
    // library for TMDB/OMDb enrichment. `name` is NOT NULL and every other
    // column is enrichment's job, so there are no nulls for the import to fill.
    const { error: insErr } = await admin
      .from('shows')
      .upsert(
        batch.map((s) => ({
          tvdb_id: s.tvdbId,
          name: s.name ?? `TVDB #${s.tvdbId}`,
          metadata_source: IMPORT_SOURCE,
          needs_enrichment: true,
        })),
        { onConflict: 'tvdb_id', ignoreDuplicates: true },
      );
    if (insErr) throw new ImportError('shows (tvdb insert)', insErr);

    // DO NOTHING returns only the inserted rows, so resolve ids for the whole
    // batch (new and pre-existing) with a plain lookup.
    const { data: rows, error: selErr } = await admin
      .from('shows')
      .select('id, tvdb_id')
      .in('tvdb_id', batch.map((s) => s.tvdbId as number));
    if (selErr) throw new ImportError('shows (tvdb lookup)', selErr);
    // `imported` keeps its old meaning (shows resolved for this user, new or
    // already in the catalog) so the job summary doesn't drop to 0.
    for (const row of rows ?? []) {
      showIdByKey.set(`tvdb:${row.tvdb_id}`, row.id);
      imported += 1;
    }
  }

  // 1b. Name-only shows → match existing catalog rows first, insert the rest.
  const nameOnly = [...refs.entries()].filter(([key]) => key.startsWith('name:'));
  const unresolvedNames: { key: string; name: string }[] = [];

  for (const [key, ref] of nameOnly) {
    const aliased = nameToTvdbKey.get(key); // same show seen elsewhere with an id
    if (aliased && showIdByKey.has(aliased)) {
      showIdByKey.set(key, showIdByKey.get(aliased)!);
    } else if (ref.name) {
      unresolvedNames.push({ key, name: ref.name });
    }
  }

  for (const batch of chunk(unresolvedNames, 200)) {
    const { data: existing, error: selErr } = await admin
      .from('shows')
      .select('id, name_normalized')
      .in('name_normalized', batch.map((b) => normalizeName(b.name)));
    if (selErr) throw new ImportError('shows (name lookup)', selErr);

    const foundByNorm = new Map((existing ?? []).map((s) => [s.name_normalized as string, s.id as number]));
    const toInsert = batch.filter((b) => !foundByNorm.has(normalizeName(b.name)));

    for (const b of batch) {
      const id = foundByNorm.get(normalizeName(b.name));
      if (id !== undefined) showIdByKey.set(b.key, id);
    }

    if (toInsert.length > 0) {
      const { data: inserted, error: insErr } = await admin
        .from('shows')
        .insert(
          toInsert.map((b) => ({
            name: b.name,
            metadata_source: IMPORT_SOURCE,
            needs_enrichment: true,
          })),
        )
        .select('id, name_normalized');
      if (insErr) throw new ImportError('shows (name insert)', insErr);
      const insertedByNorm = new Map(
        (inserted ?? []).map((s) => [s.name_normalized as string, s.id as number]),
      );
      for (const b of toInsert) {
        const id = insertedByNorm.get(normalizeName(b.name));
        if (id !== undefined) {
          showIdByKey.set(b.key, id);
          imported += 1;
        }
      }
    }
  }

  return { showIdByKey, imported };
}

// ---------------------------------------------------------------------------
// Phase 2 — resolve seasons + episodes (natural key: show/season/episode)
// ---------------------------------------------------------------------------
export async function resolveEpisodes(
  admin: SupabaseClient,
  parsed: ParsedExport,
  showIdByKey: Map<string, number>,
  movieShowIds: Set<number>,
  failRow: (reason: string, record: object) => void,
): Promise<{ episodeIdByKey: Map<string, number>; imported: number }> {
  interface EpisodeRef {
    showId: number;
    seasonNumber: number;
    episodeNumber: number;
    tvdbId: number | null;
  }
  const episodeRefs = new Map<string, EpisodeRef>();
  const seasonRefs = new Map<string, { showId: number; seasonNumber: number }>();

  const collect = (rec: {
    showTvdbId: number | null;
    showName: string | null;
    episodeTvdbId: number | null;
    seasonNumber: number | null;
    episodeNumber: number | null;
  }): void => {
    if (rec.seasonNumber === null || rec.episodeNumber === null) {
      // No season/episode numbers. If the resolved show is a movie, this is a
      // movie watch record — handled by the movie_watches phase, not an error.
      const sKey = showKey(rec.showTvdbId, rec.showName);
      const sId = sKey ? showIdByKey.get(sKey) : undefined;
      if (sId !== undefined && movieShowIds.has(sId)) return;
      failRow(
        'No season/episode numbers and show is not classified as a movie yet; ' +
          'if it is a movie, a re-import after enrichment will recover it',
        rec,
      );
      return;
    }
    const sKey = showKey(rec.showTvdbId, rec.showName);
    const showId = sKey ? showIdByKey.get(sKey) : undefined;
    if (showId === undefined) {
      failRow('Could not resolve show for episode row', rec);
      return;
    }
    if (movieShowIds.has(showId)) {
      // The catalog has this id as a MOVIE (e.g. a TVDB id resolved to a TMDB film).
      // Writing seasons/episodes for it is rejected by trg_seasons_not_movie and would
      // abort the whole import, so skip just this row and report it.
      failRow('Episode row for a title the catalog has as a movie; skipped', rec);
      return;
    }
    const eKey = `${showId}:${rec.seasonNumber}:${rec.episodeNumber}`;
    const existing = episodeRefs.get(eKey);
    if (!existing) {
      episodeRefs.set(eKey, {
        showId,
        seasonNumber: rec.seasonNumber,
        episodeNumber: rec.episodeNumber,
        tvdbId: rec.episodeTvdbId,
      });
    } else if (existing.tvdbId === null && rec.episodeTvdbId !== null) {
      existing.tvdbId = rec.episodeTvdbId;
    }
    seasonRefs.set(`${showId}:${rec.seasonNumber}`, { showId, seasonNumber: rec.seasonNumber });
  };

  for (const w of parsed.watches) collect(w);
  for (const r of parsed.ratings) {
    if (r.episodeTvdbId !== null || (r.seasonNumber !== null && r.episodeNumber !== null)) {
      collect(r);
    }
  }

  // 2a. Seasons.
  const seasonIdByKey = new Map<string, number>();
  for (const batch of chunk([...seasonRefs.values()], BATCH_SIZE)) {
    const { data, error } = await admin
      .from('seasons')
      .upsert(
        batch.map((s) => ({ show_id: s.showId, season_number: s.seasonNumber })),
        { onConflict: 'show_id,season_number' },
      )
      .select('id, show_id, season_number');
    if (error) throw new ImportError('seasons', error);
    for (const row of data ?? []) {
      seasonIdByKey.set(`${row.show_id}:${row.season_number}`, row.id);
    }
  }

  // 2b. Episodes.
  const episodeIdByKey = new Map<string, number>();
  let imported = 0;
  for (const batch of chunk([...episodeRefs.values()], BATCH_SIZE)) {
    const { data, error } = await admin
      .from('episodes')
      .upsert(
        batch.map((e) => ({
          show_id: e.showId,
          season_id: seasonIdByKey.get(`${e.showId}:${e.seasonNumber}`) ?? null,
          season_number: e.seasonNumber,
          episode_number: e.episodeNumber,
          tvdb_id: e.tvdbId,
        })),
        { onConflict: 'show_id,season_number,episode_number' },
      )
      .select('id, show_id, season_number, episode_number');
    if (error) throw new ImportError('episodes', error);
    for (const row of data ?? []) {
      episodeIdByKey.set(`${row.show_id}:${row.season_number}:${row.episode_number}`, row.id);
      imported += 1;
    }
  }

  return { episodeIdByKey, imported };
}

// ---------------------------------------------------------------------------
// Phase 3 — watch history (idempotent: unique (user, episode, watched_at))
// ---------------------------------------------------------------------------
async function importWatchHistory(
  admin: SupabaseClient,
  userId: string,
  watches: NormalizedWatchRecord[],
  showIdByKey: Map<string, number>,
  episodeIdByKey: Map<string, number>,
  onProgress: (count: number) => Promise<void>,
): Promise<number> {
  const rowsByDedupeKey = new Map<string, { user_id: string; episode_id: number; watched_at: string; source: string }>();

  for (const w of watches) {
    if (w.seasonNumber === null || w.episodeNumber === null) continue; // already logged
    const sKey = showKey(w.showTvdbId, w.showName);
    const showId = sKey ? showIdByKey.get(sKey) : undefined;
    if (showId === undefined) continue; // already logged
    const episodeId = episodeIdByKey.get(`${showId}:${w.seasonNumber}:${w.episodeNumber}`);
    if (episodeId === undefined) continue;

    rowsByDedupeKey.set(`${episodeId}:${w.watchedAt}`, {
      user_id: userId,
      episode_id: episodeId,
      watched_at: w.watchedAt,
      source: IMPORT_SOURCE,
    });
  }

  let imported = 0;
  for (const batch of chunk([...rowsByDedupeKey.values()], BATCH_SIZE)) {
    const { error } = await admin.from('user_watch_history').upsert(batch, {
      onConflict: 'user_id,episode_id,watched_at',
      ignoreDuplicates: true, // re-importing the same export is a no-op
    });
    if (error) throw new ImportError('watch history', error);
    imported += batch.length;
    await onProgress(imported);
  }
  return imported;
}

// ---------------------------------------------------------------------------
// Phase 3b — movie watches (idempotent: unique (user, show, watched_at))
// ---------------------------------------------------------------------------
async function importMovieWatches(
  admin: SupabaseClient,
  userId: string,
  watches: NormalizedWatchRecord[],
  showIdByKey: Map<string, number>,
  movieShowIds: Set<number>,
  onProgress: (count: number) => Promise<void>,
): Promise<number> {
  const rowsByDedupeKey = new Map<
    string,
    { user_id: string; show_id: number; watched_at: string; source: string }
  >();

  for (const w of watches) {
    if (w.seasonNumber !== null && w.episodeNumber !== null) continue; // episode path
    const sKey = showKey(w.showTvdbId, w.showName);
    const showId = sKey ? showIdByKey.get(sKey) : undefined;
    if (showId === undefined || !movieShowIds.has(showId)) continue; // fail-rowed in phase 2

    rowsByDedupeKey.set(`${showId}:${w.watchedAt}`, {
      user_id: userId,
      show_id: showId,
      watched_at: w.watchedAt,
      // 'tvtime_import' makes the DB triggers skip feed emission and
      // watchlist mutation — a historical import must not detonate either.
      source: IMPORT_SOURCE,
    });
  }

  let imported = 0;
  for (const batch of chunk([...rowsByDedupeKey.values()], BATCH_SIZE)) {
    const { error } = await admin.from('user_movie_watches').upsert(batch, {
      onConflict: 'user_id,show_id,watched_at',
      ignoreDuplicates: true, // re-importing the same export is a no-op
    });
    if (error) throw new ImportError('movie watch history', error);
    imported += batch.length;
    await onProgress(imported);
  }
  return imported;
}

// ---------------------------------------------------------------------------
// Phase 4 — watchlist
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Phase 3c — TV Time movie rows (audit H4). Resolved by TV Time id, else by name (+year) among
// movies, else created as a movie (resolve_import_movies), so the watch is saved on the first
// import. Never matched through shows.tvdb_id (TVDB's series numbering).
// ---------------------------------------------------------------------------
const MOVIE_RESOLVE_BATCH = 200;

export async function importTvtimeMovies(
  admin: SupabaseClient,
  userId: string,
  movies: NormalizedMovieWatchRecord[],
  onProgress: (count: number) => Promise<void>,
): Promise<{ imported: number; titlesCreated: number }> {
  const keyOf = (m: NormalizedMovieWatchRecord) =>
    m.tvtimeMovieId ? `id:${m.tvtimeMovieId}` : `name:${normalizeName(m.movieName)}`;
  const items = new Map<string, { key: string; name: string; tvtime_id: string | null }>();
  for (const m of movies) {
    const key = keyOf(m);
    if (!items.has(key)) items.set(key, { key, name: m.movieName, tvtime_id: m.tvtimeMovieId });
  }

  const showIdByKey = new Map<string, number>();
  let titlesCreated = 0;
  for (const batch of chunk([...items.values()], MOVIE_RESOLVE_BATCH)) {
    const { data, error } = await admin.rpc('resolve_import_movies', { p_items: batch });
    if (error) throw new ImportError('movies (resolve)', error);
    for (const row of (data ?? []) as Array<{ key: string; show_id: number; created: boolean }>) {
      showIdByKey.set(row.key, Number(row.show_id));
      if (row.created) titlesCreated += 1;
    }
  }

  const rows = new Map<string, { user_id: string; show_id: number; watched_at: string; source: string }>();
  for (const m of movies) {
    const showId = showIdByKey.get(keyOf(m));
    if (showId === undefined) continue;
    rows.set(`${showId}:${m.watchedAt}`, { user_id: userId, show_id: showId, watched_at: m.watchedAt, source: IMPORT_SOURCE });
  }

  let imported = 0;
  for (const batch of chunk([...rows.values()], BATCH_SIZE)) {
    const { error } = await admin.from('user_movie_watches').upsert(batch, {
      onConflict: 'user_id,show_id,watched_at',
      ignoreDuplicates: true,
    });
    if (error) throw new ImportError('movie watches (TV Time movies)', error);
    imported += batch.length;
    await onProgress(imported);
  }
  return { imported, titlesCreated };
}

async function importWatchlist(
  admin: SupabaseClient,
  userId: string,
  follows: NormalizedFollowRecord[],
  showIdByKey: Map<string, number>,
): Promise<number> {
  const rowsByShow = new Map<number, { user_id: string; show_id: number; status: string; added_at: string }>();
  for (const f of follows) {
    const key = showKey(f.showTvdbId, f.showName);
    const showId = key ? showIdByKey.get(key) : undefined;
    if (showId === undefined) continue;
    rowsByShow.set(showId, {
      user_id: userId,
      show_id: showId,
      status: f.archived ? 'archived' : 'watching',
      added_at: f.followedAt ?? new Date().toISOString(),
    });
  }

  let imported = 0;
  for (const batch of chunk([...rowsByShow.values()], BATCH_SIZE)) {
    const { error } = await admin.from('watchlist_items').upsert(batch, {
      onConflict: 'user_id,show_id',
      ignoreDuplicates: true, // never clobber statuses the user set post-migration
    });
    if (error) throw new ImportError('watchlist', error);
    imported += batch.length;
  }
  return imported;
}

// ---------------------------------------------------------------------------
// Phase 5 — ratings (show-level and episode-level)
// ---------------------------------------------------------------------------
async function importRatings(
  admin: SupabaseClient,
  userId: string,
  ratings: NormalizedRatingRecord[],
  showIdByKey: Map<string, number>,
  episodeIdByKey: Map<string, number>,
): Promise<number> {
  const rowsByTarget = new Map<
    string,
    { user_id: string; show_id: number; episode_id: number | null; rating: number; rated_at: string }
  >();

  for (const r of ratings) {
    const sKey = showKey(r.showTvdbId, r.showName);
    const showId = sKey ? showIdByKey.get(sKey) : undefined;
    if (showId === undefined) continue;

    let episodeId: number | null = null;
    if (r.seasonNumber !== null && r.episodeNumber !== null) {
      episodeId = episodeIdByKey.get(`${showId}:${r.seasonNumber}:${r.episodeNumber}`) ?? null;
    }

    rowsByTarget.set(`${showId}:${episodeId ?? 'show'}`, {
      user_id: userId,
      show_id: showId,
      episode_id: episodeId,
      rating: r.rating,
      rated_at: r.ratedAt ?? new Date().toISOString(),
    });
  }

  let imported = 0;
  for (const batch of chunk([...rowsByTarget.values()], BATCH_SIZE)) {
    // Targets the NULLS NOT DISTINCT unique constraint — handles both
    // show-level (episode_id null) and episode-level rows in one statement.
    const { error } = await admin.from('ratings').upsert(batch, {
      onConflict: 'user_id,show_id,episode_id',
      ignoreDuplicates: true,
    });
    if (error) throw new ImportError('ratings', error);
    imported += batch.length;
  }
  return imported;
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------
export async function runTvTimeImport(opts: {
  admin: SupabaseClient;
  userId: string;
  jobId: string;
  files: UploadedFile[];
}): Promise<ImportSummary> {
  const { admin, userId, jobId, files } = opts;

  try {
    await updateJob(admin, jobId, {
      status: 'processing',
      phase: 'parsing',
      started_at: new Date().toISOString(),
    });

    // ---- Parse ------------------------------------------------------------
    const parsed = await parseTvTimeUpload(files);
    const extraErrors: RowError[] = [];
    const failRow = (reason: string, record: object) => {
      if (parsed.errors.length + extraErrors.length < 1_000) {
        extraErrors.push({ sourceFile: '(resolution)', lineNumber: 0, rawRow: record as Record<string, unknown>, reason });
      }
    };
    await updateJob(admin, jobId, { phase: 'shows', rows_parsed: parsed.rowsParsed });

    // ---- Resolve + import, phase by phase ----------------------------------
    const { showIdByKey, imported: showsImported } = await resolveShows(admin, parsed);
    // Movie routing map. Shells created THIS run default to type='tv' until
    // enrichment classifies them, so a first-ever import of a brand-new movie
    // still fail-rows its watches — and a re-import after enrichment recovers
    // them, because every phase is idempotent. (Proper fix: surface TV Time's
    // movie/episode distinction in parser.ts so shells are born typed.)
    const movieShowIds = await fetchMovieShowIds(admin, [...new Set(showIdByKey.values())]);
    await updateJob(admin, jobId, { phase: 'episodes', shows_imported: showsImported });

    const { episodeIdByKey, imported: episodesImported } = await resolveEpisodes(
      admin, parsed, showIdByKey, movieShowIds, failRow,
    );
    await updateJob(admin, jobId, { phase: 'watch_history', episodes_imported: episodesImported });

    const watchesImported = await importWatchHistory(
      admin, userId, parsed.watches, showIdByKey, episodeIdByKey,
      (count) => updateJob(admin, jobId, { watches_imported: count }),
    );
    await updateJob(admin, jobId, { phase: 'movie_watches', watches_imported: watchesImported });

    const movieWatchesImported = await importMovieWatches(
      admin, userId, parsed.watches, showIdByKey, movieShowIds,
      (count) => updateJob(admin, jobId, { watches_imported: watchesImported + count }),
    );
    console.log(`[import:${jobId}] movie watches imported: ${movieWatchesImported}`);

    const tvtimeMovies = await importTvtimeMovies(
      admin, userId, parsed.movieWatches,
      (count) => updateJob(admin, jobId, { watches_imported: watchesImported + movieWatchesImported + count }),
    );
    console.log(`[import:${jobId}] TV Time movies: ${tvtimeMovies.imported} watches, ${tvtimeMovies.titlesCreated} new titles`);
    await updateJob(admin, jobId, {
      phase: 'watchlist',
      watches_imported: watchesImported + movieWatchesImported + tvtimeMovies.imported,
    });

    const watchlistImported = await importWatchlist(admin, userId, parsed.follows, showIdByKey);
    await updateJob(admin, jobId, { phase: 'ratings', watchlist_imported: watchlistImported });

    const ratingsImported = await importRatings(
      admin, userId, parsed.ratings, showIdByKey, episodeIdByKey,
    );

    // ---- Finalize -----------------------------------------------------------
    const allErrors = [...parsed.errors, ...extraErrors];
    await persistRowErrors(admin, jobId, allErrors);

    const summary: ImportSummary = {
      jobId,
      rowsParsed: parsed.rowsParsed,
      showsImported,
      episodesImported,
      watchesImported: watchesImported + movieWatchesImported + tvtimeMovies.imported,
      watchlistImported,
      ratingsImported,
      rowsFailed: allErrors.length,
      filesScanned: parsed.filesScanned,
    };

    await updateJob(admin, jobId, {
      status: allErrors.length > 0 ? 'completed_with_errors' : 'completed',
      phase: 'done',
      ratings_imported: ratingsImported,
      rows_failed: allErrors.length,
      finished_at: new Date().toISOString(),
    });

    return summary;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown import error';
    await updateJob(admin, jobId, {
      status: 'failed',
      error_message: message,
      finished_at: new Date().toISOString(),
    });
    throw err;
  }
}