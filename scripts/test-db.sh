#!/usr/bin/env bash
# SQL regression tests. Builds a template database from:
#   supabase/schema/test_shim.sql   stand-ins for Supabase's auth/cron/net schemas
#   <schema dump>                   structure-only dump of production's public schema
#   supabase/sql/*.sql              every change file, in date order (they're idempotent, so
#                                   re-applying them on top of production's schema also tests that)
#   supabase/tests/_lib/*.sql       assertion helpers + shared fixtures
# then runs each supabase/tests/NN_*.sql / NN_*.sh in its own fresh copy of the template.
#
# Usage: scripts/test-db.sh [path/to/schema_dump.sql] [test-name-filter]
#   The dump defaults to the newest supabase/schema/baseline_*.sql (git-ignored; CI makes a fresh
#   one with `supabase db dump`). Connection: the usual PGHOST/PGPORT/PGUSER/PGPASSWORD env vars.
#   Needs Postgres 17 (production's version; the dump uses PG17-only syntax).
set -euo pipefail
cd "$(dirname "$0")/.."

DUMP="${1:-$(ls -1 supabase/schema/baseline_*.sql 2>/dev/null | sort | tail -n 1)}"
FILTER="${2:-}"
if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "No schema dump found. Pass one, or put a baseline_<date>.sql in supabase/schema/." >&2
  exit 2
fi

TEMPLATE=wc_test_template
PSQL=(psql -X -q -v ON_ERROR_STOP=1)
log() { printf '%s\n' "$*"; }

log "== building template from $DUMP"
dropdb --if-exists "$TEMPLATE" >/dev/null 2>&1
createdb "$TEMPLATE"
"${PSQL[@]}" -d "$TEMPLATE" -f supabase/schema/test_shim.sql >/dev/null
"${PSQL[@]}" -d "$TEMPLATE" -f "$DUMP" >/dev/null
for f in supabase/sql/2*.sql; do
  if ! out=$("${PSQL[@]}" -d "$TEMPLATE" -f "$f" 2>&1 >/dev/null); then
    log "FAILED applying $f:"; log "$out"; exit 1
  fi
done
log "   applied $(ls -1 supabase/sql/2*.sql | wc -l) change files"
"${PSQL[@]}" -d "$TEMPLATE" -f supabase/tests/_lib/helpers.sql >/dev/null
"${PSQL[@]}" -d "$TEMPLATE" -f supabase/tests/_lib/fixtures.sql >/dev/null
"${PSQL[@]}" -d "$TEMPLATE" -c "select test.no_drift('fixtures')" >/dev/null

pass=0; fail=0; failed=()
for t in supabase/tests/[0-9]*; do
  name=$(basename "$t")
  [[ -n "$FILTER" && "$name" != *"$FILTER"* ]] && continue
  db="wc_test_${name%%.*}"
  dropdb --if-exists "$db" >/dev/null 2>&1
  createdb -T "$TEMPLATE" "$db"
  start=$(date +%s)
  if [[ "$t" == *.sql ]]; then
    set +e; out=$("${PSQL[@]}" -d "$db" -f "$t" 2>&1); rc=$?; set -e
  else
    set +e; out=$(TEST_DB="$db" bash "$t" 2>&1); rc=$?; set -e
  fi
  secs=$(( $(date +%s) - start ))
  if [[ $rc -eq 0 ]]; then
    pass=$((pass + 1)); log "ok    $name (${secs}s)"
  else
    fail=$((fail + 1)); failed+=("$name"); log "FAIL  $name (${secs}s)"
    printf '%s\n' "$out" | grep -E 'FAIL|ERROR' | head -n 5 | sed 's/^/      /'
  fi
  dropdb --if-exists "$db" >/dev/null 2>&1
done

log "== $pass passed, $fail failed"
[[ $fail -eq 0 ]] || { log "failed: ${failed[*]}"; exit 1; }
