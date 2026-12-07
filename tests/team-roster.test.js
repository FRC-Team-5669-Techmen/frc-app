import { describe, it, expect } from 'vitest'
import { teamRoster } from '../src/teamRoster.js'

const profiles = [
  { id: 's', full_name: 'Sam Student', approved: true, status: 'active' },
  { id: 'm', full_name: 'Mia Mentor', approved: true, status: 'active' },
  { id: 'p', full_name: 'Pat Parent', approved: true, status: 'active' },
  { id: 'n', full_name: 'Nora Norole', approved: true, status: 'active' },
  { id: 'sp', full_name: 'Dana Both', approved: true, status: 'active' },
  { id: 'i', full_name: 'Ian Inactive', approved: true, status: 'inactive' },
  { id: 'u', full_name: 'Uma Unapproved', approved: false, status: 'active' },
]
const roles = [
  { member_id: 's', role: 'student' }, { member_id: 'm', role: 'mentor' }, { member_id: 'p', role: 'parent' },
  { member_id: 'sp', role: 'parent' }, { member_id: 'sp', role: 'student' },
  { member_id: 'i', role: 'student' }, { member_id: 'u', role: 'student' },
]

describe('teamRoster', () => {
  it('keeps students and staff, a parent who is also a student, sorted by name', () => {
    expect(teamRoster(profiles, roles).map((m) => m.id)).toEqual(['sp', 'm', 's'])
  })
  it('leaves out parent-only, role-less, inactive and unapproved accounts', () => {
    const ids = teamRoster(profiles, roles).map((m) => m.id)
    for (const gone of ['p', 'n', 'i', 'u']) expect(ids).not.toContain(gone)
  })
  it('when roles cannot be read, filters only by status (never an empty list)', () => {
    expect(teamRoster(profiles, null).map((m) => m.id).sort()).toEqual(['m', 'n', 'p', 's', 'sp'])
  })
  it('carries the display name', () => {
    expect(teamRoster(profiles, roles).find((m) => m.id === 's').name).toBe('Sam Student')
  })
})
