# QR handoff: scouting data off a phone with no signal

Ledger 0047. A crowded California venue has useless Wi-Fi and weak cell signal,
and **event rule E301 forbids a team from running its own wireless access point
or router; a phone hotspot counts as one**
(<https://www.firstinspires.org/sites/default/files/uploads/resource_library/frc/game-and-season-info/manual/2026/2026GameManual.pdf>,
section 10 Event Rules; the same wording has stood for years). So the way data
leaves a dead phone cannot be a radio we control. It is light: QR codes on one
screen, read by another phone's camera.

## What elite teams do, and what we took

| Team / source | What they do | What this is |
| --- | --- | --- |
| **1678 Citrus Circuits, 2014 white paper** (<https://www.citruscircuits.org/uploads/6/9/3/4/6934550/scouting_system_white_paper.pdf>) | Scout tablets sent each match's data to two "super" tablets over **Bluetooth**; only those had cellular and uploaded. One JSON per robot per match, so a failed server lost nothing | The same shape: per-save units with their own ids, relayed phone to phone, uploaded by whoever has signal. Bluetooth Web APIs need pairing and are not on iOS Safari, so the carrier here is QR |
| **FeDS 201 handbook, Strategy / Tools and setup** (<https://feds-handbook.vercel.app/Strategy/Tools&Setup>) | Tablets show a **QR code** per match; a laptop scans it. No network at all | The hand-off format |
| **Scout-dependent teams generally** (QRScout, Infinite Recharge-era apps) | A QR per match, scanned at the end of a match | We carry a whole queue at once, compressed, across several codes |
| **RFC 9285 base45** (<https://www.rfc-editor.org/rfc/rfc9285>) | The EU digital COVID certificates packed CBOR into QR **alphanumeric** mode through base45 | Our payload alphabet, for the same reason: alphanumeric mode spends 5.5 bits a character, binary mode 8 |
| **txqr** (<https://hub.packtpub.com/introducing-txqr-data-transfer-via-animated-qr-codes>) | Animated QR codes, numbered `N/TOTAL`, with fountain (LT) codes so any-order frames reconstruct | Our numbered, cycling frames. We did **not** take fountain codes: see "What we did not build" |

## The format

```
TSH1/<message crc32>/<index from 1>/<count>/<frame crc32>/<data>
```

Envelope (JSON) -> `deflate-raw` through `CompressionStream` -> base45 ->
frames of at most 900 data characters. Every character is in the QR
alphanumeric set, so a frame of 900 + a 33-character header fits **QR version
19 at error-correction level M** (version 20 holds 970 alphanumeric characters;
version 40 holds 3391 at level M and 4296 at level L, from the ISO tables at
<https://www.thonky.com/qr-code-tutorial/character-capacities>). Version 19 is
93 modules across: dense enough that six observations fit in two codes,
coarse enough for a phone camera at arm's length.

- The **message crc32** is both the message's id and its end-to-end check, so
  two scouts showing codes to one lead at once do not mix.
- A frame whose own crc fails is **refused**, not guessed at. A frame seen
  twice is **ignored**. Frames arrive in any order.
- `src/scouting/handoff.js` is the whole wire format, pure, with
  `tests/scouting-handoff.test.js` over it (round trip through real QR codes,
  a corrupted frame refused, a duplicate ignored, a wrong event refused).

### The encoder and the decoder

`src/scouting/handoffQr.js` is a QR **encoder** written here: alphanumeric
mode, level M, versions 1 to 40, following Project Nayuki's public generator
(<https://www.nayuki.io/page/qr-code-generator-library>, MIT). It is about 200
lines because the handoff uses one mode and one level. The test decodes what it
draws with **jsQR**, an independent decoder, at versions 1, 3, 10, 19, 26 and
40, which is the proof it is right.

Reading a camera image is not something to write by hand, so:

- **`BarcodeDetector`** where the browser has it. Chrome for Android has it
  (<https://caniuse.com/mdn-api_barcodedetector>); Chrome desktop has it behind
  a partial-support note; **Firefox has it nowhere, and Safari and every iOS
  browser do not** (WebKit bug 198174, open since 2019).
- **jsQR 1.4.0** (Apache-2.0, 130 KB, one exact-pinned dependency) otherwise,
  imported lazily only when the camera starts, so no scout pays for it unless
  they scan. It is the pure-JS decoder the common camera wrappers are built on.
  Measured elsewhere at about 47 ms a frame on a throttled laptop, roughly 17
  frames a second
  (<https://medium.com/tokopedia-engineering/building-60-fps-qr-scanner-for-the-mobile-web-eb0deddce099>);
  we scan a downscaled 800 px frame every 90 ms and the codes cycle every
  650 ms, so several camera frames fall on each code.

## Who may send what: the honest part

`scouting_save` (migration 0022) refuses any call whose `p_actor` is not the
caller (`42501`), stores **the caller** as the record's author, and dedupes by
(caller, operation id). There is no way for a lead to upload a scout's save as
that scout, and adding one would mean a server-side claim of authorship that
nothing can verify. So the handoff does not try:

- A teammate's phone keeps a **relay copy**: the exact operations, in that
  phone's own device draft store (`handoff-relay`, scoped to the holder and the
  event, the same scoping every draft has). **It never uploads them.** The
  panel says so in those words.
- The saves reach the server **through the scout's own account**: their own
  phone when it gets signal, or any phone they sign in on, where the lead's
  hand-back codes restore them as a **reviewed recovery**
  (`docs/scouting/RECOVERY.md`): held, out of evidence, released one at a time
  by a person, with the original operation id, record id, expected version and
  request body unchanged. The server then dedupes, so a scout's own phone
  syncing the same operations later changes nothing.
- A handoff passes the **same transport validation a backup file passes**
  (`recoveryOperations`): wrong member, wrong event, inconsistent ids, an
  unsupported request shape or an oversized body are refused before anything is
  written. `handoffArchive()` exists so there is one statement of those rules,
  not two.
- A relay copy can also be saved as an ordinary recovery **file**, for a scout
  whose phone is gone and who is not standing there.

## What a scout and a lead do

1. **Scout**, no signal: Scouting, "Hand off saves by QR", **Show N waiting
   saves as QR**. Screen brightness up, hold still. The codes cycle by
   themselves; Pause, Previous and Next are there for a slow camera.
2. **Lead**, with signal: "Hand off saves by QR" -> **Scan with camera**, point
   at the other screen. "Backup copies on this phone" names the scout and
   counts the saves. (Where a camera cannot be used, "Paste a handoff code"
   takes the text.)
3. **Later**: if the scout's phone recovers, nothing more is needed. If it does
   not, the scout signs in on any phone, the lead presses **Show as QR to hand
   back**, the scout scans, presses **Restore N for review**, and releases each
   save from "Saved work on this device".

## What we did not build, and why

- **Fountain codes (txqr's LT codes).** They pay off for long streams where a
  camera must not miss a frame. A whole shift is 2 to 4 codes here, which a
  camera catches in one cycle; numbered frames with a per-frame checksum are
  simpler and have an exact failure message.
- **Bluetooth, like 1678 in 2014.** Web Bluetooth needs pairing, is absent from
  iOS Safari, and the team's phones are mixed. QR works on every phone with a
  camera, and E301 cannot be read to forbid light.
- **A radio of our own** (a hotspot, a mesh, LoRa). E301.
- **Uploading a teammate's save as them.** See above. It would be a lie in the
  author column of the team's evidence.

## Limits

The camera path is not verified on a real phone: this container has no camera,
so the browser spec drives the same collector through the paste path and the
40-scout drill (`docs/testing/scouting-crowd.md`) feeds decoded frames in
directly. `BarcodeDetector` is never exercised here either; jsQR is. Screen
glare, a cracked screen, a dim phone and a shaky hand at an actual event are
unmeasured.
