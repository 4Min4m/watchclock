#!/usr/bin/env bash
# Prepares the local Supabase database (from `supabase start`) for the smoke tests:
# production's public schema (structure-only dump), every supabase/sql change file, the
# sign-up trigger on auth.users (not part of a public-schema dump), and a small seeded catalog.
# Usage: e2e/setup-db.sh path/to/schema_dump.sql
set -euo pipefail
cd "$(dirname "$0")/.."
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
PSQL=(psql "$DB_URL" -X -q -v ON_ERROR_STOP=1)

"${PSQL[@]}" <<'SQL'
create extension if not exists pg_trgm with schema public;
create extension if not exists citext with schema public;
create extension if not exists pg_cron with schema pg_catalog;
SQL
"${PSQL[@]}" -f "$1" >/dev/null
for f in supabase/sql/2*.sql; do "${PSQL[@]}" -f "$f" >/dev/null; done
"${PSQL[@]}" <<'SQL'
-- Production creates profiles through this trigger (assumed standard form; see the audit doc).
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
SQL
# The WatchClock system account: global announcements are posted as this profile
# (post_global_message; delete-account refuses to delete it). Production has one.
"${PSQL[@]}" <<'SQL'
insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-000000000001', 'system@watchclock.invalid', 'authenticated', 'authenticated')
on conflict (id) do nothing;
update public.profiles set username = 'watchclock', display_name = 'WatchClock'
 where id = '00000000-0000-0000-0000-000000000001';
SQL
"${PSQL[@]}" -f e2e/seed.sql >/dev/null
echo "local database ready: $("${PSQL[@]}" -At -c "select count(*) from public.shows") shows"
