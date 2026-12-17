-- ============================================================
-- 0065_checkin_location_off.sql -- check-in no longer needs location
-- (ledger: docs/prompt-ledger/entries/project-thread-amfmx2.md).
--
-- WHY. Mr. Pina, 2026-12-17: "Completely turn off geolocation for checking
-- in for frc. too many issues". The app stops asking the phone for a
-- location (src/geo.js LOCATION_REQUIRED). The one server check that needed
-- a fix was event_venue_checkin (0051), which refused a competition
-- check-in without precise coordinates within 150 m of the venue. It now
-- accepts the check-in from any approved member while the competition's
-- venue check-in is on and the event is running, exactly as an exempt
-- member was accepted before. Coordinates, if a client still sends them,
-- are ignored. geo_ok is written null (not checked), so the Verify hours
-- "outside the geofence" flag, which reads geo_ok = false, does not fire.
--
-- Same signature, so a deployed client keeps working.
--
-- TO UNDO: paste event_venue_checkin from 0051 again, then
--   select public.security_watch_wrap_all();
-- ============================================================

do $pre$
begin
  if to_regprocedure('public.event_venue_checkin(uuid,double precision,double precision,double precision)') is null then raise exception '0065 needs 0051 (event_venue_checkin)'; end if;
  if to_regprocedure('public.security_watch_wrap_all()') is null then raise exception '0065 needs 0054 (security_watch_wrap_all)'; end if;
end
$pre$;

create or replace function public.event_venue_checkin(p_event uuid,p_lat double precision,p_lon double precision,p_accuracy double precision)
returns uuid language plpgsql security definer set search_path=public
as $fn$
declare v public.event_checkin_venues; ending timestamptz; result uuid;
begin
 if not public._role_board_member_ok() then raise exception 'Approved membership required' using errcode='42501'; end if;
 select e.ends_at into ending from public.events e where e.id=p_event and e.kind='competition' and e.starts_at<=now() and e.ends_at>now();
 select * into v from public.event_checkin_venues where event_id=p_event and enabled;
 if ending is null or v.event_id is null then raise exception 'Event check-in is not active' using errcode='22023'; end if;
 -- Location is not checked (0065). The existing self-attendance trigger still
 -- serializes and refuses open sessions.
 insert into public.attendance_events(user_id,type,location,method,category,geo_ok,event_time)
 values(auth.uid(),'in','event:'||p_event,'nfc','competition',null,now()) returning id into result;
 return result;
end $fn$;
revoke all on function public.event_venue_checkin(uuid,double precision,double precision,double precision) from public,anon,authenticated,service_role;
grant execute on function public.event_venue_checkin(uuid,double precision,double precision,double precision) to authenticated;

select public.security_watch_wrap_all();
