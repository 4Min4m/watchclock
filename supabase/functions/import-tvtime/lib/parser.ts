import { unzipSync } from 'fflate';
import { parse } from 'csv-parse';
import {
  ColumnResolver,
  classifyFile,
  parseTimestampUtc,
  type FileKind,
} from './column-map.ts';
import type {
  NormalizedFollowRecord,
  NormalizedMovieWatchRecord,
  NormalizedRatingRecord,
  NormalizedWatchRecord,
  ParsedExport,
  RowError,
} from './types.ts';

const MAX_ROW_ERRORS_TRACKED = 1_000;

/** Zip limits, checked against the archive's directory BEFORE anything is inflated.
 *  fflate never writes more than an entry's declared size, so a header can't sneak a
 *  bigger file past this check (tested in parser.test.ts). */
export const MAX_ZIP_ENTRIES = 5_000;
export const MAX_CSV_BYTES = 100 * 1024 * 1024; // all CSV files together, uncompressed

function isCsvName(name: string): boolean {
  if (name.startsWith('__MACOSX/') || name.split('/').pop()?.startsWith('.')) return false;
  return /\.(csv|tsv)$/i.test(name);
}

/** List the archive's CSV entries and their declared sizes without inflating anything. */
function listCsvEntries(zip: Uint8Array): Array<{ name: string; size: number }> {
  const csvs: Array<{ name: string; size: number }> = [];
  let entries = 0;
  try {
    unzipSync(zip, {
      filter(file) {
        entries += 1;
        if (isCsvName(file.name) && file.originalSize > 0) {
          csvs.push({ name: file.name, size: file.originalSize });
        }
        return false; // inflate nothing in this pass
      },
    });
  } catch (err) {
    throw new Error(
      `File is not a readable zip archive: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  if (entries > MAX_ZIP_ENTRIES) {
    throw new Error(
      `The archive contains ${entries} files; a TV Time export has far fewer. ` +
        'Please upload the original, unmodified TV Time GDPR export zip.',
    );
  }
  const total = csvs.reduce((n, c) => n + c.size, 0);
  if (total > MAX_CSV_BYTES) {
    throw new Error(
      `The export's data files add up to ${Math.round(total / 1048576)} MB, more than the ` +
        `${MAX_CSV_BYTES / 1048576} MB WatchClock can import at once. Please contact us so we can help.`,
    );
  }
  return csvs;
}

/**
 * Parses a TV Time GDPR export zip into normalized records.
 *
 * The archive's directory is checked first (entry count, total CSV size); then each CSV is
 * inflated on its own, streamed row-by-row through `csv-parse`, and released before the
 * next one, so only one file's bytes are in memory at a time. Non-CSV entries are never
 * inflated. Malformed rows are recorded as errors and skipped — a single bad line never
 * aborts a 40k-episode migration.
 */
export async function parseTvTimeExport(zipBuffer: Buffer): Promise<ParsedExport> {
  const zip = new Uint8Array(zipBuffer);
  const csvs = listCsvEntries(zip);

  const result: ParsedExport = {
    watches: [],
    movieWatches: [],
    follows: [],
    ratings: [],
    errors: [],
    rowsParsed: 0,
    filesScanned: [],
  };

  for (const { name } of csvs) {
    const data = unzipSync(zip, { filter: (f) => f.name === name })[name];
    if (!data || data.length === 0) continue;
    result.filesScanned.push(name);
    await parseCsvEntry(name, data, result);
  }

  if (result.filesScanned.length === 0) {
    throw new Error(
      'No CSV files found in the archive. Please upload the original, unmodified TV Time GDPR export zip.',
    );
  }

  return result;
}

