# Handoff update — 2027-01-02 (b): one-tap Save / Watched, and the public tracker page

Branch `claude/branch-5-tracker-page-quick-add`, built on top of the errors-and-outages branch
(`handoff-update-2027-01-02.md`): merge that one first.

## Deploy order
1. SQL: `supabase/sql/2027-01-02_mark_title_watched.sql` (safe to run before the merge, and twice).
2. Squash-merge.

## What changed
- **Browse cards** have a bookmark (watchlist) and a tick (watched): `components/media/QuickActions.tsx`.
  The tick calls `mark_title_watched`: a movie gets one watch, a show every aired regular episode.
  Ended shows become Completed, running ones stay Watching. Undo (`undo_title_watched`) removes only
  what that tap added, restores the library entry, and clears the card from followers' feeds.
  Cards stay in place after a tap; the title leaves Browse on the next visit.
- **Title pages:** the buttons sit right under the title, and the poster is smaller on phones.
- **`/tv-show-tracker`:** public, server-rendered, in the sitemap and footer. Claims only what the app
  does today; update it when that changes (imports, app stores).
- Analytics: new event `show_marked_watched { episodes }`.

## Known gap
- "Undo season" on a show page still leaves its "watched N episodes" card in followers' feeds (as before).
