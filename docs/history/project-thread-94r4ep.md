---
title: "Remove a member from the team and keep them out (ledger 0049, migration 0063)"
date: 2026-12-09
branches: [claude/project-thread-94r4ep]
commits: []
migrations: ["0063_member_removal.sql", "0063_member_removal_rls_test.sql"]
subsystems: ["Roster, access and capabilities", "Testing", "Documentation"]
---

What changed: the app had no way to take a member off the team for good short of the hard delete, which also destroys their records. Inactive hides a member from team lists and from the features whose access predicates read status, and taking the student role away looked like it worked, but `claim_profile()` approves every school-domain address and grants the default student role again when an account holds none, so both lasted only until the next sign-in. 0063 adds the status `removed`, `admin_remove_member(p_member, p_reason)` (admin only, never yourself, a reason required) and a guard at the top of `claim_profile()` that refuses a removed member, clears approval and drops roles before the domain rule runs. The rest of `claim_profile()` is 0050's body unchanged. The removal also takes the roster invitation and push subscriptions and drops upcoming role-board entries and event sign-ups; it keeps hours, attendance, scouting and every other record, and writes one `member_admin_log` row (`remove`) holding what was taken. The roster hides removed members the way it hides folded ones. `security_watch_wrap_all()` runs at the end, per 0054's rule.

Decisions: a new status rather than changing what inactive means, because inactive is also used for members who simply stopped coming and must be able to walk back in by signing in. Records are kept: deleting them is a separate, irreversible decision that stays with `admin_delete_member`. Letting someone back is setting their status to active, after which the ordinary domain rule approves them.

Measured: the 0063 test, 15/15 in the SQL harness (refusals for anon, a student, self-removal and an empty reason; the removal; roles taken; one log row; attendance rows unchanged; a removed member refused at sign-in while another school-domain student signs in; back to active signs in with the student role). Two permissive mutants, the sign-in guard dropped (13/15) and the admin check dropped (12/15), both turned it red; the file was restored and md5-matched.

Not verified: the live project until Migrate applies 0063; real sign-in through Supabase Auth; the connector entry, which the registry build generates on push.
