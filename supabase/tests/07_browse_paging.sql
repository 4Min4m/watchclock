-- Browse grid (browse_catalog): paging through more rows than PostgREST's 1,000 cap returns every
-- visible title exactly once, in order, never one from the caller's own library.
set client_min_messages = warning;

insert into public.shows (id, name, type, tmdb_id, status, needs_enrichment, poster_path, genres, first_air_date)
overriding system value
select 5000 + g, 'Browse ' || lpad(g::text, 4, '0'), 'tv', 500000 + g, 'Ended', false, '/p' || g || '.jpg',
       case when g % 3 = 0 then '{Drama}' else '{Comedy}' end::text[], date '2000-01-01' + g
  from generate_series(1, 1500) g;
insert into public.watchlist_items (user_id, show_id, status)
select '00000000-0000-0000-0000-00000000000a', 5000 + g, 'watching' from generate_series(1, 1500, 10) g;  -- 150 in library

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
create temp table pages as
select o, public.browse_catalog('tv', null, 'name', 'Browse', 200, o) j from generate_series(0, 1400, 200) o;
create temp table seen as
select (r->>'id')::bigint id, r->>'name' name, p.o, ord
  from pages p, jsonb_array_elements(p.j->'rows') with ordinality x(r, ord);

select test.eq((select (j->>'total')::int from pages where o = 0), 1350, 'total excludes the 150 library titles');
select test.eq((select (j->>'hidden_matches')::int from pages where o = 0), 150, 'hidden_matches');
select test.eq((select count(*) from seen), 1350::bigint, 'all pages together return every title');
select test.eq((select count(distinct id) from seen), 1350::bigint, 'no title twice');
select test.ok(not exists (select 1 from seen s join public.watchlist_items w on w.show_id = s.id
                            and w.user_id = '00000000-0000-0000-0000-00000000000a'), 'nothing from the library');
select test.ok((select bool_and(name > prev) from (select name, lag(name) over (order by o, ord) prev from seen) t
                 where prev is not null), 'sorted A-Z across pages');
select test.eq((select (public.browse_catalog('tv', 'Drama', 'name', 'Browse', 60, 0)->>'total')::int), 450, 'genre filter');
select test.eq((select jsonb_array_length(public.browse_catalog('tv', null, 'name', 'Browse', 5000, 0)->'rows')), 200,
               'page size capped at 200');
reset role;
