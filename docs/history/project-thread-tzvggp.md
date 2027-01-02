---
title: "Connector: mark an event mandatory (feedback 218bd1a4)"
date: 2026-12-17
branches: [claude/project-thread-tzvggp]
commits: []
migrations: []
subsystems: ["Connector", "Scheduling"]
---

Feedback 218bd1a4 said the connector could not set an event's mandatory flag. Both schedule functions already took `p_mandatory` (0019); only the voice tools left it out.

- `create_event` takes `mandatory`, `rsvp` and `capacity`, mapped to `p_mandatory`, `p_rsvp_enabled` and `p_capacity`. Unsaid, the function defaults apply (not mandatory, no RSVP, no limit).
- New `set_event_mandatory` calls `schedule_update_event`, which overwrites every field, so every field but `p_mandatory` is read back from the event itself. `resolveEvent` now selects `notes`, `rsvp_enabled`, `capacity` and `mandatory` so nothing is wiped. It asks first (the function's generated level is confirm).

Measured: `tests/connector-event-mandatory.test.js` 4 of 4, through the real tool runner: the mapped arguments, the preview before any write, and the exact ten arguments sent on confirm.

Not verified: a live call through the Techmen connector (the registry reaches the server on the next deploy).
