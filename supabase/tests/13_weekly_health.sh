#!/usr/bin/env bash
# Weekly health check (scripts/health-check.sh + supabase/sql/checks/weekly_health.sql).
# Runs against production's real schema (CI dumps it fresh), so a renamed column or table fails
# here instead of on a Monday morning. Checks that:
#   * a healthy database passes (exit 0, every row ok/info);
#   * each kind of fault is caught by the right check (exit 1);
#   * the check stays read-only and never prints cron commands or cron error text (secrets);
#   * a broken connection is exit 2, not a false "all clear".
set -euo pipefail
DB="$TEST_DB"
Q=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
fail() { echo "FAIL: $*"; exit 1; }

# Run the real script against the test database; no GitHub token or site URL, so only the
# database checks run. Sets OUT (log) and RC (exit code).
run() {
  set +e
  OUT=$(env -u GH_TOKEN -u SITE_URL -u GITHUB_STEP_SUMMARY DATABASE_URL="dbname=$DB" \
          bash scripts/health-check.sh 2>&1)
  RC=$?
  set -e
}
# status of one check, read straight from the SQL
status_of() {
  psql -X -At -d "$DB" -c "select status from ($(sed '$s/;$//' supabase/sql/checks/weekly_health.sql)) t where check_name = '$1'"
}
expect() { # expect <check_name> <status> <what>
  local got; got=$(status_of "$1")
  [[ "$got" == "$2" ]] || { echo "$OUT"; fail "$3: $1 is '$got', expected '$2'"; }
}

# ---- a healthy state: every background job has done its work recently --------------------------
"${Q[@]}" <<'SQL'
update public.shows set enriched_at = now(), recs_checked_at = now(), tvmaze_checked_at = now(),
                        omdb_checked_at = case when imdb_id is not null then now() end;
insert into public.tmdb_trending (type, rank, show_id, fetched_at)
select 'tv', 1, min(id), now() from public.shows on conflict do nothing;
-- every scheduled job (the SQL files scheduled them through the cron.schedule stand-in) has
-- one successful run, plus a job whose command and error text hold a fake secret
insert into cron.job (jobname, schedule, command, active)
values ('secret-holder', '* * * * *', 'select ''SECRET-TOKEN-123''', true);
insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
select jobid, 'succeeded', '1 row', now() - interval '1 hour', now() - interval '1 hour' from cron.job;
SQL

