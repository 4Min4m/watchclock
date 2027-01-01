-- "People to follow" (2027-01-01_follow_suggestions.sql): cold start, and who is never suggested.
-- 1,500 extra users, so the right people must win over a big crowd.
set client_min_messages = warning;

\echo '== setup'
insert into auth.users (id) select ('00000000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, 1500) g;
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-0000000000ee') on conflict do nothing;
insert into public.profiles (id, username)
select ('00000000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid, 'bulk' || g from generate_series(1, 1500) g
on conflict (id) do update set username = excluded.username;
insert into public.profiles (id, username) values
  ('00000000-0000-0000-0000-000000000001', 'watchclock'), ('00000000-0000-0000-0000-0000000000ee', 'newbie')
on conflict (id) do update set username = excluded.username;
-- Make the system account the "most active" of all: it must still never appear.
update public.profiles set stat_episodes = 999999 where username = 'watchclock';
-- bulk1..bulk1400 watched something long ago; bulk1401..1500 never watched anything.
update public.profiles set stat_episodes = substr(username::text, 5)::int
 where username::text ~ '^bulk\d+$' and substr(username::text, 5)::int <= 1400;
-- bulk10..bulk12 were active this week, bulk12 with the most followers.
insert into public.activities (actor_id, kind, created_at)
select p.id, 'watched_episode', now() - interval '1 day' from public.profiles p where p.username in ('bulk10', 'bulk11', 'bulk12');
update public.activities set created_at = now() - interval '90 days'
 where actor_id in (select id from public.profiles where username in ('usera', 'userb', 'userc'));
insert into public.follows (follower_id, following_id)
select ('00000000-0000-0000-0002-' || lpad(g::text, 12, '0'))::uuid, '00000000-0000-0000-0002-000000000012' from generate_series(1401, 1405) g;
insert into public.follows (follower_id, following_id)
values ('00000000-0000-0000-0002-000000001401', '00000000-0000-0000-0002-000000000011');

create or replace function test.suggested(p_limit int) returns text language sql as $$
  select string_agg(username, ',' order by ord) from public.get_follow_suggestions(p_limit) with ordinality
    as t(user_id, username, display_name, avatar_url, shared_shows, sample_show, stat_episodes, ord) $$;
grant execute on function test.suggested(int) to public;

\echo '== empty library: recently active people first, by followers, then by episodes watched'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ee';
select test.eq(test.suggested(4), 'bulk12,bulk11,bulk10,bulk1400', 'cold-start order');
select test.eq((select count(*) from public.get_follow_suggestions(5) where shared_shows = 0 and sample_show is null), 5::bigint,
               'cold-start rows are marked as not taste matches');
select test.eq((select count(*) from public.get_follow_suggestions(1000)), 10::bigint, 'limit is capped at 10');

\echo '== blocks (both ways), suspension and existing follows take people out'
insert into public.user_blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0000-0000000000ee', '00000000-0000-0000-0002-000000000012');
set request.jwt.claim.sub = '00000000-0000-0000-0002-000000000011';
insert into public.user_blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0002-000000000011', '00000000-0000-0000-0000-0000000000ee');
reset role;
insert into public.user_suspensions (user_id) values ('00000000-0000-0000-0002-000000000010');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ee';
insert into public.follows (follower_id, following_id) values ('00000000-0000-0000-0000-0000000000ee', '00000000-0000-0000-0002-000000001400');
select test.eq(test.suggested(2), 'bulk1399,bulk1398', 'blocked, blocking, suspended and followed users are left out');

\echo '== taste matches come first and keep their counts; the rest is filled'
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
select test.eq((select string_agg(username || ':' || shared_shows, ',' order by shared_shows desc, username) from public.get_follow_suggestions(5) where shared_shows > 0),
               'userb:40,userc:40', 'taste matches');
select test.ok((select bool_and(sample_show is not null) from public.get_follow_suggestions(5) where shared_shows > 0), 'matches name a show');
select test.eq((select count(*) from public.get_follow_suggestions(5)), 5::bigint, 'remaining places are filled');
select test.ok(test.suggested(2) in ('userb,userc', 'userc,userb'), 'matches rank above active strangers');
select test.eq((select count(*) from public.get_follow_suggestions(10) where user_id = auth.uid() or username = 'watchclock'), 0::bigint,
               'never yourself or the system account');

\echo '== a blocked or suspended taste match is not suggested either'
insert into public.user_blocks (blocker_id, blocked_id) values ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b');
reset role;
insert into public.user_suspensions (user_id) values ('00000000-0000-0000-0000-00000000000c');
set role authenticated;
select test.eq((select count(*) from public.get_follow_suggestions(10) where shared_shows > 0), 0::bigint, 'blocked/suspended matches');

\echo '== signed-out callers are refused'
reset role;
reset request.jwt.claim.sub;
set role anon;
select test.fails($$select * from public.get_follow_suggestions(5)$$, '42501', 'anon suggestions');
