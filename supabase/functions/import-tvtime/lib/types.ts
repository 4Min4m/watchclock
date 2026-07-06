/** A single "episode watched" event, normalized from any TV Time CSV variant. */
export interface NormalizedWatchRecord {
  showTvdbId: number | null;
  showName: string | null;
  episodeTvdbId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  /** ISO-8601 UTC timestamp of the watch event. */
  watchedAt: string;
}

/** A followed show → watchlist entry. */
export interface NormalizedFollowRecord {
  showTvdbId: number | null;
  showName: string | null;
  archived: boolean;
  followedAt: string | null;
}

/** A show- or episode-level rating. */
export interface NormalizedRatingRecord {
  showTvdbId: number | null;
  showName: string | null;
  episodeTvdbId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  /** Normalized to a 0–10 scale. */
  rating: number;
  ratedAt: string | null;
}

export interface RowError {
  sourceFile: string;
  lineNumber: number;
  rawRow: Record<string, unknown>;
  reason: string;
}

/** Everything extracted from the GDPR zip, ready for the DB pipeline. */
export interface ParsedExport {
  watches: NormalizedWatchRecord[];
  follows: NormalizedFollowRecord[];
  ratings: NormalizedRatingRecord[];
  errors: RowError[];
  rowsParsed: number;
  filesScanned: string[];
}

export interface ImportSummary {
  jobId: string;
  rowsParsed: number;
  showsImported: number;
  episodesImported: number;
  watchesImported: number;
  watchlistImported: number;
  ratingsImported: number;
  rowsFailed: number;
  filesScanned: string[];
}