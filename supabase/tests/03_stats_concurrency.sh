#!/usr/bin/env bash
# Two real sessions racing on the same user (one transaction held open with pg_sleep): the
# stats triggers lock episode/show rows then the profile, so counters stay exact. Before the
# fix, C1-C4 each left the counters off by one.
set -euo pipefail
DB="$TEST_DB"; Q=(psql -X -q -v ON_ERROR_STOP=1 -d "$DB")
U="'00000000-0000-0000-0000-00000000000c'"
ep() { psql -X -At -d "$DB" -c "select id from public.episodes where show_id=$1 and season_number=1 and episode_number=$2"; }
check() { "${Q[@]}" -c "select test.no_drift('${1//\'/\'\'}')" >/dev/null || { echo "FAIL: drift after $1"; psql -X -d "$DB" -c "select * from test.drift()"; exit 1; }; }
X=$(ep 2 1); Y=$(ep 2 2); Z=$(ep 2 3); W=$(ep 2 4)

"${Q[@]}" -c "begin; insert into user_watch_history(user_id,episode_id,watched_at) values ($U,$X,'2025-01-01'); select pg_sleep(1.5); commit;" >/dev/null &
sleep 0.4; "${Q[@]}" -c "insert into user_watch_history(user_id,episode_id,watched_at) values ($U,$X,'2025-01-02')"; wait
check "C1 concurrent first watch of the same episode"

"${Q[@]}" -c "insert into user_watch_history(user_id,episode_id,watched_at) values ($U,$Y,'2025-01-01')" -c "insert into user_watch_history(user_id,episode_id,watched_at) values ($U,$Y,'2025-01-02')"
"${Q[@]}" -c "begin; delete from user_watch_history where user_id=$U and episode_id=$Y and watched_at='2025-01-01'; select pg_sleep(1.5); commit;" >/dev/null &
sleep 0.4; "${Q[@]}" -c "delete from user_watch_history where user_id=$U and episode_id=$Y and watched_at='2025-01-02'"; wait
check "C2 concurrent delete of both rows of one episode"

"${Q[@]}" -c "begin; insert into user_watch_history(user_id,episode_id,watched_at) values ($U,$Z,'2025-01-01'); select pg_sleep(1.5); commit;" >/dev/null &
sleep 0.4; "${Q[@]}" -c "update episodes set runtime_min = coalesce(runtime_min,45) + 30 where id=$Z"; wait
check "C3 runtime change during an open first watch"

"${Q[@]}" -c "begin; update episodes set runtime_min = coalesce(runtime_min,45) + 17 where id=$W; select pg_sleep(1.5); commit;" >/dev/null &
sleep 0.4; "${Q[@]}" -c "insert into user_watch_history(user_id,episode_id,watched_at) values ($U,$W,'2025-01-01')"; wait
check "C4 first watch during an open runtime change"

"${Q[@]}" -c "begin; insert into user_movie_watches(user_id,show_id,watched_at) values ($U,111,'2025-01-01'); select pg_sleep(1.5); commit;" >/dev/null &
sleep 0.4; "${Q[@]}" -c "insert into user_movie_watches(user_id,show_id,watched_at) values ($U,111,'2025-01-02')"; wait
check "C5 concurrent first watch of the same movie"
