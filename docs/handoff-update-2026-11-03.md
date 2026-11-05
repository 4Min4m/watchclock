# WatchClock handoff — session of 2026-11-03

Everything below is on branch **`claude/sweet-bell-0id7z7`** (not on `main`, not
deployed). Section 1 is the summary to pass on; the rest is detail.

## 1. Summary

**Done and live in the database (you ran it):**
- Status check of merges / enrichment / OMDb.
- Prison Break duplicate (5859 → 4639) merged, then `recompute_user_stats`
  for both users. Merge queue: 90 merged, 2 skipped, 0 pending.

**Done on the branch, waiting for deploy:**
| # | Change | Kind |
|---|---|---|
| A | npm is the only package manager (bun removed, 24h guard moved to `.npmrc`) | frontend/tooling |
| B | TV Time importer no longer overwrites existing shows on every import | edge fn `import-tvtime` |
| C | `/movies` redirects to Library movie mode; `/history` kept and linked from Library | frontend |
| D | Browse grid paged server-side (`browse_catalog`), library excluded server-side | SQL + frontend |
| E | Browse suggestions renew: TMDB recommendations refreshed every 14 days, weekly TMDB trending rail (TV + movies), personal movie picks | SQL + edge fn `enrich-shows` + cron + frontend |
| F | Friends → Trending this week: "n watching" removed | frontend |
| G | Show page: full status menu (Watching / Plan to watch / On hold / Completed / Dropped / Archived / Remove) | frontend |
| H | Calendar movie mode: release dates of library movies; weekly refresh now also re-checks upcoming movies' dates | SQL + frontend |
| I | Local test setup: `supabase/schema/test_shim.sql` + git-ignored schema dumps | tooling |

**Remaining (not started unless asked):**
1. **Calendar dates one day early for some shows** (see §5): our code is
   correct; TMDB stores the origin-country (US) date with no time, and US
   evening releases land the next day in your time zone. Fix needs air
   *times* from another source (TVmaze `airstamp`) — proposal only.
2. **Profile stats drift** (see §6): fix the two stats triggers or add a
   periodic recompute. Highest-value follow-up.
3. Small: `recompute_user_stats` callable by anyone for anyone; 3 shows with
   `imdb_id = ''`; 8 movie rows holding a TVDB id; Profile page "watch time"
   is TV-only while the Dashboard in movie mode adds movie minutes.
4. Parked list unchanged (importer movie gap, Year in Review, Phase-3
   backlog, Friends/Profile/Import/Settings redesigns).

## 2. Deploy order

Run each SQL file whole in the Supabase SQL editor, in this order:
1. `supabase/sql/2026-11-03_browse_catalog.sql`
2. `supabase/sql/2026-11-03_recs_trending_movie_picks.sql`
3. `supabase/sql/2026-11-03_movie_calendar.sql`

Then the edge functions:
```bash
supabase functions deploy import-tvtime
supabase functions deploy enrich-shows
```
Then the cron jobs (after `enrich-shows` is deployed):
4. `supabase/sql/2026-11-03_cron_recs_trending.sql` — creates `recs-refresh`
   (twice an hour) and `tmdb-trending-weekly` (Mon 03:41 UTC) by copying the
   existing `enrich-shows-every-minute` job's command, so no secret is pasted.
   Check `template_found: true` in its output. To fill the trending rail
   right away instead of waiting for Monday, run once:
   `select cron.schedule('tmdb-trending-now', '* * * * *', command) from cron.job where jobname = 'tmdb-trending-weekly';`
   then after a minute `select cron.unschedule('tmdb-trending-now');`.

