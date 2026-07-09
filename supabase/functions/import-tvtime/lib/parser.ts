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
  NormalizedRatingRecord,
  NormalizedWatchRecord,
  ParsedExport,
  RowError,
} from './types.ts';

const MAX_ROW_ERRORS_TRACKED = 1_000;

function isCsvEntry(name: string, data: Uint8Array): boolean {
  if (data.length === 0) return false;
  if (name.startsWith('__MACOSX/') || name.split('/').pop()?.startsWith('.')) return false;
  return /\.(csv|tsv)$/i.test(name);
}

/**
 * Parses a TV Time GDPR export zip into normalized records.
 *
 * Each CSV is streamed row-by-row through `csv-parse` (constant memory per
 * row, tolerant of ragged rows/BOM/quoting quirks). Malformed rows are
 * recorded as errors and skipped — a single bad line never aborts a
 * 40k-episode migration.
 */
export async function parseTvTimeExport(zipBuffer: Buffer): Promise<ParsedExport> {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(zipBuffer));
  } catch (err) {
    throw new Error(
      `File is not a readable zip archive: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const result: ParsedExport = {
    watches: [],
    follows: [],
    ratings: [],
    errors: [],
    rowsParsed: 0,
    filesScanned: [],
  };

  for (const [name, data] of Object.entries(entries)) {
    if (!isCsvEntry(name, data)) continue;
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

      // Some export variants mix movies into tracking records — skip them.
      const entityType = resolver.raw(row, 'entityType')?.toLowerCase();
      if (entityType && entityType !== 'episode' && entityType !== 'tv_show') continue;

      try {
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