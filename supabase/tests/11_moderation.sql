-- Moderation and abuse limits (2026-12-01_moderation.sql, audit M6/M7).
-- Users: A (blocker, admin later), B (blocked), C (bystander).
set client_min_messages = warning;

-- Setup as postgres: B and C follow each other and A; A follows B; B comments; B has a feed card.
insert into public.follows (follower_id, following_id) values
  ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a'),
  ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000b');
insert into public.episode_comments (user_id, episode_id, content)
select '00000000-0000-0000-0000-00000000000b', min(id), 'comment by B' from public.episodes;
insert into public.activities (actor_id, kind, show_id) values ('00000000-0000-0000-0000-00000000000b', 'watched_episode', 2);
insert into public.activity_comments (activity_id, user_id, content)
select max(id), '00000000-0000-0000-0000-00000000000c', 'C on B''s card' from public.activities where actor_id = '00000000-0000-0000-0000-00000000000b';

\echo '== A blocks B'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select test.ok((select count(*) from public.episode_comments where content = 'comment by B') = 1, 'A sees B''s comment before');
insert into public.user_blocks (blocker_id, blocked_id) values (auth.uid(), '00000000-0000-0000-0000-00000000000b');
select test.eq((select count(*) from public.episode_comments where content = 'comment by B'), 0::bigint, 'B''s comments hidden from A');
select test.eq((select count(*) from public.activities where actor_id = '00000000-0000-0000-0000-00000000000b'), 0::bigint, 'B''s feed cards hidden from A');
select test.fails($$insert into public.user_blocks (blocker_id, blocked_id) values (auth.uid(), auth.uid())$$, '23514', 'cannot block yourself');
reset role;
select test.eq((select count(*) from public.follows where (follower_id, following_id) in
                 (('00000000-0000-0000-0000-00000000000a'::uuid, '00000000-0000-0000-0000-00000000000b'::uuid),
                  ('00000000-0000-0000-0000-00000000000b'::uuid, '00000000-0000-0000-0000-00000000000a'::uuid))), 0::bigint,
               'follows removed both ways');

\echo '== B cannot follow A again or see A''s block list; C still sees B'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select test.fails($$insert into public.follows (follower_id, following_id) values (auth.uid(), '00000000-0000-0000-0000-00000000000a')$$,
                  '42501', 'blocked user cannot follow the blocker');
select test.eq((select count(*) from public.user_blocks), 0::bigint, 'blocks are private to the blocker');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select test.eq((select count(*) from public.episode_comments where content = 'comment by B'), 1::bigint, 'bystander still sees B');
reset role;

\echo '== feed-card comments follow the card: visible to followers of its author, not to others'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select test.eq((select count(*) from public.get_activity_comments((select max(id) from public.activities
                  where actor_id = '00000000-0000-0000-0000-00000000000b'))), 1::bigint, 'C (follows B) sees the comment');
reset role;
reset request.jwt.claim.sub;  -- reset role keeps the user id; a signed-out caller has none
set role anon;
select test.eq((select count(*) from public.get_activity_comments((select max(id) from public.activities
                  where actor_id = '00000000-0000-0000-0000-00000000000b'))), 0::bigint, 'signed out: hidden (card is followers-only)');
reset role;

\echo '== reports'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
insert into public.content_reports (target_type, target_id, reason, details)
select 'episode_comment', id::text, 'harassment', 'rude' from public.episode_comments where content = 'comment by B';
select test.fails($$insert into public.content_reports (target_type, target_id, reason)
                    select 'episode_comment', id::text, 'spam' from public.episode_comments where content = 'comment by B'$$,
                  '23505', 'one report per person per target');
select test.fails($$insert into public.content_reports (target_type, target_id, reason, status) values ('profile', 'x', 'spam', 'removed')$$,
                  '42501', 'reporters cannot set a status');
select test.eq((select count(*) from public.content_reports), 1::bigint, 'reporter sees own report');
select test.fails($$select public.admin_list_reports()$$, '42501', 'non-admin cannot list reports');
select test.fails($$select public.admin_set_suspension('userb', true)$$, '42501', 'non-admin cannot suspend');
reset role;

\echo '== admin: queue, remove, suspend'
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-00000000000a');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select test.eq((select jsonb_array_length(public.admin_list_reports())), 1, 'one target in the queue');
select test.eq((select public.admin_list_reports()->0->'target'->>'author'), 'userb', 'queue shows the author');
select test.eq((select public.admin_resolve_report('episode_comment',
                  (select r.target_id from public.admin_list_reports() q, jsonb_to_recordset(q) r(target_type text, target_id text) limit 1),
                  'remove')), 1, 'removed, report resolved');
select test.eq((select jsonb_array_length(public.admin_list_reports())), 0, 'queue empty');
select test.ok(public.admin_set_suspension('userb', true, 'harassment'), 'B suspended');
select test.fails($$select public.admin_set_suspension('usera', true)$$, '23514', 'cannot suspend yourself');
reset role;
select test.ok((select deleted_at is not null and content = '' from public.episode_comments where user_id = '00000000-0000-0000-0000-00000000000b'),
               'comment soft-deleted');

\echo '== suspended users cannot post, follow or edit their profile'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
select test.fails($$insert into public.episode_comments (user_id, episode_id, content) select auth.uid(), min(id), 'again' from public.episodes$$,
                  '42501', 'suspended: no comments');
select test.fails($$insert into public.follows (follower_id, following_id) values (auth.uid(), '00000000-0000-0000-0000-00000000000c')$$,
                  '42501', 'suspended: no follows');
select test.fails($$update public.profiles set bio = 'x' where id = auth.uid()$$, '42501', 'suspended: no profile edits');
reset role;

\echo '== profile limits'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
select test.fails($$update public.profiles set avatar_url = 'https://evil.example/pixel.gif' where id = auth.uid()$$, '23514', 'external avatar refused');
select test.fails($$update public.profiles set display_name = repeat('x', 51) where id = auth.uid()$$, '23514', 'display name > 50');
update public.profiles set avatar_url = 'https://lh3.googleusercontent.com/a/abc', display_name = 'Cee' where id = auth.uid();
update public.profiles set avatar_url = 'preset:fox' where id = auth.uid();
reset role;

\echo '== write rate limits (signed-in users only)'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
insert into public.ratings (user_id, show_id, rating) select auth.uid(), g, 7 from generate_series(1, 30) g;
select test.fails($$insert into public.ratings (user_id, show_id, rating) values (auth.uid(), 31, 7)$$, '23514', '31st rating within a minute');
reset role;
set role service_role;
insert into public.watchlist_items (user_id, show_id, status)
select '00000000-0000-0000-0000-00000000000c', id, 'watching' from public.shows where type = 'movie'
on conflict (user_id, show_id) do nothing;
reset role;
select test.ok(true, 'imports / service role are not limited');

\echo '== the database''s own writes do not count: 150 watches by one user, each adding to the library'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000c';
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select auth.uid(), e.id, now() - e.id * interval '1 second', 'manual'
  from public.episodes e where e.show_id between 31 and 36 order by e.id limit 150;
reset role;
select test.ok(true, 'no rate limit from trigger-made library rows');
