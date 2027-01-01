/**
 * TV Time shipped several GDPR export formats over the years (e.g.
 * `seen_episode.csv`, `tracking-prod-records.csv`, `followed_tv_show.csv`,
 * `user_tv_show_data.csv`), and header names drifted between them. Instead of
 * hard-coding one layout, we resolve semantic fields through an alias table
 * and classify each file by BOTH filename pattern and header signature, so an
 * unrecognized filename with recognizable columns still imports correctly.
 */

export type SemanticField =
  | 'showTvdbId'
  | 'showName'
  | 'episodeTvdbId'
  | 'seasonNumber'
  | 'episodeNumber'
  | 'watchedAt'
  | 'isWatched'
  | 'rewatchCount'
  | 'followedAt'
  | 'archived'
  | 'rating'
  | 'ratedAt'
  | 'entityType'
  | 'movieName'
  | 'movieId'
  | 'releaseYear'
  | 'recordKey'
  | 'recordType'
  | 'isFollowed';

const COLUMN_ALIASES: Record<SemanticField, string[]> = {
  showTvdbId: ['tv_show_id', 'series_id', 'show_id', 'tvdb_show_id', 'series_tvdb_id', 's_id'],
  showName: ['tv_show_name', 'series_name', 'show_name', 'show_title', 'title'],
  episodeTvdbId: ['episode_id', 'tvdb_episode_id', 'ep_id', 'entity_id'],
  seasonNumber: ['episode_season_number', 'season_number', 'season', 's_number', 's_no'],
  episodeNumber: ['episode_number', 'episode_num', 'number', 'e_number', 'episode', 'ep_no'],
  watchedAt: ['watched_at', 'created_at', 'date_watched', 'watch_date', 'updated_at'],
  isWatched: ['is_watched', 'watched'],
  rewatchCount: ['rewatch_count', 'rewatches'],
  followedAt: ['created_at', 'followed_at', 'added_at'],
  archived: ['archived', 'is_archived'],
  rating: ['rating', 'user_rating', 'score', 'stars'],
  ratedAt: ['created_at', 'rated_at', 'updated_at'],
  entityType: ['entity_type', 'type'],
  // Movies (audit H4). Assumed from the entity_type/entity_id layout of tracking records; a
  // movie row without a usable name is reported as a row error naming the columns it had.
  movieName: ['movie_name', 'movie_title', 'film_name', 'title', 'name', 'tv_show_name'],
  movieId: ['movie_id', 'tvdb_movie_id', 'tvtime_movie_id', 'entity_id'],
  releaseYear: ['year', 'release_year', 'release_date'],
  // tracking-prod-records-v2.csv: what a row is, e.g. "watch-episode-…", "user-series-…".
  recordKey: ['key'],
  // tracking-prod-records.csv: watch / rewatch / towatch / follow (next to entity_type).
  recordType: ['type'],
  isFollowed: ['is_followed'],
};

/** tracking-prod-records-v2.csv has two sets of these columns and fills either one, row by row,
 *  so an empty cell falls through to the next alias present in the file. */
const PER_ROW_FALLBACK: ReadonlySet<SemanticField> = new Set([
  'showTvdbId', 'episodeTvdbId', 'seasonNumber', 'episodeNumber',
]);

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/^\uFEFF/, '').trim().replace(/[\s\-.]+/g, '_');
}

function cell(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === '' || s.toLowerCase() === 'null' ? null : s;
}

/**
 * Maps semantic fields → actual header names present in one CSV file.
 * Built once per file, then row extraction is O(1) per field.
 */
export class ColumnResolver {
  private readonly map = new Map<SemanticField, string>();
  private readonly fallbacks = new Map<SemanticField, string[]>();

  constructor(headers: string[]) {
    const normalizedToOriginal = new Map<string, string>();
    for (const h of headers) normalizedToOriginal.set(normalizeHeader(h), h);

    for (const [field, aliases] of Object.entries(COLUMN_ALIASES) as [
      SemanticField,
      string[],
    ][]) {
      const present = aliases.flatMap((alias) => normalizedToOriginal.get(alias) ?? []);
      if (present.length === 0) continue;
      this.map.set(field, present[0]);
      if (PER_ROW_FALLBACK.has(field)) this.fallbacks.set(field, present.slice(1));
    }

    // 2026 export layout: `series_tvdb_id` is the show id and a bare
    // `tvdb_id` column is the EPISODE's tvdb id. Only apply this mapping
    // when both are present — in older layouts a bare `tvdb_id` means the
    // show, and mapping it to episodeTvdbId there would corrupt watch rows.
    if (
      !this.map.has('episodeTvdbId') &&
      normalizedToOriginal.has('series_tvdb_id') &&
      normalizedToOriginal.has('tvdb_id')
    ) {
      this.map.set('episodeTvdbId', normalizedToOriginal.get('tvdb_id')!);
    }
  }

