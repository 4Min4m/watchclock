-- Read-only: triggers on auth.users (definitions only, no user rows). The e2e setup
-- (e2e/setup-db.sh) assumes: AFTER INSERT ... FOR EACH ROW EXECUTE FUNCTION public.handle_new_user().
select json_build_object(
  'auth_users_triggers', (select json_agg(json_build_object('name', t.tgname, 'enabled', t.tgenabled <> 'D',
                            'definition', pg_get_triggerdef(t.oid)) order by t.tgname)
                            from pg_trigger t where t.tgrelid = 'auth.users'::regclass and not t.tgisinternal)
) as auth_trigger;
