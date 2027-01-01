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
const ZIP_MAGIC = [0x50, 0x4b]; // "PK"

/** Loose CSV files per upload. A full export has a few dozen; more is a wrong folder. */
export const MAX_LOOSE_FILES = 50;

export const SUPPORTED_FILES_HINT =
  'Upload the .zip, or these CSV files from it: tracking-prod-records-v2.csv (episodes), ' +
  'tracking-prod-records.csv (movies) and followed_tv_show.csv (shows you follow).';

export interface UploadedFile {
  name: string;
  data: Uint8Array;
}

/** Rows that can only be judged once every file has been read. */
interface Deferred {
  /** Episode watches found in tracking-prod-records-v2.csv. */
  keyedWatches: number;
  /** Episode watches from the older tracking-prod-records.csv: v2 has the same events, so these
   *  are used only when there is no v2 data. */
  olderTracking: NormalizedWatchRecord[];
}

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
export async function parseTvTimeExport(zipBuffer: Uint8Array): Promise<ParsedExport> {
  const zip = new Uint8Array(zipBuffer);
  const csvs = listCsvEntries(zip);

  const result = emptyExport();
  const deferred: Deferred = { keyedWatches: 0, olderTracking: [] };

  for (const { name } of csvs) {
    const data = unzipSync(zip, { filter: (f) => f.name === name })[name];
    if (!data || data.length === 0) continue;
    result.filesScanned.push(name);
    await parseCsvEntry(name, data, result, deferred);
  }
  settle(result, deferred);

  if (result.filesScanned.length === 0) {
    throw new Error(
      'No CSV files found in the archive. Please upload the original, unmodified TV Time GDPR export zip.',
    );
  }

  return result;
}

function emptyExport(): ParsedExport {
  return { watches: [], movieWatches: [], follows: [], ratings: [], errors: [], rowsParsed: 0, filesScanned: [] };
}

function settle(out: ParsedExport, deferred: Deferred): void {
  if (deferred.keyedWatches > 0) return;
  for (const w of deferred.olderTracking) out.watches.push(w); // no spread: can be 100k+ rows
}

const isZip = (data: Uint8Array) => data[0] === ZIP_MAGIC[0] && data[1] === ZIP_MAGIC[1];

/**
 * Checks what was uploaded, before a job is created: one zip, or one or more loose CSV files.
 * Returns the message to show the user, or null when the upload can be read.
 */
export function checkUpload(files: UploadedFile[]): string | null {
  if (files.length === 0) return `No file received. ${SUPPORTED_FILES_HINT}`;
  if (files.length === 1 && isZip(files[0].data)) return null;
  if (files.length > MAX_LOOSE_FILES) {
    return `Please select at most ${MAX_LOOSE_FILES} files. ${SUPPORTED_FILES_HINT}`;
  }
  let total = 0;
  for (const f of files) {
    if (f.data.length === 0) return `"${f.name}" is empty.`;
    if (isZip(f.data)) return 'Upload either one .zip or the CSV files, not both together.';
    // The name alone proves nothing: text has no NUL bytes, binary files nearly always do.
    if (!/\.(csv|tsv)$/i.test(f.name) || f.data.subarray(0, 8192).includes(0)) {
      return `"${f.name}" is not a zip or CSV file. ${SUPPORTED_FILES_HINT}`;
    }
    total += f.data.length;
  }
  if (total > MAX_CSV_BYTES) {
    return `These files add up to more than the ${MAX_CSV_BYTES / 1048576} MB WatchClock can import at once.`;
  }
  return null;
}

/** Parses an upload: the export zip, or loose CSV files from an unzipped export. */
export async function parseTvTimeUpload(files: UploadedFile[]): Promise<ParsedExport> {
  const problem = checkUpload(files);
  if (problem) throw new Error(problem);
  if (isZip(files[0].data)) return await parseTvTimeExport(files[0].data);

  const result = emptyExport();
  const deferred: Deferred = { keyedWatches: 0, olderTracking: [] };
  for (const f of files) {
    result.filesScanned.push(f.name);
    await parseCsvEntry(f.name, f.data, result, deferred);
  }
  settle(result, deferred);

  if (result.watches.length + result.movieWatches.length + result.follows.length + result.ratings.length === 0) {
    throw new Error(`We found nothing to import in ${files.length === 1 ? 'this file' : 'these files'}. ${SUPPORTED_FILES_HINT}`);
  }
  return result;
}

