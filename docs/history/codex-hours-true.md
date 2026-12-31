---
title: "Kickoff attendance and hours"
date: 2026-12-31
branches: [codex/hours-true]
commits: [fe12898, 5d731b1, a0a94f8, 214d91a, 4f3619a, 59d6719, 62c2053, eef2c6b, 1451ef8, 77be283, 320f41a, dcbf992]
migrations: []
subsystems: ["Check-in", "Hours", "Session integrity", "Admin hours management", "Presence board"]
---

## Faults

| What a member or staff member would see | How to reproduce with fictional data | File and line | Result | Could affect Jan 9, 2027? |
|---|---|---|---|---|
| One person appears in the shop after checking out, or has an orphan IN. | Read IN at .123100Z and OUT at .123900Z newest first. Also try the same exact instant with ascending IDs, IN first. | `src/hoursUtils.js:16,81`, `src/attendanceState.js:44`, `src/PresenceBoard.jsx:62`, `src/CheckinPage.jsx:414` | Fixed. Compare sub-millisecond digits and use the database ID tie-breaker. Presence reads now include IDs. | Yes, particularly simultaneous or corrected records |
| A real sign-out request shows as failed on the second phone. | Both phones ask at once before either insert finishes. One can receive 23505. | `src/signout.js:57` | Fixed. Read back a pending request after the conflict, without resending. | Yes |
| Staff see “Approved” for a request another phone sent back. | Return the note on one device, then approve its stale copy on the other. | `src/signout.js:85` | Fixed. Require an approved result. | Yes |
| A member sees “Not sent” or “Not recorded” even though the note or FLL checkout saved. A failed dashboard read can also select direct checkout. | Cut the reply after the write, then recheck. Separately drop only the dashboard request lookup. | `src/CheckinPage.jsx:320`, `src/VolunteerCheckinPage.jsx:232`, `src/HomePage.jsx:197,226` | Fixed. Recover a pending request and keep the typed note on an uncertain result. Main now recovers FLL receipts. A failed dashboard read cannot select legacy checkout. | Yes |
| The tag asks for another sign-out after the member has left. | Auto-close a pending session, then tap Check again. Or let approval win just before Withdraw. | `src/CheckinPage.jsx:338,366,431` | Fixed. Read the attendance ledger before offering another OUT. | Yes |
| The sign-out queue says nobody is in the shop, or says “Not done” beside an actual approval. | Fail the staff attendance read while a student waits, or discard the reply after approval. | `src/SignoutsPage.jsx:46,64,86,97` | Fixed. Report the failed read or uncertain write. | Yes |
| The member checks in but misses a meeting mark or its receipt. | Drop the first meeting lookup, then drop the answer to a committed meeting scan. | `src/signout.js:104,117,124`, `src/CheckinPage.jsx:224,286` | Fixed for recoverable drops. Retry reads and recover the original mark without replaying the write. | Yes, during a meeting |
| A tag scan loses minutes when a staff member confirms an older Quick Pulse. | Arm Sign in now, scan on another device, then confirm at the wall. | `src/QuickPulseControl.jsx:64–86` | Fixed for changes already visible at confirmation. The simultaneous database race is below. | Yes |
| Hours can include a pending or voided checkout, or show a partial total as complete. | Give one counted visit and one pending visit, then lose the review read alone. Try the hours pages, name history and admin search. | `src/MyHoursPage.jsx:43–51`, `src/HoursBoard.jsx:117,134`, `src/AttendanceHistory.jsx:161–164`, `src/MemberHoursAdmin.jsx:95–103`, `src/VerifyHoursPage.jsx:563` | Fixed. Page the supporting ledgers and report incomplete reads. | Yes |
| The admin total includes an unapproved visit, then fails to update on review. The preview quotes the full hour for a half-hour visit. | Start with 1h counted. Add a pending hour with a 30m pause. Approve it with the member panel open. | `src/MemberHoursAdmin.jsx:86–89,123`, `src/VerifyHoursPage.jsx:119,532` | Fixed. Preview 30m. Count 1h before approval, 1h 30m after. | Yes |
| Staff see the previous student's events under the next student's name. | Delay the first search result until after changing to a member with no events. | `src/MemberHoursAdmin.jsx:92,102,153` | Fixed. Ignore obsolete reads. | Yes |
| A linked parent sees 1h 30m today and 12h 30m this season for a student with 1h counted. | Add the paused pending hour and an 11h session starting Jan 6 at 23:00 in Los Angeles. | `src/ParentHomePage.jsx:103–138` | Fixed. Both values are 1h, using counted sessions and the season of each IN. | Yes |
| Downloads and report sums gain or lose time. | Export three one-minute visits. Summing rounded rows gives 0.06h instead of 0.05h. The matrix also turned 2.9975h into 3h. | `src/reporting.js:70,89,155`, `src/HoursBoard.jsx:376,383,403–415` | Fixed. Keep numeric precision in sums and CSVs. Screen formatting is unchanged. | Yes |
| Decided today includes Saturday night on a UTC phone after the clocks change. | At noon March 14 in Los Angeles compare decisions at 07:45 and 08:15 UTC. Only the second belongs to Sunday. | `src/SignoutsPage.jsx:50` | Fixed. Use Los Angeles midnight with its own offset. | No, March 14 |
| Merging duplicate accounts can turn three hours into one. | Merge 08:00–11:00 with 09:00–10:00. The second IN displaces the first. | `supabase/migrations/0020_member_admin.sql:408,422` | **SQL proposal only.** Stop before moving overlapping attendance for staff review. | Yes, if merged |
| FRC standing shows zero for a closed visit that should reach the 12h cap. | Check in Jan 9 at 23:00 and check out Jan 10 at 14:00. Query Jan 9 alone. The OUT lies beyond the query window. | `supabase/migrations/0048_frc_feedback.sql:195` | **SQL proposal only.** Include the later OUT in pairing. | Yes, on a late close |
| Staff double taps create two self INs. | Send two concurrent normal staff check-ins, then a noted OUT. | `supabase/migrations/0069_fll_hours_paths.sql:52` | **SQL proposal only.** Guard ordinary staff scans too, retaining manual corrections. | Yes |
| An ordinary staff sign-out can leave an extra OUT on a second press. | Send the same staff checkout twice. Both succeed, leaving an unmatched OUT. | `supabase/migrations/0069_fll_hours_paths.sql:69` | **SQL proposal only.** Require an open session on the direct path, exempting manual corrections. | Yes |
| A pending member can have time recorded before approval in SQL even though the app shows the gate. | In the harness mark an account unapproved and submit its self IN before approving it. | `supabase/migrations/0069_fll_hours_paths.sql:51`, `src/App.jsx:352` | **SQL proposal only.** Mirror the app approval check for ordinary self INs. | Only if a request reaches SQL outside the gate |
| Two staff writes can both start the same visit. | Send two presence-board INs before the OUT. The database accepts IN, IN, OUT. | `supabase/admin_hours_management.sql:87` | **SQL proposal only.** Lock and recheck the current state in the staff operation. | Yes |
| A new visit can inherit an earlier request, which is then withdrawn instead of approved. | Request sign-out, backfill an OUT, check in again, request again, then approve. | `supabase/migrations/0014_session_signout.sql:171–177` | **SQL proposal only.** Retire stale requests under the member lock before reusing a request. | Yes, after a correction |

