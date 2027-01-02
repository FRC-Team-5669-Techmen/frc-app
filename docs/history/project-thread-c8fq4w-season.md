---
title: "The codex season rehearsal, checked: kept, with three changes before landing"
date: 2027-01-02
branches: [claude/project-thread-c8fq4w, handover-season]
commits: []
migrations: []
subsystems: ["Build season", "Robot design calculators", "Event scouting", "Pit display", "Match strategy", "Event rosters", "Scheduling"]
---

The ask, through the project's coordinator on 2027-01-02: check ChatGPT's build season and competition weekend bundle (one commit on `e3e4342`) and land what holds in the same push as the standing email fix (0072). Its own records, `codex-build-weeks.md` and `codex-comp-weekend.md`, are left as written. This is the check.

**Kept.** The calculator physics and motor weights, link-safe inputs, source age on Build season, unique matches and missing climbs in scouting, the freshest of two match sources, null scores in strategy, and read ages on every competition page. It changes no recorded hours, standing or saved data: the standing change is in the fixture only.

**Changed.**
- My schedule hid Now and Next on any failed read, so one dropped poll blanked the card. It now hides them only when a part has never been read for that event (`missing`). `tools/e2e/comp-weekend.mjs` checks both directions.
- Every scouting phone asked for the whole pick board, saved matches included, once a minute. Scouting now asks every 5 minutes and when the page is shown again; the pit and strategy pages stay at one minute (`useBoardSource(eventId, every)`).
- The schedule's Try again buttons had no style and were under 44px.

**Checked and left.** `buildRead` refuses a whole snapshot for one odd field. The live season read passed it, and ideabosco.com's table constraints (0536, 0274 there) keep every field it checks in shape, so it stays strict. Parts and leads are empty in the live season, so real rows have not been through it.

**Not built.** The bundle proposes a database rule to ignore an older robot snapshot that arrives late. Only two edits saved within the same moment can cross, the next edit repairs it, and the open page already refuses the older one.

**Open.** The pit display and the strategy page show different win chances, because one uses outside ratings and the other our own scouting. Which one the team should trust is a team decision before March.

**Not verified.** Real phones, a real event feed, the live page itself (this environment may not open it).
