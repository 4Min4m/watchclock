#!/usr/bin/env bash
# =================================================================================================
# WatchClock weekly health check: runner
# =================================================================================================
#
# Runs supabase/sql/checks/weekly_health.sql against the database, adds two checks from outside
# the database (latest backup, site reachable), prints the result as a table, and exits with:
#
#   0  every check is ok/info
#   1  at least one check is warn or alert   -> the GitHub workflow fails -> GitHub emails you
#   2  the check itself could not run (no connection, SQL error, missing setting)
#
# Used by .github/workflows/health.yml every Monday, and by supabase/tests/13_weekly_health.sh in
# CI. You can also run it yourself if you have the connection string (you never need to):
#   DATABASE_URL='postgresql://...' bash scripts/health-check.sh
#
# Settings (environment variables):
#   DATABASE_URL       required. Postgres connection string (the workflow passes the
#                      SUPABASE_DB_URL secret; GitHub hides it in logs). Never printed here.
#   SITE_URL           optional. If set, checks that the home page and /sitemap.xml answer 200.
#   GH_TOKEN,          optional. If both set, checks that the "Database Backup" workflow
#   GITHUB_REPOSITORY  succeeded within BACKUP_MAX_AGE_HOURS (default 48: it runs daily at
#                      03:00 UTC, so 48 h means at least one daily backup was missed).
#   GITHUB_STEP_SUMMARY optional. Set by GitHub Actions; the table is also written there as
#                      Markdown, which is what you see on the workflow run's page.
#
# Safety: the SQL runs in a read-only session (default_transaction_read_only = on) with a
# 2-minute statement timeout, so it cannot change data or run for long.
# =================================================================================================
set -uo pipefail
cd "$(dirname "$0")/.."

SQL_FILE=supabase/sql/checks/weekly_health.sql
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-48}"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "DATABASE_URL is not set." >&2
  exit 2
fi

# --- 1. Database checks ------------------------------------------------------------------------
# -X: ignore any ~/.psqlrc. -A -t -F TAB: plain tab-separated rows, no headers, so the output is
# easy to read line by line (no value contains a tab). The two SETs apply to this session only.
TAB=$'\t'
if ! rows=$(psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -A -t -F "$TAB" \
      -c "set default_transaction_read_only = on" \
      -c "set statement_timeout = '120s'" \
      -f "$SQL_FILE" 2>&1); then
  echo "Health check SQL failed to run:" >&2
  # psql's error names the failing line/column; it never contains the connection string.
  printf '%s\n' "$rows" >&2
  exit 2
fi

# --- 2. Checks from outside the database -------------------------------------------------------
add_row() { rows+=$'\n'"$1${TAB}$2${TAB}$3${TAB}$4${TAB}$5"; }

# Latest successful backup (the daily "Database Backup" workflow, .github/workflows/backup.yml).
if [[ -n "${GH_TOKEN:-}" && -n "${GITHUB_REPOSITORY:-}" ]]; then
  last=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/backup.yml/runs?status=success&per_page=1" \
           --jq '.workflow_runs[0].created_at // empty' 2>/dev/null)
  if [[ -z "$last" ]]; then
    add_row services backup_age alert "never" "no successful run of the Database Backup workflow found"
  else
    age_h=$(( ( $(date -u +%s) - $(date -u -d "$last" +%s) ) / 3600 ))
    status=ok; (( age_h > BACKUP_MAX_AGE_HOURS )) && status=alert
    add_row services backup_age "$status" "${age_h}h" \
      "last successful backup $last; alert after ${BACKUP_MAX_AGE_HOURS}h (Actions -> Database Backup)"
  fi
fi

# Site answers (home page is server-rendered, so a 200 means Vercel + the app's server work;
# sitemap.xml also reads the database). Sentry's uptime monitor watches minute by minute; this is
# just a weekly second opinion.
if [[ -n "${SITE_URL:-}" ]]; then
  for path in / /sitemap.xml; do
    code=$(curl -sS -o /dev/null -w '%{http_code}' --max-time 30 "${SITE_URL%/}$path" 2>/dev/null || true)
    status=ok; [[ "$code" == 200 ]] || status=alert
    add_row services "site ${path}" "$status" "${code:-no answer}" "GET ${SITE_URL%/}$path; expected 200"
  done
fi

# --- 3. Report --------------------------------------------------------------------------------
rows=$(printf '%s\n' "$rows" | sed '/^$/d')
problems=$(printf '%s\n' "$rows" | awk -F "$TAB" '$3 == "warn" || $3 == "alert"' | wc -l)
alerts=$(printf '%s\n' "$rows" | awk -F "$TAB" '$3 == "alert"' | wc -l)

# Plain table in the log (fixed-width columns).
{
  printf 'SECTION\tCHECK\tSTATUS\tVALUE\tDETAIL\n'
  printf '%s\n' "$rows"
} | awk -F "$TAB" '{ printf "%-11s %-20s %-6s %-24s %s\n", $1, $2, $3, $4, $5 }'

if [[ "$problems" -eq 0 ]]; then
  headline="All checks passed."
else
  headline="$problems check(s) need attention ($alerts alert, $((problems - alerts)) warn)."
fi
echo
echo "$headline"

# Markdown on the workflow run's page: problems first, then everything.
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  md_rows() {
    awk -F "$TAB" '{
      icon = ($3 == "alert") ? "🔴" : ($3 == "warn") ? "🟠" : ($3 == "ok") ? "🟢" : "⚪";
      gsub(/\|/, "\\|"); printf "| %s | %s | %s %s | %s | %s |\n", $1, $2, icon, $3, $4, $5
    }'
  }
  {
    echo "## WatchClock weekly health — $(date -u '+%Y-%m-%d %H:%M UTC')"
    echo
    echo "**$headline**"
    echo
    if [[ "$problems" -gt 0 ]]; then
      echo "### Needs attention"
      echo
      echo "| Section | Check | Status | Value | Detail |"
      echo "|---|---|---|---|---|"
      printf '%s\n' "$rows" | awk -F "$TAB" '$3 == "alert"' | md_rows
      printf '%s\n' "$rows" | awk -F "$TAB" '$3 == "warn"' | md_rows
      echo
    fi
    echo "### All checks"
    echo
    echo "| Section | Check | Status | Value | Detail |"
    echo "|---|---|---|---|---|"
    printf '%s\n' "$rows" | md_rows
    echo
    echo "What each check means and how to change a limit: \`supabase/sql/checks/weekly_health.sql\`."
  } >> "$GITHUB_STEP_SUMMARY"
fi

[[ "$problems" -eq 0 ]] || exit 1
exit 0
