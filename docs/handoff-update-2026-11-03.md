# Handoff update — 2026-11-03

Paste into the handoff doc (or keep alongside it). Corrections first, then the
state of the data machinery, then what changed on branch
`claude/sweet-bell-0id7z7`.

## Corrections

- **§2 "phantom tsc errors" — the diagnosis was wrong.** The errors were real
  type errors, not editor/tooling noise. They came from routes whose
  `validateSearch` declared required search params, so every bare
  `<Link to="...">` failed to type-check. Fixed by typing the input as
  optional with `SearchSchemaInput` (see `src/routes/_app.tsx`,
  `src/routes/_app/watchlist.tsx`). Vercel strips types without checking
  them, so `npx tsc --noEmit` is the only type gate — run it before every
  frontend handover.
- **Vercel installs with npm** (`npm ci` from `package-lock.json`), not bun.
  bun was removed on 2026-11-03 (its lockfile had drifted: 220 of 551 shared
  packages at different versions). npm is now the only package manager.
  The 24h supply-chain guard moved from `bunfig.toml` to `.npmrc`
  (`min-release-age=1` plus four `@lovable.dev/*` exclusions). It needs
  **npm ≥ 11.21** locally — npm 10 silently ignores it. `npm ci` never applies
  it, so production is protected by the lockfile; the guard matters when the
  lockfile changes (`npm install` / `npm update`).

## Schema baseline (local testing)

- The **Schema dump** GitHub Action produces a structure-only dump of
  `public` (no rows). Save it as `supabase/schema/baseline_<date>.sql`; it is
  git-ignored on purpose (RLS policies and function bodies stay out of git).
- `supabase/schema/test_shim.sql` (committed) stands in for what Supabase
  manages: roles (`anon`, `authenticated`, `service_role`), `auth.users`,
  `auth.uid()` (reads `request.jwt.claim.sub`), `pg_trgm`, `citext`, and
  minimal `cron` / `net` tables.
  ```bash
  createdb test && psql -d test -f supabase/schema/test_shim.sql \
                && psql -d test -f supabase/schema/baseline_2026-10-12.sql
  ```
  Then load fixtures through the real triggers, and test as the real role:
  `set role authenticated; set request.jwt.claim.sub = '<uuid>';`.
- Objects created after the dump date are missing until the Action is re-run.
  Since 2026-10-12: `browse_catalog`, `browse_catalog_genres`
  (`supabase/sql/2026-11-03_browse_catalog.sql`).
- New SQL lives in `supabase/sql/<date>_<name>.sql` (there is no migration
  runner; it is applied by hand in the SQL editor).

## Data machinery

### Duplicate shows (nothing merges automatically)

- **Uniqueness:** `shows` is unique on `(type, tmdb_id)` (partial, tmdb_id not
  null) and on `tvdb_id`.
- **Detection → `show_merge_queue`** (`dup_id`, `canonical_id`, `tmdb_id`,
  `media`, names, `status` ∈ pending / needs_review / merged / skipped /
  failed, `note` jsonb). Enrichment queues a dup when a shell resolves to a
  TMDB title another row already holds and parks the shell
  (`needs_enrichment=false`, `enrichment_error='duplicate_of:<id> …'`).
- **`set_show_tmdb(show, tmdb_id, type)`** pins a row to a TMDB title by hand:
  if another row already holds it, it queues a merge instead; otherwise it
  sets tmdb/type and re-queues enrichment (type flips with episodes are
  refused by `trg_shows_type_flip_guard`).
- **`preview_show_merge(dup, canonical)`** → jsonb with `clean`, `blockers`,
  episode counts, `history_rows`, `history_duplicates_to_drop`, watchlist /
  favorites / ratings / movie-watch counts. Blocks on: dup episodes with user
  data that have no S/E match on the canonical; any movie watches on the dup;
  canonical with no episodes while the dup has history.
  **Limitation:** it matches episodes by season/episode *number* only. If the
  two rows number seasons differently (e.g. a revival as S1 vs S5), it still
  reports `clean` and history lands on the wrong episodes. Before merging,
  compare per-season episode counts and watch dates on both sides.