run
[[ $RC -eq 0 ]] || { echo "$OUT"; fail "healthy database should pass, got exit $RC"; }
rows=$(psql -X -At -d "$DB" -c "select count(*) from ($(sed '$s/;$//' supabase/sql/checks/weekly_health.sql)) t")
[[ "$rows" -ge 20 ]] || fail "expected at least 20 checks, got $rows"
bad=$(psql -X -At -d "$DB" -c "select count(*) from ($(sed '$s/;$//' supabase/sql/checks/weekly_health.sql)) t
                                where status not in ('ok', 'info', 'warn', 'alert')
                                   or check_name is null or value is null or detail is null")
[[ "$bad" -eq 0 ]] || fail "$bad rows with an unknown status or a null column"
dup=$(psql -X -At -d "$DB" -c "select count(*) - count(distinct check_name) from ($(sed '$s/;$//' supabase/sql/checks/weekly_health.sql)) t")
[[ "$dup" -eq 0 ]] || fail "duplicate check names"

# ---- faults, one at a time ---------------------------------------------------------------------
# 1. a cron job fails, with the secret in its error text
"${Q[@]}" -c "insert into cron.job_run_details (jobid, status, return_message, start_time)
              select jobid, 'failed', 'ERROR near SECRET-TOKEN-123', now() from cron.job where jobname = 'secret-holder'"
run
[[ $RC -eq 1 ]] || fail "failed cron run should fail the check (exit $RC)"
expect failed_runs_7d alert "failed cron run"
grep -q 'secret-holder: 1 failed' <<<"$OUT" || { echo "$OUT"; fail "failed job not named"; }
grep -q 'SECRET-TOKEN' <<<"$OUT" && fail "cron command or error text leaked into the output"
"${Q[@]}" -c "delete from cron.job_run_details where status = 'failed'"

# 2. a cron job stops running (its successful runs are older than the 7-day history)
"${Q[@]}" -c "update cron.job_run_details set start_time = now() - interval '8 days'
               where jobid = (select jobid from cron.job where jobname = 'secret-holder')"
run; [[ $RC -eq 1 ]] || fail "stopped job should fail the check"
expect jobs_not_running alert "stopped job"
"${Q[@]}" -c "update cron.job_run_details set start_time = now() - interval '1 hour'"

# 3. an import stuck with no progress (expire-stale-imports not working)
"${Q[@]}" <<'SQL'
alter table public.import_jobs disable trigger user;
insert into public.import_jobs (user_id, status, phase, updated_at, created_at)
values ('00000000-0000-0000-0000-00000000000a', 'processing', 'episodes', now() - interval '3 hours', now() - interval '3 hours');
alter table public.import_jobs enable trigger user;
SQL
run; [[ $RC -eq 1 ]] || fail "stuck import should fail the check"
expect stuck alert "stuck import"
"${Q[@]}" -c "alter table public.import_jobs disable trigger user;
              update public.import_jobs set status = 'failed';
              alter table public.import_jobs enable trigger user;"
run; expect stuck ok "after the import is failed"
expect failed_7d warn "a failed import this week"
"${Q[@]}" -c "alter table public.import_jobs disable trigger user; delete from public.import_jobs;
              alter table public.import_jobs enable trigger user;"

# 4. recommendations stalled: work is due and nothing was refreshed for 2 days
"${Q[@]}" -c "update public.shows set recs_checked_at = now() - interval '20 days'"
run; [[ $RC -eq 1 ]] || fail "stalled recs should fail the check"
expect recs_stalled alert "stalled recommendations"
"${Q[@]}" -c "update public.shows set recs_checked_at = now()"

# 5. enrichment stalled: titles waiting, nothing enriched for 2 days
"${Q[@]}" -c "update public.shows set needs_enrichment = true, enrichment_attempts = 0 where id = (select min(id) from public.shows);
              update public.shows set enriched_at = now() - interval '2 days'"
run; expect enrich_backlog alert "stalled enrichment"
"${Q[@]}" -c "update public.shows set needs_enrichment = false, enriched_at = now()"

# 6. trending not refreshed for 9 days
"${Q[@]}" -c "update public.tmdb_trending set fetched_at = now() - interval '9 days'"
run; expect trending_age alert "old trending list"
"${Q[@]}" -c "update public.tmdb_trending set fetched_at = now()"

# a "Report a problem" message waiting in /admin
"${Q[@]}" -c "insert into public.app_feedback (user_id, message) select min(id::text)::uuid, 'help' from public.profiles"
expect open_messages warn "unread message"
"${Q[@]}" -c "delete from public.app_feedback"
expect open_messages ok "no unread messages"

# 7. a paused cron job
"${Q[@]}" -c "update cron.job set active = false where jobname = 'secret-holder'"
run; expect jobs_paused warn "paused job"
"${Q[@]}" -c "update cron.job set active = true where jobname = 'secret-holder'"

# 8. stats drift
"${Q[@]}" -c "update public.profiles set stat_episodes = stat_episodes + 1
               where id = '00000000-0000-0000-0000-00000000000a'"
run; expect stats_drift_users warn "drifted profile stats"
"${Q[@]}" -c "update public.profiles set stat_episodes = stat_episodes - 1
               where id = '00000000-0000-0000-0000-00000000000a'"

# back to healthy
run; [[ $RC -eq 0 ]] || { echo "$OUT"; fail "should be healthy again after undoing every fault"; }

# ---- the SQL file only reads: it runs inside a read-only transaction ---------------------------
"${Q[@]}" -c "begin read only;" -f supabase/sql/checks/weekly_health.sql -c "commit;" >/dev/null \
  || fail "weekly_health.sql does not run in a read-only transaction"

# ---- a broken connection is an error (exit 2), never "all clear" -------------------------------
set +e
env DATABASE_URL="dbname=${DB}_does_not_exist" bash scripts/health-check.sh >/dev/null 2>&1; rc=$?
env -u DATABASE_URL bash scripts/health-check.sh >/dev/null 2>&1; rc2=$?
set -e
[[ $rc -eq 2 && $rc2 -eq 2 ]] || fail "connection failure / missing DATABASE_URL should exit 2 (got $rc, $rc2)"

echo "weekly health: ok"
