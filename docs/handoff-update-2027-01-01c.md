# Handoff update — 2027-01-01 (c): the name, and the signed-out pages

Follows `handoff-update-2027-01-01b.md` (launch bugs, live since #20). Frontend only: no SQL, edge
function or cron changes.

## What changed
- **Name:** WatchClock everywhere (UI, titles, manifest, emails, README, CLAUDE.md). The styled
  version is `<Wordmark />`. Older handoffs keep the old spelling.
- **Sign in / Sign up:** sign-up links open `/login?mode=signup`, the Create account form.
- **Landing:** `UpNextPreview` shows this week's popular shows with real posters (`public-trending`,
  as /discover does). Progress is made up, so it only ever says season 1. Hidden if trending fails.
- **About and Discover:** written for viewers; the technical "under the hood" part is gone.
- **People to follow:** "312 episodes watched" instead of "Active on WatchClock".
- **Link previews:** new `og-image.png` (the old one was a stretched logo), and every public page has
  its own preview tags and canonical link.
- **Terms and Privacy** (checked against the code, not by a lawyer). Privacy was wrong or silent on:
  Sentry's masked replay on errors; posters, fonts and the Google button loading straight from TMDB
  and Google; who can see what; blocks/reports; which events PostHog gets; OMDb.

## Open
- Custom SMTP is **off**: Supabase's built-in sender delivers account emails, 2 per hour in total.
  Before promoting the app, set up SMTP, then name the provider in Privacy ("Who we share it with").
- GDPR expects the controller's name in the policy; it gives only the project and an email address.
- Owner: the name in Supabase's auth email templates/sender and on Google's consent screen.
