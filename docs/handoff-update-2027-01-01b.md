# Handoff update — 2027-01-01 (b): launch bugs

Builds on `handoff-update-2027-01-01.md`. TV Time shut down on 15 July 2026 and new exports can't
be made, so WatchClock is a TV & movie tracker first; TV Time is only "still have your export? It
imports in one go". This replaces the "TV Time alternative" page idea in that file's §5.1.

## What changed
- **Login:** errors are readable; "check your email" and "account already exists" are notices.
- **Google button:** its container is `color-scheme: light` (a frame whose scheme differs from the
  page's gets an opaque white background); label fixed to English.
- **People to follow:** new users get active members; blocks (both ways), suspended users and users
  without a username are left out; shown on phones too. Signed-out callers can't call it.
- **Copy:** no "request your export" anywhere.
- **Importer:** accepts loose CSV files as well as the zip, and reads the real 2026 files:
  - `tracking-prod-records-v2.csv`: `s_id`, `s_no`/`ep_no`, `ep_id`; the `key` column says what a
    row is. Before, rows with only `s_no`/`ep_no` were dropped (3 of 9 past imports).
  - `tracking-prod-records.csv`: `towatch`/`follow` movies are no longer imported as watched. Its
    episodes are used only when there is no v2 data.
  - `tvtime-movies-*.csv` is movies (was read as shows to follow); comment and vote files are ignored.

## Deploy order
1. SQL: `supabase/sql/2027-01-01_follow_suggestions.sql`.
2. Edge function: `supabase functions deploy import-tvtime`.
3. Squash-merge. (The new import page needs the new function: the old one refuses CSV files.)

## Known limits
- `rows_failed` counts at most 1,000 errors per import.
- Movies and shows saved "for later" in TV Time are skipped, not added to the library.
- Series ratings (`tv_show_rate.csv`) are reportedly on a 0.5–5 scale; we store them unscaled on our
  0–10 scale. Not checked against a real file.