async function parseCsvEntry(
  fileName: string,
  data: Uint8Array,
  out: ParsedExport,
  deferred: Deferred,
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

  // tracking-prod-records-v2.csv: each row's `key` says what it is.
  let keyed = false;
  const rewatchedEpisodes = new Set<string>();
  const collapsedRewatches: Array<{ watch: NormalizedWatchRecord; count: number }> = [];
  const olderTrackingFile = /tracking[-_]prod[-_]records/i.test(fileName);

  try {
    for await (const row of parser as AsyncIterable<Record<string, unknown>>) {
      lineNumber += 1;
      out.rowsParsed += 1;

      if (!resolver) {
        resolver = new ColumnResolver(Object.keys(row));
        kinds = classifyFile(fileName, resolver);
        keyed = resolver.has('recordKey') && resolver.has('showTvdbId') && kinds.has('watch_history');
      }
      if (kinds!.has('unknown') && kinds!.size === 1) return; // not a data file we understand

      if (keyed) {
        try {
          const found = extractKeyedRow(row, resolver, fileName, lineNumber, out);
          if (found) {
            deferred.keyedWatches += 1;
            if (found.rewatch) rewatchedEpisodes.add(episodeRef(found.watch));
            else if (found.rewatchCount > 0) collapsedRewatches.push({ watch: found.watch, count: found.rewatchCount });
          }
        } catch (err) {
          recordError(out, { sourceFile: fileName, lineNumber, rawRow: row,
                             reason: err instanceof Error ? err.message : 'Unknown row parsing error' });
        }
        continue;
      }

      // Tracking records mix entity types. Movies are imported (audit H4); anything else we
      // don't understand is reported, never dropped silently.
      const entityType = resolver.raw(row, 'entityType')?.toLowerCase();
      const isMovieRow = entityType === 'movie' || (kinds!.has('movie_watches') && !entityType);
      // tracking-prod-records.csv also lists what you only saved or followed (type = towatch,
      // follow, …). Those are not watches; a type we don't know is reported, not guessed.
      const recordType = resolver.has('entityType') ? resolver.raw(row, 'recordType')?.toLowerCase() : null;
      if (olderTrackingFile && recordType && !/^(re)?watch(ed)?$/.test(recordType)) {
        if (!/^(to_?watch|(un)?follow|favou?rite|like|vote)/.test(recordType)) {
          recordError(out, { sourceFile: fileName, lineNumber, rawRow: row,
                             reason: `Unsupported type '${recordType}'; row skipped` });
        }
        continue;
      }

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
          extractWatch(row, resolver, fileName, lineNumber, out, olderTrackingFile ? deferred.olderTracking : out.watches);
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

    // v2 writes every rewatch as its own row. Only when an episode has none does its
    // rewatch_count stand in for them.
    for (const { watch, count } of collapsedRewatches) {
      if (!rewatchedEpisodes.has(episodeRef(watch))) pushRewatches(watch, count, out.watches);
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

const episodeRef = (w: NormalizedWatchRecord) =>
  `${w.showTvdbId ?? w.showName}:${w.seasonNumber}:${w.episodeNumber}`;

/** One row of tracking-prod-records-v2.csv. Returns the watch it added, if it was one. */
function extractKeyedRow(
  row: Record<string, unknown>,
  r: ColumnResolver,
  fileName: string,
  lineNumber: number,
  out: ParsedExport,
): { watch: NormalizedWatchRecord; rewatch: boolean; rewatchCount: number } | null {
  const key = r.raw(row, 'recordKey')?.toLowerCase() ?? '';
  if (key.startsWith('user-series')) {
    if (r.bool(row, 'isFollowed')) extractFollow(row, r, out);
    return null;
  }
  const rewatch = key.startsWith('rewatch-episode');
  if (!rewatch && !key.startsWith('watch-episode')) return null; // totals and other counters

  const watch = readWatch(row, r, fileName, lineNumber, out);
  if (!watch) return null;
  out.watches.push(watch);
  return { watch, rewatch, rewatchCount: r.int(row, 'rewatchCount') ?? 0 };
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
  const movieName = withYear(r.raw(row, 'movieName'), r.raw(row, 'releaseYear'));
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

/** "Dune" + 2021-10-22 → "Dune (2021)", the form resolve_import_movies matches by year. */
function withYear(name: string | null, released: string | null): string | null {
  const year = /^(18[7-9]\d|19\d\d|20\d\d)\b/.exec(released ?? '')?.[1]; // 0001-01-01 = unknown
  return name && year && !/\(\d{4}\)$/.test(name) ? `${name} (${year})` : name;
}

const MAX_REWATCHES_EXPANDED = 10;

function extractWatch(
  row: Record<string, unknown>,
  r: ColumnResolver,
  fileName: string,
  lineNumber: number,
  out: ParsedExport,
  into: NormalizedWatchRecord[],
): void {
  // 2026 layout ships one row per KNOWN episode of every followed show, with
  // an is_watched flag. Unwatched rows are catalog data, not history — skip
  // them silently (they are not errors).
  if (r.has('isWatched') && !r.bool(row, 'isWatched')) return;
  const record = readWatch(row, r, fileName, lineNumber, out);
  if (!record) return;
  into.push(record);
  pushRewatches(record, r.int(row, 'rewatchCount') ?? 0, into);
}

/** The row's watch event, or null (with a row error) when it doesn't say which episode. */
function readWatch(
  row: Record<string, unknown>,
  r: ColumnResolver,
  fileName: string,
  lineNumber: number,
  out: ParsedExport,
): NormalizedWatchRecord | null {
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
    return null;
  }
  return record;
}

/**
 * Rewatches: the 2026 layout collapses them into a rewatch_count column. Expand into extra watch
 * events with DETERMINISTIC timestamps (+n seconds) so re-importing the same zip stays idempotent
 * under the (user_id, episode_id, watched_at) unique key. Capped defensively.
 */
function pushRewatches(record: NormalizedWatchRecord, count: number, into: NormalizedWatchRecord[]): void {
  for (let n = 1; n <= Math.min(count, MAX_REWATCHES_EXPANDED); n++) {
    const t = new Date(new Date(record.watchedAt).getTime() + n * 1000);
    into.push({ ...record, watchedAt: t.toISOString() });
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