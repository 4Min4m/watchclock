-- Read-only: the WatchClock system account that global announcements are posted as
-- (post_global_message; delete-account refuses to delete it). Must exist for /admin announcements.
select json_build_object(
  'system_profile', (select json_build_object('username', username, 'display_name', display_name)
                       from public.profiles where id = '00000000-0000-0000-0000-000000000001'),
  'admins', (select json_agg(p.username) from public.platform_admins a join public.profiles p on p.id = a.user_id)
) as system_account;