## What was tested

Application references use the repaired branch. Database references use the unchanged repository SQL. I started from main at `a9ed407`, recorded failures in local fixtures and PostgreSQL, then retested the changes. Main advanced to `4f1f089` during the hunt. I merged it on this branch and reran the checks with its existing FLL switch and lost-reply handling. The two new migrations in main are unchanged. All names and accounts were synthetic. The browser clock used Los Angeles unless specified.

### Comparisons

- **250 histories, 4,000 visits, 8,000 scans and 905 pending or voided reviews.** Seed 20270109 in `tests/hours-histories.js`. The independent calculation starts from known pairs, takes the lesser of elapsed time and 12h, subtracts the generated in-window pause, skips excluded pairs and adds to the Los Angeles IN date. It computes expected results before reversing the ledger. It imports no application helpers. Each history includes Jan 6 at 23:30 to Jan 7 at 01:30 and the March 14 jump from 01:30 PST to 03:30 PDT. Other starts, lengths, categories, pauses and reviews vary.
- **Zero mismatches in the 250 histories** for the My Hours model, Team Hours breakdown by season, daily matrix, presence history, report totals, parsed CSV and the SQL FRC and volunteer totals. The JS comparisons include a verified 1.25h log and a −0.25h adjustment. The SQL check uses the same scans and reviews with the existing FRC scope and rounds the final FRC sum to hundredths. The separate volunteer sum has no per-row rounding. The targeted late-OUT fault required a narrower reporting window than the randomized comparison.
- **10 rendered histories × 5 views** in `tools/e2e/hours-true.mjs`. Compared the same student's My Hours, Team Hours, presence history, admin computed attendance and downloaded Reports CSV. Used a common season, no extra credits and excluded rows awaiting review. The CSV date also had to match the Los Angeles IN date. The screen test includes 63 checks in total.

