# WatchClock handoff — sessions of 2026-12-04 → 2027-01-01

Start here in a new chat, after `CLAUDE.md`. It builds on `docs/handoff-update-2026-12-04.md`
(the state at launch readiness; its §4 checks and §5 lessons still apply) and
`docs/handoff-update-2026-12-29.md` (admin dashboard and Google button, in detail).

## 1. Where things stand
- **Live:** https://watchclockapp.vercel.app. `main` is at `cde2f66` (#19). Everything below is
  merged. No branch is open.
- **The repo is public** since late December 2026. GitHub Actions minutes ran out on ~Dec 15; public
  repos get free minutes, and backups, health checks and CI run again. The full git history was
  scanned for secrets before going public: none were found (only the project ref and pooler host
  appear, with no password). This also closes audit item L4.
- **Not publicly launched yet.** The launch plan starts 2027-01-04 (see §4).

## 2. What shipped since 2026-12-04
| PR | What |
|---|---|
| #15 | ESLint 10 (+ react-hooks 7, globals 17). |
| #16 | Weekly health check: `.github/workflows/health.yml` runs `scripts/health-check.sh` + `supabase/sql/checks/weekly_health.sql` every Monday; any warn/alert fails the run, and GitHub emails the owner. |
| #17 | PostHog analytics: typed event plan in `src/lib/analytics.ts` (sign-up, watch, import, follow, ...); opt-in consent banner; fixed a reset on every page load. `VITE_POSTHOG_KEY` is set in Vercel; the PostHog project is in the **US** region. |
| #18 | `/admin`: Overview (users, active, 30-day chart, DB size vs 500 MB), Announcements (post with preview + confirm, list, delete), Moderation. SQL: `supabase/sql/2026-12-29_admin_dashboard.sql`. |
| #19 | Google's own sign-in button (Google Identity Services + `signInWithIdToken` with a nonce), so Google's popup names the site instead of `<ref>.supabase.co`. Falls back to the old redirect flow when `VITE_GOOGLE_CLIENT_ID` is unset or Google's script can't load. |

## 3. Owner to-dos (check these first in a new chat)
1. **Admin:** confirm `2026-12-29_admin_dashboard.sql` was run in the SQL editor (the Overview
   tab errors without it) and that the owner's account is in `platform_admins` (query in the
   chat of 2026-12-29; `insert ... select id from profiles where username = ...`).
2. **Google button setup** (steps in `handoff-update-2026-12-29.md`, "Settings (owner)"):
   - Google Cloud: the site as an Authorized JavaScript origin;
   - Supabase: the client ID in the Google provider's Client IDs, "Skip nonce checks" off;
   - Vercel: `VITE_GOOGLE_CLIENT_ID`, then redeploy;
   - optional: consent-screen branding (name, logo, support email).
   Then test in a private window. **Not yet verified against the real Google popup.** If it still
   shows supabase.co, get the exact wording.

## 4. Launch and marketing (not code)
- **Launch plan:** artifact https://claude.ai/artifact/5meT1zjBZHKmWcDu5Puj4J. Campaign from
  4 Jan to 7 Feb 2027: week 0 soft launch, then weekly themes, with posts, captions and a weekly
  metrics check.
- **Launch kit** (the owner has the zip): plan (HTML + MD), 7 Canva visuals, a Muse prompt for
  running the Instagram page, and profile logos (`profile-c-bold.png` recommended).
- **Channels:** a new English Instagram account. The owner's existing YouTube channel
  "Aminam Show" (Farsi, about movies) will introduce it in Farsi first; an English YouTube only if
  the project grows globally. Before the Farsi video, check that the site and sign-in work from
  Iran (Google may be blocked there; the fallback and email sign-in matter).
- **Weekly (Mondays):** the health-check email; `/admin` Overview; PostHog funnel (sign-up →
  first watch → import).

## 5. Open items, in suggested order
1. **"TV Time alternative" SEO page** (recommended next): a public, server-rendered landing page
   for people searching for a TV Time replacement, with import steps. Add it to the sitemap.
2. **Name spelling:** decide "WatchClock" vs "Watch'Clock" and make the app, meta tags, emails
   and marketing consistent.
3. **CSP enforce:** still report-only. After a quiet week in Sentry (now including the Google
   button), set `CSP_ENFORCE = true` in `src/lib/security-headers.ts`.
4. **Dependency updates:** the list in `handoff-update-2026-12-04.md` §3.4, minus ESLint (done).
   One per branch.
5. **Triggered, not scheduled:**
   - DB at 350–400 MB (the `/admin` bar, or `checks/db_growth.sql`) → Supabase Pro.
   - Supabase's built-in auth email limit hit → custom domain + Resend SMTP (then premiere
     emails, see 12-04 §3.3).
   - Sentry uptime quota is used up; uptime comes from the weekly health check only.
6. **Constraints:** free tiers only (Vercel, Supabase Free, Sentry, PostHog). No custom domain
   or SMTP for now.

## 6. Notes for the next session
- After a squash-merge the remote branch is deleted. Start new work with
  `git checkout -B claude/<branch> origin/main`.
- The schema dump for tests: run the "Schema dump" workflow, then download its artifact with
  `gh api repos/4Min4m/watchclock/actions/artifacts/<id>/zip`. Git-ignored; never commit it.
- The cloud environment allows `export-download.canva.com` and
  `productionresultssa15.blob.core.windows.net` (Canva exports, GitHub artifact downloads).
  It can't reach supabase.com docs or Google.
