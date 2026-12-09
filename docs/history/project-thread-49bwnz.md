---
title: "Feature guard: nothing leaves a screen without his say"
date: 2026-12-07
branches: [claude/project-thread-49bwnz]
commits: []
migrations: []
subsystems: ["Testing", "CI", "Documentation"]
---

Mr. Pina, 2026-12-07, after a GREENLINE feature on ideabosco.com disappeared in a rewrite: "May I ask what other features have been removed without me saying so, without anyone saying so? And the important part. Why?"

The audit of this repository from 2026-11-09 to 2026-12-07 (41 commits) found no route or control removed without a reason. The Match Sim's typed FUEL-in-auto box became live scoring by phase (15416ae), which does more. The cause found elsewhere: a rewrite is built from a list of what to add, nothing lists what is already on the screen, and the same commit rewrites that screen's tests.

`tools/feature-guard.mjs` (the same file as in idea-app, fll-app, idea-armory and idea-unstuck; only `feature-guard.json` differs) inventories every button, link, option, label and route in the files a change touched, as they stood at the base commit, and fails `npm test` when one exists nowhere in the tree now, unless `docs/feature-removals/` records his words or a replacement that exists. Reworded controls in the same file, and labels that moved into a string, pass by themselves. `tests/feature-guard.test.js` proves both directions in throwaway repositories.

Measured: run against the tree of 2026-11-09 it passes (839 features inventoried); a removed button and a removed route fail in the test's own fixtures.

Not verified: it reads markup, not behaviour. CI checks out a shallow clone, where the guard skips; the solo-mode local gate runs it on a full clone.
