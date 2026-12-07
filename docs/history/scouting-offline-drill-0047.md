---
title: "Scouting on no signal: hand off by QR, and a 40-scout lossy-network drill"
date: 2026-12-07
branches: [lane-0047-offline]
commits: []
migrations: []
subsystems: ["Scouting"]
---

Goal (ledger 0047): scouting that cannot lose a match of data at a crowded
California event where venue Wi-Fi is useless and cell signal is weak. Two
pieces: a way to get data off a phone that never regains signal, and a drill
that proves the whole field of phones under a hostile network.

## The research this was built on

- **Event rule E301** forbids a team from running its own wireless access
  point, router or ad-hoc network at an event, and a phone hotspot counts as
  one (2026 Game Manual section 10,
  <https://www.firstinspires.org/sites/default/files/uploads/resource_library/frc/game-and-season-info/manual/2026/2026GameManual.pdf>).
  So the carrier cannot be a radio we control.
- **1678 Citrus Circuits, 2014 scouting white paper**
  (<https://www.citruscircuits.org/uploads/6/9/3/4/6934550/scouting_system_white_paper.pdf>):
  scout tablets sent each match by Bluetooth to two super tablets that had
  cellular and uploaded; one JSON per robot per match, so a server failure lost
  nothing. The relay shape here is that, with QR in place of Bluetooth (Web
  Bluetooth needs pairing and is absent from iOS Safari).
- **FeDS 201 handbook**, Strategy / Tools and setup
  (<https://feds-handbook.vercel.app/Strategy/Tools&Setup>): a QR code per
  match carries data from a tablet to a laptop with no radio at all.
- **RFC 9285 base45** (<https://www.rfc-editor.org/rfc/rfc9285>): the encoding
  the EU health certificates used so compressed bytes fit QR **alphanumeric**
  mode (5.5 bits a character against 8 for binary). Adopted whole, with its
  own section 4.3 examples as test vectors.
- **QR capacity** (ISO 18004 tables, <https://www.thonky.com/qr-code-tutorial/character-capacities>):
  version 40 holds 3391 alphanumeric characters at level M and 4296 at level L;
  version 19 holds 933, which is why a frame is 900 data characters plus a
  33-character header. `alphanumericCapacity()` recomputes that table from the
  standard's own formulas and the test pins six rows of it.
- **BarcodeDetector support** (<https://caniuse.com/mdn-api_barcodedetector>):
  Chrome for Android yes, Chrome desktop partial, **Firefox no, Safari and
  every iOS browser no** (WebKit bug 198174, open since 2019). So a fallback
  decoder is not optional. jsQR measures about 47 ms a frame on a throttled
  laptop, about 17 frames a second
  (<https://medium.com/tokopedia-engineering/building-60-fps-qr-scanner-for-the-mobile-web-eb0deddce099>),
  which is why the codes cycle at 650 ms and the scan loop runs every 90 ms on
  a downscaled frame.
- **txqr** (<https://hub.packtpub.com/introducing-txqr-data-transfer-via-animated-qr-codes>):
  animated QR with `N/TOTAL` frames and LT fountain codes. We took the
  animation and the numbering, not the fountain codes: a whole shift is 2 to 4
  frames here, and a per-frame checksum gives an exact failure message.
- **Compression Streams** (<https://web.dev/blog/compressionstreams>):
  `deflate-raw` is in every current browser, so compression costs no
  dependency.

## What shipped

**`src/scouting/handoff.js`** is the whole wire format, pure: the envelope of a
member's waiting operations at one event, `deflate-raw`, base45, frames
`TSH1/<message crc32>/<index>/<count>/<frame crc32>/<data>`, a collector that
takes frames in any order from several messages at once, and the relay store.
**`src/scouting/handoffQr.js`** is a QR encoder (alphanumeric, level M,
versions 1 to 40, after Project Nayuki's MIT generator) written rather than
added as a dependency because one mode and one level is the whole need;
`tests/scouting-handoff.test.js` proves it by decoding its own output with
**jsQR**, an independent decoder, at six versions. **`HandoffPanel.jsx`** is
the screen: show, scan (BarcodeDetector where it exists, jsQR imported lazily
otherwise, paste where no camera can be used), the relay list and the
hand-back. One new dependency, exact-pinned: **jsqr 1.4.0** (Apache-2.0,
130 KB, lazy-loaded), because a camera decoder is not something to hand-write.

**The authorship decision, which is the load-bearing one.** `scouting_save`
refuses any `p_actor` that is not the caller and stores the caller as the
record's author. A lead uploading a scout's save as that scout would need a
server-side claim nothing can verify, and would put a false name in the team's
evidence. So a receiving phone keeps a **relay copy** and never uploads it, and
says so in those words on screen; the saves reach the server through the
scout's own account, either from their own phone when signal returns or from
any phone they sign in on, where the lead's hand-back codes restore as a held
**reviewed recovery** with the original operation ids, record ids, expected
versions and bodies. No server check was weakened and no migration was needed.
A handoff passes the same transport validation a backup file passes, because
`handoffArchive()` hands it to `recoveryOperations()` rather than restating the
rules.

**The 40-scout drill**, `tools/e2e/scouting-crowd.mjs` (`npm run
scouting:crowd`, `docs/testing/scouting-crowd.md`): 40 browser contexts running
the built app at 375 px, each its own IndexedDB and session, scouting at match
pace while a Playwright route drops a fifth of requests, adds 150 to 1500 ms
both ways, cuts 15% of `scouting_save` responses **after the server committed**,
takes a third of the phones offline for stretches, and leaves one in ten dead
for good. The dead phones hand off by QR (frames decoded from the drawn SVG
with jsQR and pasted; no camera runs headless), the lead holds relay copies,
and each scout then restores and releases on a borrowed phone. The oracle is
what each phone recorded, compared row by row against the database, with a
planted-loss positive control on the oracle itself.

`tools/e2e/scouting-crowd-rest.mjs` is a PostgREST stand-in: it speaks the
subset of PostgREST's HTTP dialect this app sends and runs every request
against the real harness PostgreSQL in one transaction as the member, so
`auth.uid()`, RLS, grants and `scouting_save` are the real ones. It exists only
because no PostgREST binary could be run in this container on 2026-12-07
(`tools/e2e/scouting-pwa.mjs`, which needs one, therefore did not run here and
remains the authority on HTTP behaviour). Anything it cannot translate is
counted and reported as `unsupported` rather than answered with invented data;
that count was 0 across 4,706 requests.

## What the drill found, and the fix

Lossless and duplicate-free from the first run, but slow to catch up: p95 to
the server **40.5 s**, worst **105.2 s**, and a phone did not learn its save
had landed for up to **204.4 s**; the field took 186 s to drain after the last
match. The cause was the single fixed 60-second retry period from ledger 0029:
a save whose request was dropped waited the whole minute however briefly the
signal flickered.

Smallest edit, `src/ScoutingPage.jsx` (`RETRY_FIRST_MS` / `RETRY_MAX_MS`): a
retry **ladder**, 4 s then 8, 16, 32, 60, back to 4 s as soon as a send works
or new work is saved. Same operation id every time, so an extra attempt the
server already has is a no-op.

| | before | after |
| --- | --- | --- |
| On the server, p95 / max | 40.5 / 105.2 s | 29.0 / 51.8 s |
| Lossy phones, p95 / max | 21.7 / 81.4 s | 12.8 / 22.8 s |
| The phone knows, p95 / max | 82.1 / 204.4 s | 33.1 / 52.4 s |
| Field drained after the last match | 186 s | 24 s |
| Requests from the phones | 5,839 | 6,108 |

## Measured

- `npm run scouting:crowd`, 2026-12-07: **10 of 10 checks**, 240 of 240
  observations on the server, **0 lost, 0 duplicated**, every one version 1
  with one revision and authored by its own scout, 0 authored by the lead.
  Faults injected: 687 requests dropped, 37 responses cut after commit, 717
  aborted offline, 372 ms added a request. 6 saves fit in 2 QR codes. 40
  contexts fit this 4-core, 15 GB container: Chromium held 8.5 GB after
  preparing the phones and 9.9 GB at the peak, and the whole drill took 168 s,
  so `CROWD_WAVES` was not needed and the numbers are one wave of 40.
- `tests/scouting-handoff.test.js`: 15 tests. RFC 9285's own examples, the ISO
  capacity table, jsQR reading the encoder at versions 1 to 40, a corrupted
  frame refused with the good ones kept, a duplicate ignored, another event
  refused against a positive control for the right one, a forged `p_actor`
  refused, a relay merge that refuses a changed body.
- `tools/e2e/features/scouting-handoff.mjs`: 41 of 41 at 375, 1152 and 1440;
  every drawn code read back with jsQR, both themes, 44 px controls, no
  horizontal scroll, and the lead's 0 server rows against the scout's 2 queued.
- Gate: `npm run build` green, `npm test` 1,862 of 1,862 in 137 files,
  `npm run ds:audit` ok (36 aliases, 79 components, 315 files),
  `npm run discord:calendar:test` 19 of 19, `npm run history:verify` lossless,
  `npm run test:checkin` 53 of 53,
  `node tools/e2e/features.mjs --only scouting-handoff,navigation,desktop-layout`
  3,805 of 3,805, and the neighbouring scouting specs
  (`scouting,scouting-teams,pick-board`) 707 of 707.

## Not verified

- **No camera, anywhere.** `BarcodeDetector` is never exercised; jsQR is, from
  pixel buffers, not a camera stream. Glare, focus, a cracked screen, a dim
  phone and a shaky hand at an actual event are unmeasured.
- **No real phones and no real venue.** Chromium contexts on one machine with
  faults injected in software, not a crowded hall.
- **No PostgREST and no hosted Auth** in the drill (see the stand-in above);
  `scouting-pwa.mjs` could not run in this container.
- **No live database, no deployment.** No migration was written.
- The drill does not exercise the service worker: pages stay open for its
  whole run.

## Deferred

- Fountain-coded frames, if a future handoff ever carries a whole event rather
  than a shift.
- A lead-side list of which scouts have handed off today, for a coach to see at
  a glance who is still holding data.
