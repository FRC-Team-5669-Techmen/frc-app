---
title: "Unofficial meetings stop counting for standing (0064)"
date: 2026-12-17
branches: ["claude/project-thread-amfmx2"]
commits: []
sql: ["supabase/migrations/0064_unofficial_meetings.sql"]
subsystems: ["standing", "scheduling"]
---

Mr. Pina, 2026-12-16: "techman standing is misled. last two meeting times were not official". The daily standing check of 2026-12-16 13:20 UTC had held itself (36 of 37 members at once) and at 13:40 the onboarding deadline check proposed Carter Brock's removal.

**What the meeting rule counted.** `_standing_meeting_details` (0048) took every event of kind `meeting`, so the Team meeting rows of Fri Dec 11 and Tue Dec 15 counted against every member who was absent, and so would the Wed Jan 6 and Thu Jan 7 daily meetings, whose notes say not mandatory. `events.mandatory` could not be the switch: on a meeting it makes an absence emergency-only (`request_absence`, 0025).

**What changed.**
- `events.official` (default true). A meeting with `official = false` is left out of every standing count (month percent, the weekly miss check on probation, My standing, Team standing, the evidence view), because all of them read `_standing_meeting_details`, which now filters on it.
- `events_official_guard`: only staff, or the server with no session, change it. A member with the `events.create` permission writes events directly, and would otherwise have been able to mark their own meeting as not counting.
- `staff_set_meeting_official(event, official)`, staff only, called by the schedule's edit form ("Official meeting" on a meeting, staff only, shown once 0064 is applied) and so reachable from the Techmen connector. Unofficial meetings carry a "not counted" tag on the schedule.
- The four rows above set to `official = false` by id.

**What the hold actually was.** The 36 of 37 comes from the weekly HOURS rule, not from these meetings: every daily run since 2026-11-02 has been held and rolled back, so each run re-judges every week since then and opens hours probation for any member with one week under 2 hours. A missed meeting opens nothing weekly (it matters only on probation, and to the month percent). So 0064 makes December's meeting percent honest but will not by itself clear the hold.

**Carter Brock.** His proposal reads "The first-two-weeks checklist was due 2026-12-15 and is not done", from `onboarding_deadline_check` (0017); it reads no meeting data. Left as it is. The three other open removal proposals (Andrew, Joseph Tran, Steven) are the same checklist kind, from November.

**Measured.** SQL harness: the new test 17/17, with 0048 (54/54) and 0044 (11/11) still green. Three permissive mutants (the `official` filter dropped, the staff check in the switch dropped, the trigger's staff test dropped) each turned the named rows red.

**Not verified.** The live database until Migrate applies 0064; the schedule switch in a browser against the live app.

## Check-in location turned off (0065)

Mr. Pina, 2026-12-17: "Completely turn off geolocation for checking in for frc. too many issues".

- `LOCATION_REQUIRED = false` in `src/geo.js`. `/checkin` and `/checkin-volunteer` skip the GPS fix entirely and check in from the Confirm tap. The location error screens stay in the code for the day the switch is turned back on.
- `event_venue_checkin` (0065) no longer needs coordinates; the event window, the enabled venue, membership and the open-session guard still apply. During a competition, a generic tag shows the venue chooser to everyone.
- New check-ins write `geo_ok` null, so the Verify hours geofence anomaly (which reads `geo_ok = false`) does not fire on them. The roster's per-member and per-event location exemptions are kept but now change nothing.
- Measured: `test:checkin` 53/53 with the geofence steps rewritten (2 km away, permission denied and exempt all check in, 0 location requests counted on the page); frc-operations 299/299; 0065 test 7/7; 0051 test 76/76 both before and after 0065; 1930 unit tests.
- Not verified: a real phone against production.
