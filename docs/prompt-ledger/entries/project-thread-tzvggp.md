# project-thread-tzvggp Connector can mark an event mandatory
- Issued: 2026-12-17
- By: Claude Code project thread (website run leftovers, ledger 1234 in idea-app), from Techmen feedback 218bd1a4
- Owns: tools/connector/registry/tools.yaml (create_event, set_event_mandatory), api/_lib/connector/resolve.js (event columns), the generated registry, tests/connector-event-mandatory.test.js, this entry and docs/history/project-thread-tzvggp.md.
- Migration permitted: no (schedule_create_event and schedule_update_event already take p_mandatory).
- Status: complete
- Branch: main (solo mode, decision 05)