async function parseCsvEntry(
  fileName: string,
  data: Uint8Array,
  out: ParsedExport,
): Promise<void> {
  const delimiter = fileName.toLowerCase().endsWith('.tsv') ? '\t' : ',';

  const parser = parse(Buffer.from(data), {
    columns: true,            // first line = headers, rows become objects
    bom: true,
    trim: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true, // ragged rows are common in these exports
    delimiter,
  });

  let resolver: ColumnResolver | null = null;
  let kinds: Set<FileKind> | null = null;
  let lineNumber = 1; // header line

  try {
    for await (const row of parser as AsyncIterable<Record<string, unknown>>) {
      lineNumber += 1;
      out.rowsParsed += 1;

      if (!resolver) {
        resolver = new ColumnResolver(Object.keys(row));
        kinds = classifyFile(fileName, resolver);
      }
      if (kinds!.has('unknown') && kinds!.size === 1) return; // not a data file we understand

      // Tracking records mix entity types. Movies are imported (audit H4); anything else we
      // don't understand is reported, never dropped silently.
      const entityType = resolver.raw(row, 'entityType')?.toLowerCase();
      const isMovieRow = entityType === 'movie' || (kinds!.has('movie_watches') && !entityType);
      if (entityType && entityType !== 'episode' && entityType !== 'tv_show' && entityType !== 'movie') {
        recordError(out, { sourceFile: fileName, lineNumber, rawRow: row,
                           reason: `Unsupported entity_type '${entityType}'; row skipped` });
        continue;
      }

      try {
        if (isMovieRow) {
          if (kinds!.has('watch_history') || kinds!.has('movie_watches')) {
            extractMovieWatch(row, resolver, fileName, lineNumber, out);
          } else {
            recordError(out, { sourceFile: fileName, lineNumber, rawRow: row,
                               reason: 'Movie rows in this file (follows/ratings) are not imported yet' });
          }
          continue;
        }
        if (kinds!.has('watch_history') && (!entityType || entityType === 'episode')) {
          extractWatch(row, resolver, fileName, lineNumber, out);
        }
        if (kinds!.has('followed_shows')) {
          extractFollow(row, resolver, out);
        }
        if (kinds!.has('ratings')) {
          extractRating(row, resolver, out);
        }
      } catch (err) {
        recordError(out, {
          sourceFile: fileName,
          lineNumber,
          rawRow: row,
          reason: err instanceof Error ? err.message : 'Unknown row parsing error',
        });
      }
    }
  } catch (err) {
    // Fatal CSV-level failure for this file only (e.g. binary masquerading
    // as .csv). Log it and continue with the remaining files.
    recordError(out, {
      sourceFile: fileName,
      lineNumber,
      rawRow: {},
      reason: `Failed to parse file: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}

function extractMovieWatch(
  row: Record<string, unknown>,
  r: ColumnResolver,
  fileName: string,
  lineNumber: number,
  out: ParsedExport,
): void {
  if (r.has('isWatched') && !r.bool(row, 'isWatched')) return;
  const watchedAt = parseTimestampUtc(r.raw(row, 'watchedAt'));
  if (!watchedAt) throw new Error('Missing or unparseable watch timestamp');
  const movieName = r.raw(row, 'movieName');
  if (!movieName) {
    // Unknown export layout: say exactly what we saw, so the parser can be taught it.
    recordError(out, {
      sourceFile: fileName, lineNumber, rawRow: row,
      reason: `Movie row without a recognisable title column (columns: ${Object.keys(row).join(', ')})`,
    });
    return;
  }
  out.movieWatches.push({ tvtimeMovieId: r.raw(row, 'movieId'), movieName, watchedAt });
}

const MAX_REWATCHES_EXPANDED = 10;

function extractWatch(
  row: Record<string, unknown>,
  r: ColumnResolver,
  fileName: string,
  lineNumber: number,
  out: ParsedExport,
): void {
  // 2026 layout ships one row per KNOWN episode of every followed show, with
  // an is_watched flag. Unwatched rows are catalog data, not history — skip
  // them silently (they are not errors).
  if (r.has('isWatched') && !r.bool(row, 'isWatched')) return;
  const watchedAt = parseTimestampUtc(r.raw(row, 'watchedAt'));
  if (!watchedAt) throw new Error('Missing or unparseable watch timestamp');

  const record: NormalizedWatchRecord = {
    showTvdbId: r.int(row, 'showTvdbId'),
    showName: r.raw(row, 'showName'),
    episodeTvdbId: r.int(row, 'episodeTvdbId'),
    seasonNumber: r.int(row, 'seasonNumber'),
    episodeNumber: r.int(row, 'episodeNumber'),
    watchedAt,
  };

  const hasShowRef = record.showTvdbId !== null || record.showName !== null;
  const hasEpisodeRef =
    record.episodeTvdbId !== null ||
    (record.seasonNumber !== null && record.episodeNumber !== null);

  if (!hasShowRef || !hasEpisodeRef) {
    recordError(out, {
      sourceFile: fileName,
      lineNumber,
      rawRow: row,
      reason: !hasShowRef
        ? 'Row has no show identifier (tvdb id or name)'
        : 'Row has no episode identifier (episode id or season/episode numbers)',
    });
    return;
  }

  out.watches.push(record);

  // Rewatches: the 2026 layout collapses them into a rewatch_count column.
  // Expand into extra watch events with DETERMINISTIC timestamps (+n seconds)
  // so re-importing the same zip stays idempotent under the
  // (user_id, episode_id, watched_at) unique key. Capped defensively.
  const rewatches = Math.min(
    r.int(row, 'rewatchCount') ?? 0,
    MAX_REWATCHES_EXPANDED,
  );
  for (let n = 1; n <= rewatches; n++) {
    const t = new Date(new Date(watchedAt).getTime() + n * 1000);
    out.watches.push({ ...record, watchedAt: t.toISOString() });
  }
}

function extractFollow(
  row: Record<string, unknown>,
  r: ColumnResolver,
  out: ParsedExport,
): void {
  const record: NormalizedFollowRecord = {
    showTvdbId: r.int(row, 'showTvdbId'),
    showName: r.raw(row, 'showName'),
    archived: r.bool(row, 'archived'),
    followedAt: parseTimestampUtc(r.raw(row, 'followedAt')),
  };
  if (record.showTvdbId === null && record.showName === null) {
    throw new Error('Followed-show row has no show identifier');
  }
  out.follows.push(record);
}

function extractRating(
  row: Record<string, unknown>,
  r: ColumnResolver,
  out: ParsedExport,
): void {
  const raw = r.float(row, 'rating');
  if (raw === null || raw <= 0) return; // unrated rows are normal, not errors

  const rating = Math.min(10, Math.max(0, raw)); // clamp to our 0–10 scale
  const record: NormalizedRatingRecord = {
    showTvdbId: r.int(row, 'showTvdbId'),
    showName: r.raw(row, 'showName'),
    episodeTvdbId: r.int(row, 'episodeTvdbId'),
    seasonNumber: r.int(row, 'seasonNumber'),
    episodeNumber: r.int(row, 'episodeNumber'),
    rating,
    ratedAt: parseTimestampUtc(r.raw(row, 'ratedAt')),
  };
  if (record.showTvdbId === null && record.showName === null) {
    throw new Error('Rating row has no show identifier');
  }
  out.ratings.push(record);
}

function recordError(out: ParsedExport, error: RowError): void {
  if (out.errors.length < MAX_ROW_ERRORS_TRACKED) out.errors.push(error);
}