-- Audit 2026-11-30 L1: new objects in public were callable/readable by everyone by default.
-- Supabase's default privileges grant every new table, sequence and function in `public` to
-- anon and authenticated, and Postgres itself grants EXECUTE on every new function to PUBLIC.
-- That is how post_global_message ended up anon-callable. After this file:
--   * new functions: executable by nobody but the owner and service_role until a file grants
--     them (our SQL files already do: "revoke ... from public, anon; grant ... to ...").
--   * new tables/sequences: no anon access by default; authenticated keeps select/insert/
--     update/delete (RLS still decides) but not truncate/references/trigger/maintain.
--   * existing tables: anon loses write privileges and everyone loses TRUNCATE (which bypasses
--     RLS). Anon had no write policy anywhere, so nothing that works today stops working.
-- Existing functions keep their grants. Note: Postgres's PUBLIC EXECUTE default is revoked for
-- functions created by `postgres` in ANY schema, so after enabling an extension, grant execute
-- on the functions you need explicitly.
-- Idempotent; run whole in the SQL editor.

-- functions -----------------------------------------------------------------------------
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to service_role;

-- tables and sequences ------------------------------------------------------------------
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke truncate, references, trigger, maintain on tables from authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon;

-- existing tables -----------------------------------------------------------------------
revoke insert, update, delete, truncate, references, trigger, maintain on all tables in schema public from anon;
revoke truncate, references, trigger, maintain on all tables in schema public from authenticated;

select json_build_object(
  'default_acl', (select json_agg(json_build_object('schema', coalesce(defaclnamespace::regnamespace::text, '(all)'),
                     'type', defaclobjtype, 'acl', defaclacl::text))
                    from pg_default_acl where defaclrole = 'postgres'::regrole),
  'anon_write_grants_left', (select count(*) from information_schema.role_table_grants
                              where table_schema = 'public' and grantee = 'anon'
                                and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')),
  'authenticated_truncate_left', (select count(*) from information_schema.role_table_grants
                                   where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'TRUNCATE')
) as default_privileges;
