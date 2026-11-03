# WatchClock

Track every episode, never miss a premiere. WatchClock is a cinematic TV & movie tracker — watchlist, calendar, viewing history, and a social layer (comments, reactions, follows, activity feed) — built for people migrating from TV Time.

> Personal project. Private repo, deployed on Vercel.

## Tech stack

- **Framework:** [TanStack Start](https://tanstack.com/start) (React 19) — file-based routing via TanStack Router, SSR on Vercel (Nitro `vercel` preset)
- **Data & auth:** [Supabase](https://supabase.com) (Postgres + Auth + Storage). The browser talks to Postgres directly with the anon key — every table is protected by Row Level Security, no custom API layer in between.
- **Background jobs:** Supabase Edge Functions (Deno) — TV Time import pipeline, TMDB metadata enrichment, TMDB search proxy, account deletion
- **UI:** Tailwind CSS v4, shadcn/ui (Radix primitives), Framer Motion, Recharts
- **Tooling:** npm, Vite, ESLint + Prettier, TypeScript (strict)
- **Monitoring:** Sentry (privacy-conscious config — masked session replay, no PII, disabled in dev)

## Features

- **Library & watchlist** — Watching / Plan to Watch / Completed / On Hold / Dropped / Archived, with per-show progress
- **Episode calendar** — upcoming premieres, season premieres/finales
- **Watch history** — full log of watched episodes and movies, separate movie collection view
- **TV Time import** — upload your TV Time GDPR export `.zip`; a background job parses and imports shows, episodes, watch history, watchlist, and ratings, with live progress polling
- **Automatic catalog enrichment** — a scheduled job hydrates imported shows with TMDB metadata (posters, overviews, seasons/episodes)
- **Social layer** — comments, emoji reactions, character polls per episode, follows, and a combined activity feed
- **Personal recommendations** — suggestions based on your own watch history
- **Admin telemetry** — a restricted `/admin` dashboard with live platform stats (RLS-gated, not just UI-gated)

## Getting started

### Prerequisites

- Node 22+ and **npm ≥ 11.21** (`npm i -g npm@11`) — older npm silently ignores the 24h release-age guard in `.npmrc`
- A Supabase project (Postgres + Auth)
- A [TMDB](https://www.themoviedb.org/settings/api) API key

### Setup

```bash
git clone <this-repo>
cd watchclock
npm install
```

Create a `.env` file in the project root:

```env
# Supabase (browser client)
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your_anon_key

# Optional — error monitoring (leave unset to no-op)
VITE_SENTRY_DSN=

# Optional — product analytics via PostHog (leave unset to no-op)
VITE_POSTHOG_KEY=
VITE_POSTHOG_HOST=
```

Supabase Edge Function secrets (set via `supabase secrets set`, not in `.env`):

```env
SUPABASE_URL=...                  # injected automatically by Supabase
SUPABASE_ANON_KEY=...             # injected automatically by Supabase
SUPABASE_SERVICE_ROLE_KEY=...     # injected automatically by Supabase
TMDB_API_KEY=...
TMDB_READ_ACCESS_TOKEN=...
OMDB_API_KEY=REPLACE_ME                # optional — powers awards + IMDb/RT/Metacritic ratings; get one at https://www.omdbapi.com/apikey.aspx (free, 1000 req/day). Enrichment silently skips this if unset.
ENRICH_SHOWS_SECRET=...           # shared secret for pg_cron -> enrich-shows calls
RESEND_API_KEY=...                # transactional email for premiere notifications
NOTIFY_FROM_EMAIL=...             # e.g. "Watch'Clock <notifications@yourdomain.com>" — needs a domain verified in Resend
PUBLIC_APP_URL=...                # e.g. https://watchclockapp.vercel.app — used for links inside emails
NOTIFY_PREMIERES_SECRET=...       # shared secret for pg_cron -> notify-premieres calls
```

### Run locally

```bash
npm run dev         # start the dev server
npm run build       # production build (also regenerates src/routeTree.gen.ts)
npx tsc --noEmit    # type-check — Vercel strips types without checking them
npm run preview     # preview the production build
npm run lint        # eslint
npm run format      # prettier --write
```

### Database

The Postgres schema lives in the Supabase project itself (migrations were applied directly through the SQL editor rather than versioned migration files). For local testing, download the structure-only dump from the **Schema dump** GitHub Action, save it as `supabase/schema/baseline_<date>.sql` (git-ignored on purpose), and load it on top of the shim:

```bash
createdb test && psql -d test -f supabase/schema/test_shim.sql \
              && psql -d test -f supabase/schema/baseline_2026-10-12.sql
```

### Deploying Edge Functions

```bash
supabase functions deploy search-tmdb
supabase functions deploy import-tvtime
supabase functions deploy enrich-shows --no-verify-jwt
supabase functions deploy delete-account
supabase functions deploy public-trending --no-verify-jwt
supabase functions deploy notify-premieres --no-verify-jwt
```

## Backups

A scheduled GitHub Action (`.github/workflows/backup.yml`) runs nightly: it dumps the database, gzips it, encrypts it with [age](https://github.com/FiloSottile/age), and publishes it as a release to a separate private backup repo (keeping 30 days of history). See [`scripts/RESTORE.md`](./scripts/RESTORE.md) for the restore procedure.

## Deployment

The app is deployed on Vercel. `vite.config.ts` configures the TanStack Start Nitro server with the `vercel` preset.

## Project structure

```
src/
├── components/
│   ├── layout/       # Sidebar, header, mode toggle, search
│   ├── media/         # Poster image, show card
│   ├── dashboard/     # Stats strip
│   └── ui/            # shadcn/ui primitives
├── lib/               # supabase client, auth context, types, seo, sentry, analytics, error handling
├── routes/            # file-based routes (TanStack Router)
│   └── _app/          # authenticated app shell: dashboard, watchlist, calendar,
│                       # history, movies, shows, feed, profile, settings, admin
├── server.ts          # Vercel/Nitro server entry
└── start.ts           # TanStack Start instance + error middleware

supabase/
└── functions/
    ├── search-tmdb/        # authenticated TMDB search proxy
    ├── import-tvtime/       # TV Time GDPR export importer (background job)
    ├── enrich-shows/        # scheduled TMDB metadata enrichment
    ├── delete-account/      # service-role account deletion
    ├── public-trending/     # unauthenticated — powers the pre-login Discover page
    └── notify-premieres/    # scheduled (pg_cron, daily) — sends premiere digest emails

scripts/
├── backup.sh          # pg_dump | gzip | age encrypt
└── RESTORE.md          # verified restore procedure
```
