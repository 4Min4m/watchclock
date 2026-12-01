-- Audit L2: pin search_path on the 7 functions the Supabase Security Advisor flags
-- (function_search_path_mutable). None is SECURITY DEFINER and all already schema-qualify their
-- tables, so behaviour is unchanged; this only stops a caller's search_path from redirecting an
-- unqualified name (citext, builtins) to an object of the caller's choosing.
--
-- 'public' stays in the path because claim_username uses the citext type, which lives in public.
-- pg_temp is listed last on purpose: by default it is searched FIRST, which is the actual hole.
--
-- Idempotent: ALTER FUNCTION ... SET just overwrites the setting. Grants are unchanged.
-- Not moved: the pg_trgm / citext extensions in public (advisor "extension_in_public"). Moving
-- them would rewrite the indexes and columns that use them for no practical security gain.

do $$
declare
  f text;
begin
  foreach f in array array[
    'public.claim_username(text)',
    'public.enforce_favorites_cap()',
    'public.enforce_single_level_replies()',
    'public.forbid_seasons_for_movies()',
    'public.show_is_over(text)',
    'public.slugify_username(text)',
    'public.set_updated_at()'
  ] loop
    if to_regprocedure(f) is not null then
      execute format('alter function %s set search_path = public, pg_temp', f);
    else
      raise notice 'skipped (not found): %', f;
    end if;
  end loop;
end $$;
