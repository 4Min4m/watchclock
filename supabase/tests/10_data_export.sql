-- "Download my data" (2026-12-01_export_my_data.sql, audit H7): everything about the caller,
-- nothing about anyone else, complete beyond 1,000 rows, refused when signed out.
set client_min_messages = warning;

insert into public.follows (follower_id, following_id) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000a');
insert into public.ratings (user_id, show_id, rating) values ('00000000-0000-0000-0000-00000000000a', 2, 8),
                                                            ('00000000-0000-0000-0000-00000000000b', 2, 3);

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
create temp table x as select public.export_my_data() j;
reset role;

select test.eq((select j->>'format' from x), 'watchclock-export-v1', 'format tag');
select test.eq((select jsonb_array_length(j->'watch_history') from x),
               (select count(*)::int from public.user_watch_history where user_id = '00000000-0000-0000-0000-00000000000a'),
               'every history row (more than 1,000)');
select test.ok((select jsonb_array_length(j->'watch_history') from x) > 1000, 'history beyond the 1,000-row cap');
select test.eq((select jsonb_array_length(j->'ratings') from x), 1, 'own ratings only');
select test.eq((select j->'following'->0->>'username' from x), 'userb', 'following');
select test.eq((select j->'followers'->0->>'username' from x), 'userc', 'followers');
select test.eq((select j->'profile'->>'username' from x), 'usera', 'profile');
select test.ok((select not (j->'profile' ? 'id') from x), 'internal id left out');
select test.ok((select j->'watch_history'->0 ? 'show' and j->'watch_history'->0 ? 'episode' from x), 'readable rows');

set role anon;
select test.fails('select public.export_my_data()', '42501', 'signed-out callers');
reset role;
