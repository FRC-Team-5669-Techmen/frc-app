# 0036 Internal database helpers closed to browser roles, and a census that keeps them closed
- Issued: 2026-12-06 (project thread "Make ideabosco.com bulletproof", the security update Mr. Pina asked for, extended to the Techmen app)
- Model: Fable 5.2. Mode: solo (the "Finish the Techmen app asks" thread was told; this touches no file under src/).
- Owns: supabase/migrations/0052_internal_helpers_closed.sql; supabase/migrations/0052_internal_helpers_closed_rls_test.sql; docs/history/internal-helpers-closed-0036.md; docs/subsystems/database.md (one trap); this entry
- Migration permitted: yes. Claims: 0052. Highest on origin/main at claim: 0051.
- Status: landed on main (see docs/history/internal-helpers-closed-0036.md); SQL 1288/1288, new test 15/15 and 8/15 without the migration
