# project-thread-dm7ugh NFC volunteer sign-in refused after a waiting sign-out
- Issued: 2026-12-19
- By: Claude Code project thread, requested by Mr. Pina ("Students can't use nfc sign in for volunteer hours", photo of "Could not record your volunteer attendance (22023)")
- Owns: supabase/migrations/0066_stale_session_rescan.sql and its test, src/VolunteerCheckinPage.jsx, tests/stale-session-rescan.test.js, docs/subsystems/checkin.md, this entry and docs/history/project-thread-dm7ugh.md.
- Migration permitted: yes, 0066 (next free number on origin/main fa4a043).
- Status: complete
- Branch: main (solo mode, decision 05)
- 2026-12-19 follow-up (coordinator: find why the 10 PM auto-close did not run): 0067_auto_close_check.sql reports the live pg_cron job and its runs as NOTICE lines in the Migrate log and schedules the job only if it is missing. Migration permitted: yes, 0067.
- 2026-12-19 fix: 0067 showed the function and job were never installed live. 0068_auto_close_installed.sql and its test install and schedule it. Migration permitted: yes, 0068.
