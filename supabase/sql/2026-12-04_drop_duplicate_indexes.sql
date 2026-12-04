-- Drop three indexes that exactly duplicate another index on the same table (same columns, same
-- predicate). Each twin stays, and the planner uses it instead, so no query gets slower; writes get
-- a little cheaper and the database a little smaller. Found by supabase/sql/checks/index_usage.sql;
-- supabase/tests/12_indexes.sql keeps duplicates from coming back.
--   episodes_show_id_idx                 = unique constraint episodes_show_se_uniq
--   favorites_user_idx                   = unique constraint favorites_user_id_position_key
--   rate_limit_hits_user_bucket_time_idx = rate_limit_hits_lookup_idx (added by mistake 2026-11-30)
-- Idempotent. Each drop is instant (brief lock on the table).
drop index if exists public.episodes_show_id_idx;
drop index if exists public.favorites_user_idx;
drop index if exists public.rate_limit_hits_user_bucket_time_idx;
