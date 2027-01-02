---
title: "Build season rehearsal through the March event"
date: 2027-01-01
branches: [codex/build-weeks]
commits: [a77626a, 3832449]
migrations: []
subsystems: ["Build season", "Robot design calculators", "Standing"]
---

## Faults, highest impact first

| What someone saw and how to repeat it | Result |
|---|---|
| Two X60s, 100:1, 2 kg, 25 mm spool, unlimited current. A meter in 0.039 s despite a 12.73 s unloaded minimum. The corresponding short arm reversed and a light flywheel overshot free speed. | a77626a limits the numerical step at equilibrium. A slow elevator that can lift no longer says it cannot. |
| A low battery with no current limit still promised full 12 V holding capacity. A 1 A limit could give a negative jam force. | a77626a uses available shaft torque for arm, lift and roller. |
| Sharing a 9 m dyno sprint changed to sheet data. Leaving the ratio field rounded 7.03125. A second oversized entry could stay visible. Fractional motor or tooth counts in links were accepted. | a77626a preserves old links, separates distance and data, and reconciles displayed limits. |
| A 7,000 RPM shooter at 4:1 with measured kV off showed ready times for a lower speed without saying so. Very long or short suggested belts changed length on Use. Overlapping sprockets could show an exact fit. | a77626a explains the cap and fixes loop selection and clearance. |
| A delayed update overwrote a newer robot in the local SQL test. Leaving Build open across midnight kept yesterday's phase and lateness. Receipt time alone concealed old snapshots. A broken part could blank the page. | 3832449 shows source age and previous or prior-season warnings. Rereads on return and each visible minute. **Server still vulnerable on reload.** |
| The motor list gave 250 g for NEO 550 and 400 g for Minion. | a77626a uses the cited ReCalc values, 142 and 295 g. |
| Fixture members and mentors saw 2 hours due instead of 10. A winter Sunday could land in the next week. Unrecorded meetings, breaks and pre-join dates could appear as misses. A member already in the shop could appear late. | 3832449 corrects the fixture. The SQL evaluation passed. |

Proposed SQL only, inside 0057's idea_build_sync after validation and before insertion under its existing lock. A rolled-back harness test rejected January 18 after January 20 and accepted January 21. Validate existing timestamps before deploying.

```sql
  if exists (select from public.idea_build_mirror m where m.id and (
    m.snapshot = p_snapshot or
    (m.snapshot->'season'->>'year')::int >
      coalesce((p_snapshot->'season'->>'year')::int,0) or
    m.source_revision::timestamptz >
      coalesce((p_snapshot->>'source_revision')::timestamptz,'-infinity')
  )) then
    return jsonb_build_object('ok',true,'ignored',true);
  end if;
```

## Calculator checks

Run `npx vitest run tests/build-weeks-calc.test.js` and `node tools/e2e/build-inputs.mjs`. Largest absolute differences after repair, rounded up, in the listed units. The second calculation interpolates the published endpoints directly. Dynamics use midpoint integration at 20 microseconds against the app's 1 millisecond steps.

| Formula | Second working | Largest difference |
|---|---|---|
| Motor current, torque, speed, power | 22 sets x 3 voltages x 41 speeds, slope from stall to free, power peak at half speed | 1.82e-12 A, Nm, RPM or W |
| Best efficiency | analytic optimum using square root of free to stall current ratio | 0.0000184 fraction |
| Drive speed, slip, sprint and 95% | circumference per turn, traction divided by gain, integrate force over mass | 5.69e-14 m/s or A, 0.00120 s |
| Arm load, hold, swing | balance weight times lever, integrate net torque over inertia | 2.14e-14 kg or A, 0.00090 s |
| Elevator load, hold, speed, travel | spool radius times stages, subtract gravity | 1.14e-13 kg, A or m/s, 0.00096 s |
| Roller jam and speed ratio | shaft torque times gain over radius, circumference per second over drive | 1.37e-12 N or ratio |
| Shooter energy, measured RPM, spin and recovery | half inertia times speed squared, solve feedforward, integrate torque | 9.10e-13 J or RPM, 0.00094 and 0.00098 s |
| Hooded and dual shot | angular impulse, contact velocity and ball spin | 7.55e-15 SI |
| Gear centers and stacked reduction | sum pitch radii, reciprocal speed product | 1.78e-15 in or ratio |
| Pitch, loop, center | chain chord or belt arc, two tangents plus two wraps, invert | 8.89e-16 in, 1.14e-13 teeth, 1.43e-14 in |
| Eight unit pairs | dimensional conversion from inch, pound, standard gravity and radians | 1.19e-6 relative, metric 0 |

Every numeric URL field got blank, negative, zero, huge and overflow values. All 44 performance figures in 11 dyno sets matched ReCalc cb1465d. Team 3255 c4b2bbe agreed on eight CIM and Falcon sheet figures.

## Season walk

`node tools/e2e/build-weeks.mjs` checks 120 role-week combinations twice around Pacific midnight on a Tokyo phone, January 8 through March 19. Due dates, phase groups, done bars and guide fallback passed. Renaming, splitting, moving counts, removal, changed leads, duplicates, malformed, empty, older and 5,000-part updates exercised the same open view. A mentor opened all 17 local destinations. Three IDEA paths exist in the source.

Four fictional students, January 4 through March 21, yielded 40 judged weeks. Hand totals matched SQL. A 91-hour student failed only the nine-hour week without a meeting. An approved illness excused the sole meeting and that week, leaving 82 hours. A January 26 joiner began February 1 and earned 60 hours. Two subteams still meant one target, 92 hours. Breaks were excused. An unrecorded meeting created no miss.

Monday, open Build for deadlines and robot totals, Status Reports for team risk, Readiness and Jobs for staffing, owners and sign-offs, Batteries and Robot Match Log for equipment evidence. An overdue item does not identify the blocker. The mentor must ask about dependencies, reconcile leads with job owners, then check Robot build and inventory for quantities, stock, order status, price and delivery.

## Not checked

Vendor, hosted wiki and ReCalc pages returned 403 through the network proxy. GitHub sources were available. WCP and REV sheet figures remain unverified. Falcon weight differs between sources (1.1 versus 1.25 lb). No physical motors, CAD fits, live logins or real deliveries. Source time dates snapshot generation. Equal-second conflicting edits need finer ordering. No server change was applied.
