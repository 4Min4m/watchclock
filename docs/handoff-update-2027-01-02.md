# Handoff update — 2027-01-02: errors and outages

Follows `handoff-update-2027-01-01d.md` (live since #23). Frontend only: no SQL, functions or cron.

## What changed
- **Outages no longer look like lost data.** When the database was unreachable (or the device offline),
  pages showed "Your library is empty", "0 titles tracked", "Profile not found". Every main page now
  says it couldn't load, with Try again and Report a problem (`LoadError`).
  **Rule for new pages:** check `loadFailed(query)` (`src/lib/load-error.ts`) before any empty state.
- **Title pages** also refuse to show if the watched list fails: episodes looked unwatched, and
  ticking one would have logged it twice. **Settings** can't be saved before the profile has loaded
  (it would have saved blanks).
- **Full-page screens** (`FullPageError`): crash, service down, offline. An expired session during an
  outage shows "We'll be right back" after 12 s instead of a blank page.
- **Offline page** (`public/offline.html`, cached by `sw.js`, nothing else is cached). Bump `CACHE` in
  `sw.js` after editing it.
- `/u/<name>` answers 500 during an outage instead of a "not found" page that search engines may drop.
- Only React Query retries reads now (`db.retry: false`); two layers meant 35 s before an error.
- **Admin:** "Clear profile" and "Remove comment" ask first.

## Limits
- There is no separate status page: if Vercel itself is down, nothing of ours can be shown.
