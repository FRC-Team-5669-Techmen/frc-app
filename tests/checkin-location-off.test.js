// Mr. Pina, 2026-12-17: "Completely turn off geolocation for checking in for
// frc. too many issues". tools/e2e/checkin.mjs proves it in a browser (0
// location requests, 2 km away and permission denied both check in); this
// holds the switch and the server half in place.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { LOCATION_REQUIRED } from '../src/geo'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

describe('check-in location is off', () => {
  it('the switch is off', () => {
    expect(LOCATION_REQUIRED).toBe(false)
  })
  it('both check-in pages read the switch before asking for a location', () => {
    expect(read('src/CheckinPage.jsx')).toMatch(/const skipFix = !LOCATION_REQUIRED \|\|/)
    expect(read('src/VolunteerCheckinPage.jsx')).toMatch(/const fence = async \(\) => \(LOCATION_REQUIRED && !exempt \? await verifyAtFLL\(\) : \{ ok: true \}\)/)
    // One call site: the check-in and the switch both go through fence().
    expect(read('src/VolunteerCheckinPage.jsx').match(/verifyAtFLL\(\)/g)).toHaveLength(1)
  })
  it('the competition check-in on the server no longer asks for coordinates', () => {
    const sql = read('supabase/migrations/0065_checkin_location_off.sql')
    const body = sql.slice(sql.indexOf('create or replace function public.event_venue_checkin'))
    expect(body).not.toMatch(/Precise location required|outside the event venue/)
    // ...against the rule it replaced (positive control on the same reader).
    expect(read('supabase/migrations/0051_frc_operations.sql')).toMatch(/Precise location required/)
  })
})
