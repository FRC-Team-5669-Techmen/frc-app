---
title: "The codex/hours-true fault hunt, checked: its app fixes kept, three faults it added fixed, six of its seven database rules built"
date: 2027-01-01
branches: [claude/project-thread-c8fq4w, codex/hours-true]
commits: []
migrations: ["0071"]
subsystems: ["Check-in", "Hours", "Presence board", "Roster, access and capabilities"]
---

The ask, through the project's coordinator on 2027-01-01: ChatGPT's branch `codex/hours-true` says it fixes 14 sign-in and hours faults, 13 of which could show on Kickoff day (January 9). Check it against the FLL and volunteer fixes of 2026-12-31, hunt for faults in it, say which of its seven proposed database changes are needed and why, and leave it ready to go live. Its own record is `docs/history/codex-hours-true.md`, left as written. This entry is the check.

**How it was checked.** The branch was merged onto `main` at `4f1f089` (it merged cleanly, and the FLL switch of 0069 and the network check of 0070 were untouched by it). Each of its claims was then driven, not read: its oracle over 250 scrambled histories, its database drill against a real PostgreSQL 16 with every migration applied, its browser drills, and the whole gate.

**What holds.** Its app changes are right and stay: one event order everywhere (`compareEvents`: time, then the microseconds `Date.parse` drops, then id, which is the database's order), every "newest event" read ordered by `event_time desc, id desc`, the hours pages refusing to show a total built from part of the data, sessions awaiting review left out of every total in the same way, a sign-out request read back after a dropped answer, a withdrawal that re-reads the ledger, and the approver's list read again after a refusal.

**Three faults it added, fixed here.**

1. A dropped answer to the meeting mark threw, and the throw replaced a saved check-in with the No signal fault screen. Thirty students scan into one meeting on weak Wi-Fi, so this is the Kickoff case. `meetingCheckin` (`src/signout.js`) now sends the call again (the server keeps the first mark, so the present or late it earned stands), then reads the mark, and only then answers `{ missed: true }`. The receipt says MEETING NOT MARKED and to tap the tag again. The check-in receipt is never replaced.
2. `/signouts` replaced the whole page with an error on any failed 15-second refresh, which threw away a reason a mentor was typing. Only a failed FIRST load is a full error now; a failed refresh is a line above the kept list.
3. The hours downloads wrote raw floats (0.016666666666666666). They write four decimals, which is a third of a second and sums to the page's total.

Smaller: `compareEvents` took only ISO strings and compared ids with `localeCompare`, which is not the database's order for two events in one microsecond; it takes a Date or a number now and compares ids as plain strings. `VerifyHoursPage` no longer throws on a session whose event is missing.

**The seven database proposals. Six are needed, one is not.** They are migration 0071, with a 32-check test beside it.

1. `_member_hours` read events only to 13 hours past the range, so a session approved later than that lost its hours in standing while My Hours showed them. NEEDED: late approvals are in the live data. The upper bound is gone; the 12-hour cap per session is unchanged.
2. The self-scan guard let staff write IN over IN, and a lead is staff and scans every day. NEEDED. An audited correction (`manual_entry`, which no client can set) may still write one.
3. A self IN from an account nobody approved. NOT TAKEN. The app keeps those accounts off the tag screen, their rows show on no board and count for nothing, and a new refusal on the sign-in path is the thing Mr. Pina asked to be rid of ("tons of refusals").
4. A staff direct OUT with no open session wrote a stray OUT. NEEDED. It answers P0002, which the tag already handles by re-reading.
5. `request_signout` reused a waiting request from a session that had ended, so a mentor approved the wrong session's note. NEEDED. It takes the member lock and withdraws the stale request first.
6. Quick pulse wrote whatever the button said, so two staff, or a staff tap after the student's own scan, wrote IN, IN. NEEDED, but built as its own function, `staff_pulse(p_member, p_type, p_expect)`, which compares the newest event with the one the screen read under the member lock. The proposal keyed the check on the reason text of `staff_add_event`, which any other caller with the same words would trip.
7. Merging two accounts whose sessions overlap produced IN, IN, OUT, OUT on one member. NEEDED. `admin_merge_member` refuses and names the days. The check is patched into the live function at a comment anchor and the migration says in a NOTICE whether it went in; it does not fail the run if the anchor is gone.

0071 ends with `security_watch_wrap_all()` and prints two counts (no names).

**Measured, 2027-01-01, on this tree.** `npm run build` green. `npm test` 1,956 of 1,956 in 150 files. `ds:audit` ok. `discord:calendar:test` 19 of 19. `history:verify` lossless. `test:checkin` 55 of 55. SQL harness 1,579 of 1,579 checks across 67 files, every migration applied twice. `tools/sql-harness/mutants-0071.mjs`: 13 of 13 permissive mutants caught. `tools/sql-harness/hours-true.mjs` against the database with 0071: 0 findings. The four hours drills (`tools/e2e/hours-{true,tags,wave,replies}.mjs`) pass; the replies drill caught a slip in fix 2 above (a failed FIRST read still showed an empty shop), fixed before landing. `test:features`: 10,024 of 10,024 at 375, 1152 and 1440.

One older test changed for a reason worth knowing: `0019_connector_writes_rls_test.sql` check 15 had a mentor press Check Out while not signed in and expected a row. Under rule 4 that is refused, so the test signs the mentor in first.

**Not verified.** Real phones. The live page. The text of `admin_merge_member` in production, which decides whether the merge check installs (read the Migrate log's NOTICE). Whether more faults remain that neither hunt found.

**Landed** on `main` on 2027-01-01, after Mr. Pina chose on a card to put the sign-in fixes live before Kickoff. Rule 1 changes a calculation, not a record: about 13 old sessions approved late now count their capped 12 hours in the weekly standing number, as My Hours already showed; he was told.

**Not done, on purpose.** The old records (forgotten sign-outs, twelve-hour sessions, double check-ins) are untouched: they wait for his tap.