| Ledger replayed in fixture mode | Counted time in each of the five views |
|---|---|
| One counted visit and one paused visit awaiting review | 1h |
| One completed visit after repeat taps | 1h 15m |
| Two meetings, approval 40 minutes after request | 3h |
| Venue competition | 1h 30m |
| FLL direct checkout | 1h |
| Two disjoint visits after merge | 3h |
| Jan 9 at 23:15 through Jan 10 at 00:45 | 1h 30m on Jan 9 |
| Reviewed 15h visit | 12h |
| March 14 spring forward | 1h |
| Three one-minute visits | 3m |

**Existing differences left alone.** Compare attendance for the same period. My Hours and Team Hours can also include verified logs and signed adjustments. The wall history, matrix and admin computed sessions cover attendance. Reports can include marked review rows. Use the review filter or omit flagged rows when adding them. Exports include verified logs where applicable and omit staff adjustments under decision 13. Standing counts eligible closed FRC sessions and excludes volunteer time. An open session can appear in a live display before standing credits it. Parent-only accounts stay off the wall. Display rounding remains in place.

### Arrival and departure drills

- `node tools/e2e/hours-wave.mjs` ran 50 students and 10 parents against one shared fixture store in Chromium. The simulated starts spanned 531 seconds from 08:00 on Jan 9, with 150–550 ms latency, 10 dropped first reads and 15 discarded write replies. All 60 appeared in the presence calculation, all 60 duplicate taps were recognized, and 60 approvals left 60 pairs and zero people checked in. All 60 member models, history calculations, rendered Team Hours rows and rows in three downloads matched the expected elapsed times. Checked three admin selections and two wall histories. The wall listed all 50 students. A stale staff confirmation left one original IN. A separate exact timestamp tie went from one person present to zero.
- `node tools/e2e/hours-tags.mjs` exercised the tag and note forms, a fresh duplicate tag, Present at 08:05, Late at 10:25 and one approval at 11:05. A dropped meeting lookup and lost meeting reply took two reads of the meeting list and one mark write. A targeted event received competition credit. A waiting account had zero scans before approval and one after a new tap at 11:45. A lost FLL checkout reply left one pair.
- `node tools/e2e/hours-replies.mjs` checked five outcomes on dashboard, staff queue and tag, including the approval/withdrawal race. The screen drill also dropped review reads on four routes, swapped members with the old read still pending, checked parent totals, approved a paused review and checked the tag again after automatic withdrawal.
- `tools/sql-harness/hours-true.mjs` used a disposable Unix-socket database and up to 16 connections. 60 arrivals took 1,745 ms in the baseline run with artificial delays, 10 client disconnections before execution and 15 repeat attempts after reading back. Every member finished with one IN and one OUT. Two concurrent phones produced one student IN, one pending request and one approved OUT despite concurrent approvers. Approval after a delay stamped the decision time. Four meeting calls produced two marks and no extra hours. Two auto-close calls produced one OUT and one review. A stale rescan produced IN, OUT, IN. An approval after automatic withdrawal added no OUT. A disjoint merge preserved 1h + 2h.
- **Already working, left alone.** The normal student self-scan guard, direct FLL checkout, the restored FRC-to-FLL switch with a note, required work note and approval boundary for leaving a build session, decision-time cutoff, meeting idempotence, venue category and parent-only venue refusal, stale rescan, auto-close idempotence, non-overlapping merge, 12h cap and Los Angeles IN-day rule passed. No new earning rule or new visual design.
- **Database results.** The ten existing SQL test files passed 250/250 both before and after the proposal. The extra harness printed seven separate findings on the unmodified schema. It asserts zero in proposal mode, which passed on a fresh database. The existing race harness passed 11/11 through 0046, including eight concurrent check-in trials and two negative controls. Its historical mutation anchor no longer matches the wrapped function on the full schema. The new tests used the full schema through 0070.

