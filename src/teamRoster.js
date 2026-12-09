// Who goes in a "pick a member" list (drive team, crews, role board, logs).
// A team pick list is students and staff only: an account whose only role is
// parent is family, not crew, and an account with no role at all is a sign-in
// never let onto the team. Inactive or unapproved profiles are left out too.
// Every page that lists members to pick reads this one rule.
import { displayName } from './names.js'

export const TEAM_ROLES = ['student', 'mentor', 'lead', 'admin']

/**
 * profiles: rows with id, full_name, nickname, approved, status.
 * roles: member_roles rows (member_id, role), or null when they could not be
 * read; then nobody is left out for their roles, so the list never empties.
 */
export function teamRoster(profiles, roles) {
  const team = roles ? new Set(roles.filter((r) => TEAM_ROLES.includes(r.role)).map((r) => r.member_id)) : null
  return (profiles ?? [])
    .filter((p) => p.approved !== false && (p.status ?? 'active') === 'active' && (!team || team.has(p.id)))
    .map((p) => ({ ...p, name: displayName(p) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
