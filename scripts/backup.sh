#!/usr/bin/env bash
# WatchClock database backup: dump → gzip → age-encrypt.
# Produces an encrypted, opaque asset safe to store in a private GitHub release.
# Verified: round-trips data + auth exactly. See scripts/RESTORE.md to restore.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to the Supabase Postgres connection string}"
: "${AGE_PUBLIC_KEY:?set AGE_PUBLIC_KEY (age1... recipient) to encrypt the dump}"

STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
OUT="watchclock-${STAMP}.dump.gz.age"

echo "Dumping database…" >&2
# -Fc custom format (restorable selectively), --clean --if-exists so restore
# drops-then-recreates. Dumps ALL schemas including auth — that's why we encrypt.
pg_dump "$DATABASE_URL" --clean --if-exists --quote-all-identifiers -Fc \
  | gzip \
  | age -r "$AGE_PUBLIC_KEY" -o "$OUT"

SIZE="$(du -h "$OUT" | cut -f1)"
echo "Wrote ${OUT} (${SIZE})" >&2
echo "$OUT"   # last line = filename, for the workflow to pick up