### Repeat locally

Use fixture mode and the disposable SQL harness only. The baseline run prints findings separately from the existing SQL suite. The last command extracts only the proposal block below and checks it in another disposable database.

```bash
node tools/e2e/hours-true.mjs
node tools/e2e/hours-tags.mjs
node tools/e2e/hours-wave.mjs
node tools/e2e/hours-replies.mjs
node tools/sql-harness/run.mjs --migrations 0001-0046 --tests none --node tools/sql-harness/race-0046.mjs
checks=$(ls supabase/migrations/{0014,0020,0046,0048,0051,0065,0066,0068,0069,0070}*rls_test.sql | paste -sd,)
node tools/sql-harness/run.mjs --tests "$checks" --node tools/sql-harness/hours-true.mjs
HOURS_PROPOSAL=1 node tools/sql-harness/run.mjs \
  --mutant-sql "$(sed -n '/^```sql$/,/^```$/p' docs/history/codex-hours-true.md | sed '1d;$d')" \
  --tests "$checks" --node tools/sql-harness/hours-true.mjs
```

### Repository checks

| Command | Summary |
|---|---|
| `npm run build` | 408 modules transformed, built in 9.64s. Service worker built in 193ms. Precache 222 entries (3073.56 KiB). |
| `npm test` | Test Files 150 passed (150). Tests 1951 passed, 1 skipped (1952). |
| `npm run test:checkin` | checkin e2e: 55/55 passed (375 and 1440) |
| `npm run test:features` | features e2e: 10024/10024 passed (375, 1152, 1440) |
| `npm run ds:audit` | 36 aliases × 3 grounds, 79 components verified, 315 files scanned. |
| `npm run discord:calendar:test` | 19/19 passed |
| `npm run history:verify` | 50 entries, 109839 bytes, byte and SHA-256 comparisons identical. |

I stopped the superseded feature run after main changed. An interim targeted rerun caught an outdated list of columns in the wall privacy test. The test now expects the event ID for ordering and still requires zero review reads for non-staff. The merged run passed 339/339 display-history checks.

## What was not checked

- No real members, live app, site, database, production credentials, deployed policies or scheduled jobs were accessed. The database proposals remain unapplied. No migration was created. The optional private-name check was skipped because the private list was unavailable and no real member data was requested.
- The arrival drill used virtual times and simulated drops. It did not measure 60 physical phones, NFC hardware, actual Wi-Fi, radio handoffs or a proxy disconnect mid-transaction. The SQL functions that call `now()` ran on the harness clock. Historical rows and the browser supplied the exact 2027 dates.
- The fixture uses a table fallback for some writes and cannot execute PostgreSQL locks, account merge or cron. The browser compared the resulting ledger shapes. The SQL harness executed the actual operations, including invoking auto-close manually. The ten rendered cases are separate fixture replays. The 250 random histories exercised calculators and SQL, without driving every page 250 times.
- The stale Quick Pulse check cannot serialize a change after the last client read. The proposed staff guard identifies the existing operation by its reason string. A complete OUT followed by a different IN in that gap would require the expected IN ID in the staff call. The stale-request proposal acts when a new request reaches the server. An already-open waiting screen can still require a withdrawal or refresh. The proposal has not been benchmarked on a production-size archive.
- Persistent outages, simultaneous overlapping meeting windows, every possible order of conflicting manual edits and every calendar day were not exhaustively tested. No credit was inferred for ambiguous overlaps, missing records or a tap before account approval.

## Database proposals for review only

The following changes target the disposable harness schema through 0070. They preserve the 0054 wrappers, grants and audited manual corrections. The replacements require exact, unique anchors and abort on drift. Review the resulting function definitions before any deployment. No migration accompanies this report.

