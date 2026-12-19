-- ============================================================
-- 0067_auto_close_check.sql -- report the 10 PM auto-close job, and put
-- it back if it is missing
-- (ledger: docs/prompt-ledger/entries/project-thread-dm7ugh.md).
--
-- WHY. On 2026-12-18 eight build sessions stayed open overnight although
-- sql/forgotten_checkout.sql schedules auto_close_open_checkins() at 08:00
-- UTC every day. Nothing outside the database can see pg_cron, so this file
-- prints what the live project has (as NOTICE lines in the Migrate log: the
-- job, its last runs, and counts only, never a name), and schedules the job
-- again if it is not there. It changes nothing else.
--
-- TO UNDO: nothing to undo unless it scheduled the job; then
--   select cron.unschedule('auto-close-checkins');
-- ============================================================

do $report$
declare r record; n int; has_runs boolean := to_regclass('cron.job_run_details') is not null;
begin
  raise notice '0067 function auto_close_open_checkins: %',
    coalesce((select 'present, owner ' || pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
              where s.nspname = 'public' and p.proname = 'auto_close_open_checkins' limit 1), 'MISSING');
  raise notice '0067 cutoff setting: %', coalesce((select value from public.app_settings where key = 'auto_close_cutoff'), 'none (22:00 default)');
  n := 0;
  if to_regclass('cron.job') is not null then
    for r in execute $q$select to_jsonb(j) as j from cron.job j where command ilike '%auto_close%' or jobname ilike '%auto%close%'$q$ loop
      n := n + 1;
      raise notice '0067 job: %', r.j;
    end loop;
  end if;
  raise notice '0067 auto-close jobs found: %', n;
  if has_runs then
    for r in execute $q$select d.status, d.start_time, left(coalesce(d.return_message, ''), 300) as msg
                         from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                        where j.command ilike '%auto_close%' order by d.start_time desc limit 8$q$ loop
      raise notice '0067 run %: % %', r.start_time, r.status, r.msg;
    end loop;
    for r in execute $q$select j.jobname, count(*) as runs, max(d.start_time) as last_run,
                                count(*) filter (where d.status <> 'succeeded') as not_ok
                         from cron.job_run_details d join cron.job j on j.jobid = d.jobid
                        where d.start_time > now() - interval '3 days' group by j.jobname order by 1$q$ loop
      raise notice '0067 any job last 3 days: % runs %, failed %, last %', r.jobname, r.runs, r.not_ok, r.last_run;
    end loop;
  else
    raise notice '0067 cron.job_run_details: not available';
  end if;
  select count(*) into n from public.session_reviews where created_at > now() - interval '14 days';
  raise notice '0067 auto-closed sessions in the last 14 days: %', n;
  select count(*) into n from (
    select distinct on (user_id) user_id, type, event_time from public.attendance_events
     order by user_id, event_time desc, id desc) l
   where l.type = 'in' and now() - l.event_time > interval '12 hours'
     and (l.event_time at time zone 'America/Los_Angeles')::date < (now() at time zone 'America/Los_Angeles')::date;
  raise notice '0067 members whose newest event is an IN older than 12 hours: %', n;
end
$report$;

-- Put the job back only when it is missing; an existing job is left exactly as it is.
do $fix$
begin
  if to_regclass('cron.job') is not null
     and to_regprocedure('public.auto_close_open_checkins()') is not null
     and not exists (select 1 from cron.job where command ilike '%auto_close_open_checkins%') then
    perform cron.schedule('auto-close-checkins', '0 8 * * *', 'select public.auto_close_open_checkins()');
    raise notice '0067 scheduled auto-close-checkins at 08:00 UTC';
  end if;
end
$fix$;