Last, the frontend: **squash-merge** the branch into `main` (an early commit,
`d2bd735`, briefly contained the schema dump; squashing keeps it out of
`main`'s history). The frontend calls the new SQL functions, so the SQL must
be live first. Until the trending job has run, Browse shows the old rails
(Popular on WatchClock / New in movies) as fallback.

## 3. What each change does

**A. npm only.** Vercel installs with `npm ci` from `package-lock.json`; bun's
lockfile had drifted (220 of 551 shared packages at other versions, e.g. vite
8.1.4 vs 8.0.16). `.npmrc` has `min-release-age=1` + the four `@lovable.dev/*`
exclusions. Needs **npm ≥ 11.21** locally (npm 10 silently ignores it); `npm
ci` never applies it, so production is protected by the lockfile.

**B. Importer.** The TVDB upsert used merge-duplicates: every import rewrote
`name`/`metadata_source` of every existing show and set
`needs_enrichment=true`, re-queuing the importer's whole library for
TMDB/OMDb (and un-parking merge-duplicate shells). Now it inserts only new
TVDB ids (`ON CONFLICT DO NOTHING`) and looks up ids for the whole batch.
Verified against the schema: zero changes to existing rows.

**C. Routes.** `/movies` duplicated Library movie mode → redirect to
`/watchlist?mode=movie`. `/history` is the only watch timeline and the only
place to delete one watch event, so it stays; the Library header links to it.

**D. Browse grid.** Was: download every postered title (`select *`, ~2 MB per
mode) + library ids, filter in the browser. Now `browse_catalog(mode, genre,
sort, query, limit, offset)` returns one page (60) of exactly the card's
columns, library excluded, plus `total` and `hidden_matches` (for "N matching
titles are already in your Library"). ~10 ms per page. Genre chips from
`browse_catalog_genres`.

**E. Suggestions that renew.** Root cause of "suggestions never change":
`show_recommendations` was seeded once (204 edges) and nothing ever wrote to
it. Now:
- `recs_refresh` job: for library titles not checked in 14 days, asks TMDB for
  `/recommendations` and replaces that title's TMDB edges (`origin='tmdb'`);
  seeded edges kept. Only links titles already in the catalog (creating
  shells here could add 15k+ titles for one big library).
- `trending_import` job (weekly): TMDB's trending TV + movies →
  `tmdb_trending`; titles not in the catalog are added and enriched by the
  regular cron. Browse shows "Trending this week" in both modes.
- Movie mode "For you": `get_movie_picks` — TMDB edges from movies you
  watched, same director, genre affinity, rating. (`jit=off` on it: JIT
  compile cost 1.4 s on a 30 ms query.)
- "Popular on WatchClock" (activity-based) is now only a fallback: with a
  handful of users, TMDB's trending list is the meaningful signal.

**F–H.** See table. Movie calendar dates are TMDB's primary release date
(usually first theatrical release), not the streaming date.

## 4. How "Episodes watched" and "Time watched" are calculated

- **Episodes watched** = number of *distinct* episodes in your watch history,
  across all shows, specials included. Rewatches count once.
- **Time watched** (TV) = sum of those episodes' runtimes; 45 min when an
  episode has no runtime. Movies are counted separately (`Movies watched`,
  movie minutes); the Dashboard in movie mode shows TV + movie minutes, the
  Profile page shows TV only.
- **Stopping a show does not change them.** Dropped, On hold, Archived, or
  even removed from the library: the watch history stays, so the episodes and
  minutes keep counting. They only go down if you un-mark episodes.
- They are stored counters on your profile, updated by a trigger on every
  watch. Known drift — see §6.

## 5. Calendar shows some episodes a day early

Our code is not shifting dates: `get_calendar` returns TMDB's `air_date` as a
plain date and the page renders it as a local calendar day (no UTC parsing).
TMDB stores the **origin-country date with no time**. A US streaming release
on Tuesday evening (Pacific) is Wednesday morning in Iran/Europe, so TMDB's
"Nov 3" is your Nov 4. To confirm for VisionQuest:

```sql
select json_build_object(
  'shows', (select json_agg(json_build_object('id', id, 'name', name, 'tmdb_id', tmdb_id, 'networks', networks,
                                              'last_enriched', enriched_at::date))
              from shows where name ilike '%vision%quest%'),
  'episodes_around_now', (select json_agg(json_build_object('s', e.season_number, 'e', e.episode_number,
                                  'name', e.name, 'air_date', e.air_date, 'weekday', to_char(e.air_date, 'Dy'))
                                  order by e.air_date)
              from episodes e join shows s on s.id = e.show_id
             where s.name ilike '%vision%quest%'
               and e.air_date between current_date - 14 and current_date + 28)
) as visionquest;
```
If `air_date` says Tue 2026-11-03, that's TMDB's US date. Proper fix
(proposal): during enrichment, fetch the episode's exact release timestamp
from TVmaze (`airstamp`, UTC) for upcoming episodes, store it, and let the
calendar convert it to your local day; fall back to TMDB's date when TVmaze
has none. A one-off "+1 day" setting would be wrong for shows released in
the morning US time (e.g. Netflix 00:00 PT is 11:30 in Tehran, same day).

## 6. Known issues (found this session, not fixed)

- **Profile stats drift.** `sync_stats_on_watch` adds an episode only when it
  is the user's first row for it; if one insert carries two rows for the same
  user/episode (bulk import of rewatches), neither counts. Minutes also drift
  when enrichment later corrects runtimes (movies have a runtime-delta
  trigger, episodes don't). Measured: −55/−84 episodes, +38,920/−3,671
  minutes for the two users before `recompute_user_stats` fixed them.
- **`recompute_user_stats(p_user_id)`** is SECURITY DEFINER, executable by
  `anon`/`authenticated`, with no caller check: anyone can trigger a recompute
  for anyone (correct result, so load rather than corruption).
- **3 shows with `imdb_id = ''`** (e.g. 4571 DAHMER) never get OMDb ratings:
  enrichment stores `''` instead of null.
- **8 movie rows hold a `tvdb_id`** (e.g. 5698 Death Note 2017, 325882). If a
  TV Time export lists that id with episodes, the import fails on
  `trg_episodes_not_movie`. Belongs with the parked importer movie gap.
- **`preview_show_merge` matches episodes by number only**: if two rows
  number seasons differently it still says `clean`. Compare season sizes and
  watch dates before merging (done for Prison Break: identical).

## 7. Corrections to the previous handoff

- **§2 "phantom tsc errors" was wrong.** They were real type errors: routes
  whose `validateSearch` required search params made every bare `<Link>` fail
  to type-check. Fixed by typing the input as optional with
  `SearchSchemaInput` (`src/routes/_app.tsx`, `src/routes/_app/watchlist.tsx`).
  Vercel strips types without checking, so `npx tsc --noEmit` is the only
  type gate.
- **Vercel uses npm**, not bun (see A).

## 8. Reference: data machinery

**Duplicates (nothing merges automatically).** `shows` is unique on
`(type, tmdb_id)` and on `tvdb_id`. Enrichment (or `set_show_tmdb`) that
resolves a shell to a TMDB title another row holds queues it in
`show_merge_queue` and parks the shell (`needs_enrichment=false`,
`enrichment_error='duplicate_of:…'`).
- `set_show_tmdb(id, tmdb_id, type)` — pin a row to a TMDB title by hand
  (queues a merge if another row holds it).
- `preview_show_merge(dup, canonical)` — jsonb with `clean`, `blockers`,
  counts (history, duplicates to drop, watchlist, favorites, ratings).
- `merge_duplicate_show(dup, canonical)` — moves all user data (history
  deduped only on identical `watched_at`), re-parents unmatched specials,
  hands over the TVDB id or records it in `show_tvdb_aliases`, deletes the
  dup, logs every touched row in `show_merge_log`. **Follow with
  `recompute_user_stats`** for every user with history on the canonical.
- `merge_queued_shows()` — runs all pending rows, each isolated.
- `show_tvdb_aliases` — merged-away TVDB ids → survivor; the importer reads it.

**OMDb.** Enrichment fetches awards + IMDb/RT/Metacritic ratings;
`omdb_checked_at` marks rows OMDb answered for. Backfill finished (3,675 of
3,678 checked, 3,592 rated); its cron job no longer exists.

**Cron jobs** (after this deploy): `enrich-shows-every-minute`,
`reenrichment-refuel-weekly` (now also re-checks upcoming movies),
`recs-refresh`, `tmdb-trending-weekly`.

**Local DB testing.** Download the structure-only dump from the "Schema dump"
GitHub Action into `supabase/schema/baseline_<date>.sql` (git-ignored), then:
```bash
createdb test && psql -d test -f supabase/schema/test_shim.sql \
              && psql -d test -f supabase/schema/baseline_2026-10-12.sql
```
Apply the `supabase/sql/2026-11-03_*.sql` files on top (they post-date the
2026-10-12 dump), load fixtures through the real triggers, and test as
`set role authenticated; set request.jwt.claim.sub = '<uuid>';`.
