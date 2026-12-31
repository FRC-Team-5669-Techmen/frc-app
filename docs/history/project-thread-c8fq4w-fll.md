---
title: "FLL and volunteer hours work end to end, and scans quietly note the school network"
date: 2026-12-31
branches: [claude/project-thread-c8fq4w]
commits: []
migrations: ["0069", "0070"]
subsystems: ["Check-in", "Hours", "Member standing"]
---

Mr. Pina, 2026-12-31: "fll/volunteer hours also stright up dont work reliebly. that whole process and the many varying scarios of its end to end functionality and use must be reviewed". And, on a quiet flag for scans off the school network: "i believe collecting telemetry and data such as this would be useful to determining sign in legitimacy over making signing in tedious or annoying."

**FLL, 0069.**

- The largest fault: since 0046 (2026-11-06) a student with FRC hours open was refused at the FLL tag until a mentor approved the FRC sign-out. The handbook says the opposite (Section 7, "scan and choose Switch to FLL. The build session ends there and counts"), and nothing in the record shows Mr. Pina asking for the block. The switch is back for every approved member, with a note. A pending request to leave is withdrawn with the reason. Leaving for the day still needs a mentor.
- An FRC session forgotten on an earlier day no longer counts up to the moment of the switch: it closes for review like any other forgotten one.
- The shop tag with FLL hours open signs out of FLL with a note and then offers Start FRC hours. The two tags no longer block each other for 45 seconds: the duplicate window is per tag.
- An FLL sign-out whose answer is lost on weak Wi-Fi is looked up and shown as saved, or said not to be.
- Volunteer hours in the letter count (`_volunteer_hours`) included sessions still waiting for review, or voided; My Hours did not. They now agree.
- The FLL mentor two-week removal counted weeks with no FLL session at all, and posted breaks. It does not now. It was not removing anyone at the time (0044's hold), but would have after winter break.

What it leaves open, on purpose: a student can switch to FLL and then sign out of FLL without a mentor. That is the handbook's rule. A very short FLL session belongs in the review list of the day plan he has not answered yet, and so does the forgotten FLL sign-out, which closes at 10 PM and counts nothing until reviewed.

**The network check, 0070.** Each tag check-in keeps one word: on the school network, not on it, or not compared. No address of a student's phone is stored, and no location or device detail. Mentors and admins see it on `/signouts`; student leads, students and parents do not. Marks are deleted after 45 days (no outside source sets that number). It never refuses a scan. It starts working when a mentor on the school Wi-Fi taps This is the school network.

Proof: 0069 20 SQL checks and 9 mutants, 0070 21 SQL checks and 11 mutants, `signout-boundary` and `checkin-network` in the browser at 375 and 1440.

NOT verified: whether production hands the function a real client address (`cf-connecting-ip`), which shows the first time a mentor taps the button, because the panel prints the network it saved; real phones at the real tags; the live page itself. `mutants-0046.mjs` needs its own running database and was not run again after its one obsolete mutant was removed.

**No real students in this public repository.** Tests, comments, connector examples and older records named real students and carried three school addresses. They are invented people now, or "a student". `tests/no-real-people.test.js` refuses a student school address anywhere, and refuses real names where the private list (kept outside the repository) is present. The student team leaders stay named in the public handbook, which names them on purpose. The earlier versions remain in the git history. The signature sheet link on the family page points at the app's own copy instead of GitHub.
