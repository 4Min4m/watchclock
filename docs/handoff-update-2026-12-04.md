# WatchClock handoff — sessions of 2026-11-29 → 2026-12-04

Start here in a new chat, after `CLAUDE.md`. The launch audit (`docs/audit-2026-11-30.md`) has the
per-item detail; this file is the state of play.

## 1. Where things stand

Everything up to PR #13 is merged into `main` and deployed (SQL, edge functions, frontend).
The last branch, **`claude/pensive-heisenberg-4seo1w`** (CI green), is waiting for this:

1. SQL editor: `supabase/sql/2026-12-04_drop_duplicate_indexes.sql` (drops 3 duplicate indexes;
   instant).
2. Squash-merge the branch into `main`. No edge functions this time.
3. Check after deploy: open the site signed in → you land on `/dashboard`; in a private window →
   the landing page. The Sentry "Blocked unsafe eval()" emails should stop now (see §3, item 1).

Users: 11. Database: 129 MB of the Free plan's 500 MB (2026-12-02).

## 2. What was done in these sessions

| Area | Change |
|---|---|
| Stats | Stats triggers rewritten (statement-level, lock order), drift check `checks/stats_drift.sql` |
| Calendar | Exact air times from TVmaze, shown in the user's local time; Disney+ rule |
| Audit (2026-11-30) | C1, H1–H4, H6–H8, M1–M10, L1, L2, L6 fixed; H5 parked — see the audit's status list |
| Security | Default privileges locked (new functions/tables private until granted); RLS initplan; security headers + CSP (report-only); fail-closed edge-function secrets; safe login redirects; pinned `search_path` on every function |
| Import | Zip-bomb limits, stale-job expiry, movies saved on first import |
| Users | Data export, account deletion, blocks, reports, suspensions, `/admin` queue + announcements, rate limits, Turnstile-ready |
| Legal | Terms, Privacy (Dutch law), opt-in analytics banner, 16+ line, TMDB logo + notice |
| SEO | Public pages server-rendered, `/title/$slug`, `/u/$username`, `sitemap.xml`, `robots.txt` |
| Tooling | CI on every push (SQL tests vs a fresh prod schema dump, edge functions, frontend, e2e against a local Supabase **and the production build**); Dependabot npm PRs off |

## 3. Open items, in suggested order

1. **CSP enforce.** The policy is report-only. The zod `eval` report kept coming because the fix
   was dropped from production bundles until this branch (see §5). Once this branch is live, wait
   a quiet week of Sentry, then set `CSP_ENFORCE = true` in `src/lib/security-headers.ts`.
2. **Alerts (you).** Uptime monitor (e.g. UptimeRobot) and a Sentry alert rule. Optional: a check
   that reports failed cron jobs (`launch_audit.sql` already shows `cron_failures_7d`).
3. **H5 before opening sign-ups wider.** Custom domain → set `VITE_SITE_URL` in Vercel; custom
   SMTP for auth mail; then premiere emails (Resend with the domain, `NOTIFY_PREMIERES_SECRET`, a
   cron job for `notify-premieres`) and un-hide the Settings switch (`<NotificationSettings />`).
4. **Major dependency updates**, one per branch, each needs code changes:
   - `eslint` 10 + `@eslint/js` 10 need `eslint-plugin-react-hooks` 7 (and `globals` 17).
   - `@vitejs/plugin-react` 6, `framer-motion` 15, `lucide-react` 1.x, `recharts` 3,
     `react-day-picker` 10, `react-dropzone` 20, `@hookform/resolvers` 7, `@sentry/react` 11.
   - `typescript` 7: wait. `@types/node`: stay on 22 (Vercel runs Node 22).
   - `@lovable.dev/vite-tanstack-config` (2.7 → 2.28) and `nitro` (beta → rc): build
     infrastructure, test carefully. `posthog-js` 1.457.10 was held back only by the 24h guard.
   Edge-function deps (`supabase/functions/*/deno.json`) are checked by hand.
5. **Database size.** About 2 MB of own data per TV Time importer plus about 2–5 MB of new catalog
   each (shrinking as libraries overlap): roughly 50–80 more heavy importers fit in the Free plan.
   Move to Supabase Pro ($25/month, 8 GB) around 350–400 MB. Check with `checks/db_growth.sql`.
   `checks/index_usage.sql` lists indexes with 0 scans: run it after a few weeks of real use.
6. **Accepted, no action:** L4 (old files in git history; matters only if the repo goes public),
   L5 (`public-trending` caching), L7 (follower lists are public by design), extensions in
   `public`. Commercial use (ads, paid plans) needs a TMDB agreement and a paid Vercel plan.

## 4. Read-only checks (paste into the SQL editor)

| File | Answers |
|---|---|
| `checks/weekly_health.sql` | Everything at once, ok/info/warn/alert per check. Runs every Monday via `.github/workflows/health.yml` (fails → email) |
| `checks/deploy_state.sql` | Which `supabase/sql` files are live |
| `checks/launch_audit.sql` | Size, users, imports, cron history, cron failures, OMDb gaps |
| `checks/db_growth.sql` | Rows, MB and bytes per row per table; catalog and per-user sizes |
| `checks/index_usage.sql` | Index sizes, scans, duplicates, unused candidates |
| `checks/stats_drift.sql` | Stored profile stats vs recomputed |
| `checks/system_account.sql`, `auth_trigger.sql`, `import_movie_facts.sql`, `db_size.sql` | One-off diagnostics |

## 5. Lessons worth keeping (also in CLAUDE.md where they're rules)

- **Verify in the production build, not just dev.** `package.json` has `"sideEffects"`: a file
  imported only for its side effects is dropped from production bundles unless listed there
  (this hid the zod fix for a round). E2E now runs on the production build; `E2E_DEV=1` uses dev.
- **A local build without `VITE_SUPABASE_URL` is not representative:** `src/lib/supabase.ts`
  throws at load, and the bundler deletes everything after it. Pass dummy values when inspecting
  bundles. To serve a production build locally: `NITRO_PRESET=vercel npm run build` then
  `node scripts/serve-build.mjs`.
- **Server rendering can't see the browser session** (localStorage). Anything "if signed in" on a
  server-rendered page must run in the browser (see the redirect script in `src/routes/index.tsx`).
- **Dependabot's npm lockfiles fail Vercel's npm 10 `npm ci`.** That's why its npm PRs are off;
  update by hand with npm 11 (guard) then reconcile with npm 10 (CLAUDE.md rule 6).
- `reset role` keeps `request.jwt.claim.sub`: `reset request.jwt.claim.sub` before anon checks.
- The dev server's `data-tsd-source` hydration warnings are dev-only (devtools), not bugs.
- This container's Playwright browser differs from the project's version: run e2e locally with
  `launchOptions.executablePath` pointing at `/opt/pw-browsers/chromium-*/chrome-linux64/chrome`.
- Build target comes from the environment: `VERCEL=1` works locally but on GitHub Actions the
  runner is detected first and the build silently targets Cloudflare (`.output`). Use
  `NITRO_PRESET=vercel` to force it.
- `$?` after `$(npm -v)` inside the same `echo` reports `npm -v`, not the previous command.