```sql
do $proposal$
declare
  patch record;
  definition text;
begin
  for patch in select * from (values
    -- Keep a late checkout visible to LEAD even after the reporting window.
    -- The existing 12-hour clamp, pauses and review exclusions still apply.
    ('public._member_hours(uuid,timestamptz,timestamptz)',
     $old$event_time >= p_from - interval '1 day' and event_time < p_to + interval '13 hours'$old$,
     $new$event_time >= p_from$new$),

    -- Two staff phones can race on the normal self scan too. Keep historical
    -- manual entries available. The existing trigger already holds lock 4614.
    ('public.attendance_events_self_out_guard()',
     $old$if not public.is_staff() and v_last.type='in' then$old$,
     $new$if not coalesce(new.manual_entry,false) and v_last.type='in' then$new$),

    -- Mirror the existing app approval gate on ordinary self check-in.
    -- Keep manual corrections, closing an existing session and staff actions.
    ('public.attendance_events_self_out_guard()',
     $old$if new.type='in' then$old$,
     $new$if new.type='in' then
    if not coalesce(new.manual_entry,false) and not exists (
      select 1 from public.profiles where id=new.user_id and approved
    ) then
      raise exception 'Account approval is pending.' using errcode='42501';
    end if;$new$),

    -- After the manual correction exemption, a staff direct OUT must
    -- still close an IN. The existing member lock covers this read.
    ('public.attendance_events_self_out_guard()',
     $old$if public.is_staff() then return new; end if;$old$,
     $new$if public.is_staff() then
    if v_last.type is distinct from 'in' then
      raise exception 'No open session.' using errcode='22023';
    end if;
    return new;
  end if;$new$),

    -- Request and approval must take the same member lock first. A request
    -- attached to an earlier IN must not represent a later visit.
    ('public.request_signout__unwatched(text,boolean,text,text)',
     $old$select id, type into v_last from public.attendance_events
   where user_id = v_uid order by event_time desc limit 1;$old$,
     $new$perform pg_advisory_xact_lock(hashtextextended(v_uid::text,4614));
  select id,type into v_last from public.attendance_events
   where user_id=v_uid order by event_time desc,id desc limit 1;
  update public.signout_requests set status='withdrawn', decided_at=now(),
    reason='The requested session already ended.'
   where member_id=v_uid and status='pending' and in_event_id is distinct from v_last.id;$new$),

    -- Limit the guard to the existing Quick Pulse operation. A dedicated
    -- RPC carrying the expected IN id would also cover an intervening OUT/IN.
    ('public.staff_add_event__unwatched(uuid,text,timestamptz,text,text)',
     $old$insert into public.attendance_events$old$,
     $new$if p_reason='Staff override from the presence board' then
    declare last_event public.attendance_events;
    begin
      perform pg_advisory_xact_lock(hashtextextended(p_member::text,4614));
      select * into last_event from public.attendance_events where user_id=p_member
       order by event_time desc,id desc limit 1;
      if last_event.type='in' and public._la_date(last_event.event_time)<>public._la_today()
         and now()-last_event.event_time > interval '12 hours' and p_type='in' then
        perform public._close_stale_session(last_event.id);
      elsif coalesce(last_event.type,'out')=p_type or
        (p_type='out' and exists(select 1 from public.signout_requests
          where in_event_id=last_event.id and status='pending')) then
        raise exception 'Attendance changed. Refresh before acting.' using errcode='22023';
      end if;
      p_event_time := greatest(clock_timestamp(),last_event.event_time+interval '1 millisecond');
    end;
  end if;
  insert into public.attendance_events$new$),

    -- Never infer who gets overlapping hours. Stop before moving either ledger
    -- if combining them would interrupt an IN with another account's event.
    ('public.admin_merge_member__unwatched(uuid,uuid,text)',
     $old$-- Every member column the database has must be one this merge knows.$old$,
     $new$perform pg_advisory_xact_lock(hashtextextended(least(p_from,p_into)::text,4614));
  perform pg_advisory_xact_lock(hashtextextended(greatest(p_from,p_into)::text,4614));
  if exists (
    select 1 from (
      select user_id,type,lead(user_id) over(order by event_time,id) as next_user
      from public.attendance_events where user_id in (p_from,p_into)
    ) combined where type='in' and next_user<>user_id
  ) then
    raise exception 'Review overlapping attendance before merging.' using errcode='22023';
  end if;$new$)
  ) as changes(signature,original,replacement)
  loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if cardinality(string_to_array(definition,patch.original)) <> 2 then
      raise exception 'Unexpected definition for %',patch.signature;
    end if;
    execute replace(definition,patch.original,patch.replacement);
  end loop;
end $proposal$;
```
