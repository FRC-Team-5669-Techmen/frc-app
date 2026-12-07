// Fixture: the build season mirror (supabase/migrations/0057_build_mirror.sql,
// ledger 0043). Contract: src/dev/fixture/README.md. A test-only PORT of
// build_season_read so /build can be driven in a browser; the rule is the SQL,
// proven by 0057_build_mirror_rls_test.sql. The seeded snapshot is what
// ideabosco.com sends: Sam (student.one) is making a bumper bracket for robot
// B and leads electrical; nobody else is.

const rows = (db, t) => (Array.isArray(db[t]) ? db[t] : (db[t] = []))

const SNAPSHOT = {
  source_revision: '2026-10-01T22:00:00Z',
  season: { year: 2027, game_name: null, kickoff_on: '2027-01-09', functional_on: '2027-02-06', integrated_on: '2027-02-20' },
  robots: [{ code: 'A', name: 'Competition robot', purpose: 'competition' }, { code: 'B', name: 'Practice robot', purpose: 'practice' }],
  subsystems: [{ code: 'DT', name: 'Drivetrain' }, { code: 'SH', name: 'Shooter' }],
  milestones: [
    { kind: 'kickoff', title: 'Kickoff and game analysis', due_on: '2027-01-09', ends_on: null, done: false },
    { kind: 'gate', title: 'Both drive bases driving', due_on: '2027-01-16', ends_on: null, done: false },
    { kind: 'review', title: 'Critical design review', due_on: '2027-01-24', ends_on: null, done: false },
    { kind: 'gate', title: 'Both robots functional', due_on: '2027-02-06', ends_on: null, done: false },
    { kind: 'event', title: 'CA District Los Angeles', due_on: '2027-03-19', ends_on: '2027-03-21', done: false },
  ],
  leads: [
    { area: 'captain', name: 'Max Mentor', email: 'mentor.test@boscotech.edu' },
    { area: 'electrical', name: 'Sam Student', email: 'student.one@boscotech.edu' },
  ],
  parts: [
    { part_number: '5669-27-DT-0101', subsystem: 'DT', kind: 'part', description: 'Belly pan', revision: 'A', planned: true, process: 'router', qty_per_robot: 2, rush: false, released_rev: 'A', robots: [{ code: 'A', made: 2, installed: 2 }, { code: 'B', made: 1, installed: 0 }], tasks: 0 },
    { part_number: '5669-27-DT-0102', subsystem: 'DT', kind: 'part', description: 'Bumper bracket', revision: 'A', planned: true, process: 'laser', qty_per_robot: 4, rush: true, released_rev: 'A', robots: [{ code: 'A', made: 4, installed: 4 }, { code: 'B', made: 1, installed: 0 }], tasks: 1 },
    { part_number: '5669-27-SH-0101', subsystem: 'SH', kind: 'part', description: 'Shooter side plate', revision: 'A', planned: false, process: null, qty_per_robot: null, rush: false, released_rev: null, robots: [], tasks: 0 },
  ],
  roles: [
    { area: 'electrical', week: 0, title: 'Wire the practice control board', done_when: 'It drives on the cart', due_on: '2027-01-08', state: 'doing', task_number: 7 },
    { area: 'electrical', week: 0, title: 'Label every spare motor controller', done_when: 'Labels on, sheet updated', due_on: '2027-01-08', state: 'done', task_number: 8 },
    { area: 'captain', week: 0, title: 'Name a lead for every area', done_when: 'Every area has a lead', due_on: '2027-01-08', state: 'unposted', task_number: null },
    { area: 'media', week: 2, title: 'Cut the robot reveal video', done_when: 'Posted', due_on: '2027-01-22', state: 'open', task_number: 12 },
  ],
  making: [{ part_number: '5669-27-DT-0102', robot: 'B', email: 'student.one@boscotech.edu', made: 1, since: '2026-10-01T21:00:00Z' }],
}

export default {
  migration: '0057',
  // 0062 adds roles to the read; the fixture serves it from 0057 on, as the
  // page treats a read with no roles exactly like 0057's.
  creates: { tables: ['idea_build_mirror'], rpcs: ['build_season_read'] },
  seed: ({ now }) => ({ idea_build_mirror: [{ id: true, snapshot: SNAPSHOT, source_revision: SNAPSHOT.source_revision, received_at: new Date(now).toISOString() }] }),
  rpcs: {
    build_season_read: ({ db, user }) => {
      if (!user?.id) return { data: null, error: { code: '42501', message: 'permission denied', details: null, hint: null } }
      const m = rows(db, 'idea_build_mirror')[0]
      if (!m) return { data: { ok: true, season: null, received_at: null }, error: null }
      const me = String(user.email ?? '').trim().toLowerCase()
      const s = m.snapshot
      const strip = (o) => { const { email, ...rest } = o; return rest }
      return {
        data: {
          ok: true, received_at: m.received_at, source_revision: m.source_revision, season: s.season,
          robots: s.robots ?? [], subsystems: s.subsystems ?? [], milestones: s.milestones ?? [],
          leads: (s.leads ?? []).map(strip),
          my_areas: (s.leads ?? []).filter((l) => String(l.email).toLowerCase() === me).map((l) => l.area),
          parts: s.parts ?? [],
          roles: s.roles ?? [],
          mine: (s.making ?? []).filter((w) => String(w.email).toLowerCase() === me).map(strip),
        },
        error: null,
      }
    },
  },
}
