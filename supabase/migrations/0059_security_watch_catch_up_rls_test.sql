-- Disposable, one transaction, no changes persist. Run after 0059.
-- Read every PASS/FAIL row and the summary.
begin;
create temp table t59_results(n int primary key, check_name text, result text, detail text) on commit drop;
create function pg_temp.rec(n int,label text,ok boolean,detail text default '') returns void language sql as $fn$
 insert into t59_results values(n,label,case when coalesce(ok,false) then 'PASS' else 'FAIL' end,detail)
$fn$;
do $checks$
declare n int; m int; w int;
begin
  -- 1: nothing role-gated is left unwatched after 0059.
  select count(*) into n from public._security_watch_candidates();
  perform pg_temp.rec(1, 'no role-gated function is left unwatched', n = 0, n::text);
  -- 2 (positive control): the census is live, it finds a gated function that
  -- has had its wrapper removed, so check 1 is not passing on an empty query.
  select count(*) into w from pg_proc where proname like '%\_\_unwatched';
  perform public.security_watch_unwrap_all();
  select count(*) into m from public._security_watch_candidates();
  perform pg_temp.rec(2, 'unwrapped, the census sees every gated function again', m > 0 and m >= w, m || ' found, ' || w || ' were wrapped');
  -- 3: wrapping again restores the same count and leaves nothing behind.
  perform public.security_watch_wrap_all();
  select count(*) into n from public._security_watch_candidates();
  select count(*) into m from pg_proc where proname like '%\_\_unwatched';
  perform pg_temp.rec(3, 'rewrapping restores every wrapper', n = 0 and m = w, n || ' left, ' || m || ' wrapped of ' || w);
  -- 4: the wrapped body is closed to browser roles (only the wrapper is callable).
  select count(*) into n from pg_proc p where p.proname like '%\_\_unwatched'
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  perform pg_temp.rec(4, 'no hidden body is callable from a browser', n = 0, n::text);
end $checks$;
select n, check_name, result, detail from t59_results order by n;
select count(*) filter (where result='PASS') || '/' || count(*) || ' passed' as summary from t59_results;
rollback;
