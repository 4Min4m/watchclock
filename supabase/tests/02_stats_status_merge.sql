-- Stats stay exact through show status changes (completion resync) and a duplicate merge.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
\echo '== ST1 show 7 goes Returning -> Ended (resync_completion_on_status_change)'
update public.shows set status = 'Ended' where id = 7;
select test.no_drift('ST1');
\echo '== ST2 show 8 Ended -> Returning Series'
update public.shows set status = 'Returning Series' where id = 8;
select test.no_drift('ST2');
\echo '== MG merge duplicate show 60 (copy of show 10, user A watched half of it, some identical watched_at) into 10'
insert into public.shows (id, name, type, status, needs_enrichment) overriding system value values (60, 'Show 10 dup', 'tv', 'Ended', false);
insert into public.seasons (show_id, season_number) select 60, n from generate_series(1,3) n;
insert into public.episodes (show_id, season_id, season_number, episode_number, runtime_min, air_date)
select 60, s.id, e.season_number, e.episode_number, e.runtime_min, e.air_date
  from public.episodes e join public.seasons s on s.show_id = 60 and s.season_number = e.season_number
 where e.show_id = 10 and e.season_number > 0;
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into public.user_watch_history (user_id, episode_id, watched_at, source)
select auth.uid(), d.id, coalesce(h.watched_at, now() - d.id * interval '1 min'), 'manual'
  from public.episodes d
  join public.episodes c on c.show_id = 10 and c.season_number = d.season_number and c.episode_number = d.episode_number
  left join public.user_watch_history h on h.episode_id = c.id and h.user_id = auth.uid() and d.episode_number % 2 = 0
 where d.show_id = 60 and d.season_number <= 2;
reset role;
select test.no_drift('MG');
select test.eq((public.preview_show_merge(60, 10)->>'clean')::boolean, true, 'merge preview clean');
select public.merge_duplicate_show(60, 10);
select test.ok(not exists (select 1 from public.shows where id = 60), 'duplicate deleted');
select test.no_drift('MG');
select test.eq(test.completion_mismatches(), 0::bigint, 'completion rows vs rule after merge');
