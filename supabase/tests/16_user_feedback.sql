-- "Report a problem" (2027-01-01_user_feedback.sql): users write, only admins read and resolve.
set client_min_messages = warning;
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000ad') on conflict do nothing;
insert into public.profiles (id, username) values ('00000000-0000-0000-0000-0000000000ad', 'admin1') on conflict do nothing;
insert into public.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000ad');

\echo '== a user can send a message, and nothing but a message'
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.app_feedback (message, page, user_agent) values ('The calendar is empty', '/calendar', 'Firefox');
select test.fails($$insert into public.app_feedback (message) values (E'  ')$$, '23514', 'blank message');
select test.fails($$insert into public.app_feedback (message) values (repeat('x', 2001))$$, '23514', 'too long');
select test.fails($$insert into public.app_feedback (message, user_id) values ('x', '00000000-0000-0000-0000-00000000000b')$$,
                  '42501', 'sending as someone else');
select test.fails($$insert into public.app_feedback (message, resolved_at) values ('x', now())$$, '42501', 'pre-resolved');
select test.fails('select * from public.app_feedback', '42501', 'reading the table');
select test.fails('update public.app_feedback set message = null', '42501', 'editing');
select test.fails('delete from public.app_feedback', '42501', 'deleting');
select test.fails('select public.admin_list_feedback()', '42501', 'non-admin inbox');
select test.fails('select public.admin_resolve_feedback(1, true)', '42501', 'non-admin resolve');

\echo '== 5 per hour each; another user is not affected'
insert into public.app_feedback (message) select 'again ' || g from generate_series(1, 4) g;
select test.fails($$insert into public.app_feedback (message) values ('sixth')$$, '23514', 'sixth in an hour');
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
insert into public.app_feedback (message) values ('hello from B');

\echo '== the download holds your own messages only'
select test.eq((select string_agg(x->>'message', ',') from jsonb_array_elements(public.export_my_data()->'problem_reports') x),
               'hello from B', 'own messages in the export');
select test.ok(public.export_my_data() ? 'premiere_emails_sent', 'rest of the export still there');

\echo '== signed out: nothing'
reset role;
reset request.jwt.claim.sub;
set role anon;
select test.fails($$insert into public.app_feedback (message) values ('x')$$, '42501', 'anon insert');
select test.fails('select public.admin_list_feedback()', '42501', 'anon inbox');
reset role;

\echo '== the admin inbox: newest first, real open count beyond the page, resolve and reopen'
insert into public.app_feedback (user_id, message, created_at)
select '00000000-0000-0000-0000-00000000000c', 'bulk ' || g, now() - make_interval(hours => g) from generate_series(1, 1200) g;
update public.app_feedback set created_at = now() + interval '1 second' where message = 'hello from B';
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000ad';
select test.eq((public.admin_list_feedback()->>'open')::int, 1206, 'open count');
select test.eq(jsonb_array_length(public.admin_list_feedback()->'items'), 100, 'one page');
select test.eq(public.admin_list_feedback()->'items'->0->>'message', 'hello from B', 'newest first');
select test.eq(public.admin_list_feedback()->'items'->0->>'username', 'userb', 'who sent it');
create temp table m as select (public.admin_list_feedback()->'items'->0->>'id')::bigint id;
select test.ok((select public.admin_resolve_feedback(id, true) from m), 'resolve');
select test.eq((public.admin_list_feedback()->>'open')::int, 1205, 'one fewer open');
select test.eq(public.admin_list_feedback(true)->'items'->0->>'message', 'hello from B', 'in the resolved list');
select test.ok((select public.admin_resolve_feedback(id, false) from m), 'reopen');
select test.eq((public.admin_list_feedback()->>'open')::int, 1206, 'open again');
select test.eq(jsonb_array_length(public.admin_list_feedback(true)->'items'), 0, 'resolved list empty again');
select test.ok(not public.admin_resolve_feedback(-1, true), 'unknown message');
reset role;

\echo '== deleting the account deletes its messages'
delete from auth.users where id = '00000000-0000-0000-0000-00000000000b';
select test.eq((select count(*) from public.app_feedback where message = 'hello from B'), 0::bigint, 'gone with the account');