  has(field: SemanticField): boolean {
    return this.map.has(field);
  }

  raw(row: Record<string, unknown>, field: SemanticField): string | null {
    const col = this.map.get(field);
    if (!col) return null;
    const first = cell(row[col]);
    if (first !== null) return first;
    for (const other of this.fallbacks.get(field) ?? []) {
      const s = cell(row[other]);
      if (s !== null) return s;
    }
    return null;
  }

  int(row: Record<string, unknown>, field: SemanticField): number | null {
    const s = this.raw(row, field);
    if (s === null) return null;
    const n = Number.parseInt(s, 10);
    return Number.isFinite(n) ? n : null;
  }

  float(row: Record<string, unknown>, field: SemanticField): number | null {
    const s = this.raw(row, field);
    if (s === null) return null;
    const n = Number.parseFloat(s.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  bool(row: Record<string, unknown>, field: SemanticField): boolean {
    const s = this.raw(row, field)?.toLowerCase();
    return s === '1' || s === 'true' || s === 'yes' || s === 't';
  }
}

export type FileKind = 'watch_history' | 'movie_watches' | 'followed_shows' | 'ratings' | 'unknown';

const FILENAME_PATTERNS: Array<{ kind: FileKind; pattern: RegExp }> = [
  { kind: 'watch_history', pattern: /(seen_episode|tracking[-_]prod[-_]records|watch(ed)?[-_]?histor|series[-_]episodes)/i },
  { kind: 'movie_watches', pattern: /(seen[-_]movie|watched[-_]movie|tvtime[-_]movies|movie[-_]?(watch|histor|tracking))/i },
  { kind: 'followed_shows', pattern: /(followed[-_]tv[-_]show|watch[-_]?list|following)/i },
  { kind: 'ratings', pattern: /(^|\/)ratings?\b|user[-_]tv[-_]show[-_]data/i },
];

/** Files about comments, votes, etc. Their columns (a show or episode id and a date) look like
 *  watches or follows, but commenting on an episode isn't watching it. */
const NOT_TRACKING_DATA = /(comment|vote|reaction|emotion|notification|message|badge)/i;

/**
 * Classify a CSV by filename first, then fall back to its header signature.
 * A file may be processed as more than one kind (e.g. `user_tv_show_data.csv`
 * carries follow state AND ratings) — hence the returned Set.
 */
export function classifyFile(fileName: string, resolver: ColumnResolver): Set<FileKind> {
  const kinds = new Set<FileKind>();

  for (const { kind, pattern } of FILENAME_PATTERNS) {
    if (pattern.test(fileName)) kinds.add(kind);
  }
  const baseName = fileName.split('/').pop() ?? fileName;
  if (NOT_TRACKING_DATA.test(baseName)) return kinds.size > 0 ? kinds : new Set<FileKind>(['unknown']);

  // Header-signature fallbacks / augmentation.
  const looksLikeShowRow = resolver.has('showTvdbId') || resolver.has('showName');
  const looksLikeEpisodeRow =
    resolver.has('episodeTvdbId') ||
    (resolver.has('seasonNumber') && resolver.has('episodeNumber'));

  const looksLikeMovieFile =
    resolver.has('movieId') && !looksLikeEpisodeRow && /movie/i.test(fileName);
  if (looksLikeEpisodeRow && resolver.has('watchedAt')) kinds.add('watch_history');
  if (looksLikeMovieFile && resolver.has('watchedAt')) kinds.add('movie_watches');
  if (resolver.has('rating') && looksLikeShowRow) kinds.add('ratings');
  if (
    kinds.size === 0 &&
    looksLikeShowRow &&
    !looksLikeEpisodeRow &&
    (resolver.has('followedAt') || resolver.has('archived'))
  ) {
    kinds.add('followed_shows');
  }

  if (kinds.size === 0) kinds.add('unknown');
  return kinds;
}

/**
 * TV Time timestamps are `YYYY-MM-DD HH:mm:ss` in UTC (no zone suffix).
 * `new Date()` would interpret that as *local* time, silently shifting every
 * watch event — the exact bug that breaks competitor importers. We therefore
 * parse the pattern explicitly as UTC, then fall back to native parsing for
 * ISO strings.
 */
export function parseTimestampUtc(value: string | null): string | null {
  if (!value) return null;
  const s = value.trim();

  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(s);
  if (m) {
    const [, y, mo, d, h, mi, sec] = m;
    const ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +sec);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) {
    const [, y, mo, d] = dateOnly;
    const ms = Date.UTC(+y, +mo - 1, +d);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}