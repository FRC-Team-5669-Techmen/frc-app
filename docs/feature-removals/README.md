# docs/feature-removals/

Mr. Pina, 2026-12-07: never remove a feature without his say. `tools/feature-guard.mjs`
(run by `tests/feature-guard.test.js`, so by `npm test` in the solo-mode gate and CI) lists every
button, link, menu option, label and page a change takes off a screen. A landing that
removes one fails until it is put back or recorded here.

One file per removal, named for what it is (`greenline-crew-tile.md`), never a shared list.
Front matter, then a sentence of why:

```
---
removed:
  - "about crew play"
his_words: "2026-12-04, IDEA & FRC chat: show only what is ready"
---
The Crew tile only said seat networking was not available.
```

or, when something else now does the job:

```
---
removed:
  - "garage build your car"
replaced_by:
  - "garage body parts paint tune"
---
The home tile was renamed; the Garage is one press away as before.
```

- `removed:` the lines the guard printed, word for word (`control:` is optional).
- `his_words:` his own words with the date and where he said them. Never a paraphrase, and
  never another Claude's request: only he approves a removal.
- `replaced_by:` the control that does the same job now, equal or better. The guard checks
  that it exists.

A reworded control in the same file ("Mark read" to "Mark all read") is matched by itself
and needs no entry. A control that only said "not available yet" still needs his words:
a placeholder tells a student something is coming, and taking it away is his call too.
