// 0066: a scan the next day is never refused because of yesterday's open
// session. The server guard and the app's one "checked in" rule must agree on
// what "still open" means, or a tag offers a check-in the server refuses
// (Mr. Pina, 2026-12-19: "Students can't use nfc sign in for volunteer hours").
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { currentStatus } from '../src/attendanceState.js'
import { MAX_SESSION_HOURS } from '../src/hoursUtils.js'

const sql = readFileSync(new URL('../supabase/migrations/0066_stale_session_rescan.sql', import.meta.url), 'utf8')
const page = readFileSync(new URL('../src/VolunteerCheckinPage.jsx', import.meta.url), 'utf8')
const H = 3_600_000

describe('stale session rescan (0066)', () => {
  it('the server guard uses the same window as the app: today in LA, or inside MAX_SESSION_HOURS', () => {
    const guard = sql.slice(sql.indexOf('create or replace function public.attendance_events_self_out_guard'))
    expect(guard).toContain('public._la_date(v_last.event_time) = public._la_today()')
    expect(guard).toContain(`now() - v_last.event_time <= interval '${MAX_SESSION_HOURS} hours'`)
    expect(guard).toContain('perform public._close_stale_session(v_last.id)')
  })

  it('the app calls an IN from yesterday, 30 hours old, stale, and one from 3 hours ago open', () => {
    const now = Date.parse('2026-12-19T19:38:00Z') // 11:38 AM in Los Angeles
    const stale = currentStatus([{ type: 'in', category: 'build', event_time: '2026-12-18T20:15:00Z' }], now)
    const open = currentStatus([{ type: 'in', category: 'build', event_time: new Date(now - 3 * H).toISOString() }], now)
    expect(stale).toMatchObject({ known: true, checkedIn: false, stale: true })
    expect(open).toMatchObject({ known: true, checkedIn: true, stale: false })
  })

  it('the volunteer tag re-reads on "already open" instead of showing a fault, like the shop tag', () => {
    const at = page.indexOf("err?.code === '22023'")
    expect(at).toBeGreaterThan(-1)
    expect(page.slice(at, at + 120)).toContain('arrive({ revisit: true })')
  })
})
