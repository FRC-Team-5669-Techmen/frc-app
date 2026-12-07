# The 40-scout lossy-network drill

Ledger 0047. `npm run scouting:crowd`, or

```bash
node tools/sql-harness/run.mjs --tests none --node tools/e2e/scouting-crowd.mjs
CROWD_SCOUTS=40 CROWD_MATCHES=6 CROWD_MATCH_SECONDS=20 CROWD_WAVES=1 CROWD_DRAIN_SECONDS=240 ...
```

A crowded California venue: Wi-Fi useless, cell signal weak, and by event rule
E301 the team may not bring its own access point. **Forty scouts, each a
separate browser context** (its own IndexedDB, localStorage and session)
running the **built** app at 375 px, scouting one robot a match at match pace
while the network misbehaves. Then the database is read and compared against
what each phone recorded.

Written beside the server-side season-day drill
(`tools/sql-harness/season-day.mjs`, `docs/testing/season-readiness.md`), which
loads the database directly; this one loads the **phones**.

## What the network does

Every request from a phone goes through a Playwright route that:

- **drops** a share of requests outright (20%),
- adds **latency** both ways (150 to 1500 ms, split before and after),
- for `scouting_save`, **cuts the response after the server committed** (15% of
  successful saves): the row is in the database and the phone never hears so,
  which is the failure that makes a naive queue save twice,
- takes a third of the phones **fully offline** for stretches mid-event,
- leaves one phone in ten **dead for good**. Those hand their saves off by QR
  (the codes are decoded from the drawn SVG with jsQR and pasted; a camera
  cannot run headless), the lead keeps a relay copy and sends nothing as the
  lead, and each scout later signs in on a phone with signal, restores the
  hand-back codes as a reviewed recovery and releases them. One of the dead
  phones then regains signal, to prove its own late sync of the same operation
  ids is harmless.

Faults are deterministic (a seeded generator), so a run can be compared with
the run before it.

## What it asserts

1. Every phone recorded every match (240 of 240).
2. **No loss**: every observation is on the server.
3. **No duplicates**: one logical record per observation, version 1, one
   revision, and no extra rows.
4. Every body is exactly what was typed, authored by its own scout.
5. The lead authored nothing, and holds a relay copy for every dead phone.
6. A dead phone's observations are on the server through nobody else before the
   hand-back.
7. A dead phone that regains signal later adds **0 new revisions**.
8. Every live phone's own queue says `synced` for every save.
9. A positive control: the oracle itself catches a planted missing observation.

## Measured, 2026-12-07

40 scouts, 6 matches, a match every 20 seconds, one wave, on a 4-core,
15 GB container. 240 observations. **10 of 10 checks passed, 0 lost, 0
duplicated**, both before and after the fix below.

Faults actually injected in the run: 6,108 requests from the phones, **687
dropped**, **37 responses cut after the server had committed**, 717 aborted
while a phone was offline, 372 ms of added latency a request on average.

Seconds from the scout pressing Save to the row existing on the server, and to
the phone learning it (its queue row turning `synced`):

| | p50 | p95 | max |
| --- | --- | --- | --- |
| On the server, all live phones | 0.8 | 29.0 | 51.8 |
| On the server, lossy only | 0.7 | 12.8 | 22.8 |
| On the server, with offline stretches | 10.1 | 39.5 | 51.8 |
| On the server, dead phones (QR hand-back, after a person acts) | 90.4 | 135.8 | 137.8 |
| The phone knows, all live phones | 5.2 | 33.1 | 52.4 |
| The phone knows, lossy only | 1.5 | 17.1 | 40.9 |

Sends per save: 1.49 on average, 6 at worst. QR hand-off: 6 saves fit in **2
codes** (about 1,198 characters of frames), QR version 19 at level M.

**Scale in this container**: 40 contexts fit. Chromium held 8.5 GB resident
after the 40 phones were prepared and 9.9 GB at the peak, of 15 GB; the whole
drill took 168 seconds. Phones are prepared ten at a time so 40 cold loads do
not starve each other. `CROWD_WAVES=2` runs 20 and 20 for a smaller machine;
that was not needed here, and the numbers above are one wave of 40.

### What the drill found, and the fix

The first run (before any change) was already lossless and duplicate-free, but
slow to catch up: **p95 to the server 40.5 s, worst 105.2 s; the phone did not
know for up to 204.4 s**, and the whole field took 186 s to drain after the
last match. The cause was the single fixed retry period added in ledger 0029:
a save whose request was dropped waited the **whole 60 seconds** before being
sent again, however briefly the signal had flickered.

Fix (`src/ScoutingPage.jsx`, `RETRY_FIRST_MS` / `RETRY_MAX_MS`): a retry
**ladder**. Send again after 4 s, then 8, 16, 32, 60, and go back to 4 s as
soon as a send works or new work is saved. It is the same operation id every
time, so an attempt the server already has is a no-op, and the request count
barely moved (5,839 to 6,108 across the drill, with 55 more drops injected).

| | before | after |
| --- | --- | --- |
| On the server, p95 / max | 40.5 / 105.2 s | **29.0 / 51.8 s** |
| Lossy phones, p95 / max | 21.7 / 81.4 s | **12.8 / 22.8 s** |
| The phone knows, p95 / max | 82.1 / 204.4 s | **33.1 / 52.4 s** |
| Field drained after the last match | 186 s | **24 s** |
| Requests from the phones | 5,839 | 6,108 |

## What this is not

- **Not real phones, not a real venue, not a real radio.** Chromium contexts on
  one machine, with faults injected in software.
- **Not a camera.** The QR frames are decoded from the SVG the app draws, with
  jsQR, and pasted. Glare, focus and a shaky hand are unmeasured.
- **Not PostgREST.** The server is the real harness PostgreSQL with every
  migration, the real `scouting_save`, RLS and grants, behind
  `tools/e2e/scouting-crowd-rest.mjs`, a stand-in that speaks the subset of
  PostgREST's HTTP dialect this app sends and runs each request in one
  transaction as the member. Anything it cannot translate is counted and
  reported as `unsupported` rather than answered with invented data (0 in this
  run). `tools/e2e/scouting-pwa.mjs` runs against a real PostgREST binary and
  is the authority on HTTP behaviour; a binary could not be run in this
  container on 2026-12-07.
- **Not hosted Auth.** Synthetic signed JWTs, as in `scouting-pwa.mjs`.
- **Not the service worker.** Pages stay open for the whole drill;
  `scouting-pwa.mjs` covers cold offline starts and the installed PWA.
