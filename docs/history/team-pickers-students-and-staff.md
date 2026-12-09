---
title: "Member pick lists show students and staff only: one rule in src/teamRoster.js"
date: 2026-12-07
branches: [claude/project-thread-na4xb4]
commits: []
migrations: []
subsystems: ["Match simulator", "Driver leaderboard", "Human player leaderboard", "Robot match log", "Event rosters"]
---

Found while checking the live match simulator on 2026-12-07 as the admin: the Driver, Operator, Human player and Drive coach dropdowns listed parent accounts and accounts with no role (personal-email sign-ins), because the page read every approved, active profile. The project rule is that a personal-email account with no role is a parent, and a parent-only account is family, not crew.

What changed:

- `src/teamRoster.js` is the one rule for a "pick a member" list: approved, active, and holding a student, mentor, lead or admin role (a parent who is also a student stays). When `member_roles` cannot be read, nobody is left out for their roles, so a list never empties on a read error (the PresenceBoard's existing fallback).
- Read by the match simulator's crew pickers, the drivers and human player rosters (which already had the rule written inline; those copies are removed), the robot match log's member list, and the role board's assign sheet (which had no role filter at all).
- `tests/team-roster.test.js`: keeps students, staff and a parent-and-student; drops parent-only, role-less, inactive and unapproved accounts; the null-roles fallback; positive and negative cases on one fixture.

Not verified: the live pages after deploy as a student (the pickers are staff controls). The robot match log's name map for old records still names everyone, on purpose, so a past match recorded with a parent still shows a name.
