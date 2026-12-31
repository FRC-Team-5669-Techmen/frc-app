import { withSessionPauses } from './attendanceRead'
import { useState, useEffect, useCallback } from 'react'
import { visiblePoll } from './visiblePoll'
import { supabase } from './supabase'
import { computePresence, presenceSinceISO, startOfTodayISO } from './presence'
import { computeShopStatus, SHOP_OPEN_KINDS } from './shopStatus'

// Shared "what's up" derivation: shop open/closed (from today's build windows),
// a live present-count override (presence.js), and the next event. Lifted out of
// GlanceCard so HomePage's Shop + Next Up tiles and the ParentHomePage glance card
// run the exact same query + derivation in one place.
// NOTE: deliberately NOT imported by the /checkin fast path.

const POLL_MS = 15_000

function startOfTomorrowISO() {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + 1)
  return d.toISOString()
}

// Returns { shop, present, next, moreToday } | null (while loading). Polls every
// 15s and refreshes on tab focus, matching the board's pattern.
export function useGlance() {
  const [g, setG] = useState(null)

  const load = useCallback(async () => {
    const todayISO = startOfTodayISO()
    const tomorrowISO = startOfTomorrowISO()
    const nowISO = new Date().toISOString()

    const [{ data: events }, { data: todayEvents }] = await Promise.all([
      supabase.from('events').select('id, title, kind, starts_at, ends_at, location')
        .gte('ends_at', todayISO).order('starts_at', { ascending: true }).limit(50),
      // Presence reads from presenceSinceISO(), not today: a session open across
      // LA midnight still counts, as it does on the member's own tile.
      withSessionPauses((pauseFields) => supabase.from('attendance_events').select("id, user_id, type, event_time" + pauseFields).gte('event_time', presenceSinceISO())),
    ])

    const all = events ?? []
    const now = new Date()
    const todays = all.filter(e => e.starts_at >= todayISO && e.starts_at < tomorrowISO)
    const todayBuild = todays.filter(e => SHOP_OPEN_KINDS.includes(e.kind))
    const upcoming = all.filter(e => e.ends_at >= nowISO)

    setG({
      shop: computeShopStatus(todayBuild, now),
      present: computePresence(todayEvents ?? []).size,
      next: upcoming[0] ?? null,
      moreToday: todays.filter(e => e.ends_at >= nowISO).length - 1,
    })
  }, [])

  useEffect(() => {
    load()
    return visiblePoll(load, POLL_MS)
  }, [load])

  return g
}

export { startOfTomorrowISO }