- **`merge_duplicate_show(dup, canonical)`** — one transaction: moves history
  (dropping only rows identical on user/episode/`watched_at`), ratings,
  comments, reactions, votes, activities, watchlist (newest status wins,
  earliest `added_at` kept), favorites, recommendations; re-parents unmatched
  season-0 specials; hands the dup's `tvdb_id` to the canonical, or records it
  in `show_tvdb_aliases`; deletes the dup; logs every touched row (with its
  prior state) in `show_merge_log`; marks the queue row `merged`.
- **`merge_queued_shows()`** runs every `pending` row, each in its own
  subtransaction; unclean previews become `needs_review`, errors `failed`.
- **`show_tvdb_aliases`** maps merged-away TVDB ids to the surviving show. The
  importer reads it before upserting, so re-imports land on the survivor.
- **Always follow a merge with `recompute_user_stats(user)`** for every user
  with history on the canonical. The merge adjusts profile stats by delta, so
  any existing drift carries through (see Known issues).
- **State 2026-11-03:** 90 merged (latest: Prison Break 5859 → 4639), 2 skipped
  (Gravity Falls Shorts, Taxi Driver IL — different shows, not on TMDB),
  0 pending.

### OMDb backfill

- Enrichment calls OMDb for awards and IMDb/RT/Metacritic ratings
  (`awards_summary`, `external_ratings`). `shows.omdb_checked_at` marks rows
  OMDb has answered for (a "no entry" answer counts); a quota hit or missing
  key writes nothing, so it is retried.
- Rows enriched before OMDb was wired in were filled by
  `enrich-shows?mode=omdb_backfill` (`omdb_backfill_candidates`, library
  titles first, 15 per call, stops on the first quota error).
- **State 2026-11-03: complete** — 0 candidates; 3,675 of 3,678 rows with an
  IMDb id checked, 3,592 with ratings. No `omdb-backfill` cron job exists
  anymore (jobs: `enrich-shows-every-minute`, `reenrichment-refuel-weekly`).
- The 3 rows left have `imdb_id = ''` (e.g. 4571 DAHMER): enrichment stores an
  empty string instead of null, and candidates skip `''`.

## Known issues found 2026-11-03 (not fixed)

- **Profile stats drift.** `sync_stats_on_watch` counts an episode only when
  it is the user's first row for it; when one statement inserts two rows for
  the same user/episode (bulk import of rewatches), neither counts. Minutes
  also drift when enrichment later corrects episode runtimes (there is a
  runtime-delta trigger for movies, none for episodes). Measured before the
  fix: −55 / −84 episodes, +38,920 / −3,671 minutes for the two users;
  `recompute_user_stats` corrected both. Both triggers need fixing, or
  stats need a periodic recompute.
- **`recompute_user_stats(p_user_id)`** is SECURITY DEFINER and executable by
  `anon`/`authenticated` with no `auth.uid()` check — anyone can trigger a
  recompute for anyone (result is correct, so it is load, not corruption).
- **8 movie rows hold a `tvdb_id`** (e.g. 5698 Death Note 2017, 325882). If a
  TV Time export lists that id with episodes, the episode insert hits
  `trg_episodes_not_movie` and fails the import. Belongs with the parked
  importer movie gap.

## Changes on `claude/sweet-bell-0id7z7` (2026-11-03)

| Commit | What | Deploy |
|---|---|---|
| test shim + `.gitignore` | `supabase/schema/test_shim.sql`; dumps git-ignored | — |
| npm only | `bun.lock`/`bunfig.toml` removed, `.npmrc` guard, README | frontend |
| import-tvtime | tvdb upsert is now insert-if-new (`ignoreDuplicates`) + id lookup: existing shows keep their enriched name/metadata and aren't re-queued for enrichment on every import | edge function |
| /movies, /history | `/movies` → redirect to `/watchlist?mode=movie`; `/history` kept (only watch timeline + per-watch delete) and linked from the Library header | frontend |
| Browse | `browse_catalog` / `browse_catalog_genres` RPCs; `/shows` pages server-side (60 per "Load more"), library excluded server-side, only ShowCard columns | SQL, then frontend |

**Deploy order:** SQL (`supabase/sql/2026-11-03_browse_catalog.sql` in the SQL
editor) → edge function (`supabase functions deploy import-tvtime`) →
frontend (merge to `main`). The frontend's Browse page calls the new RPCs, so
the SQL must be live first.

Note: an earlier commit on this branch (`d2bd735`) briefly contained the
schema dump; a later commit removed it. Squash-merge the branch so it never
enters `main`'s history.
