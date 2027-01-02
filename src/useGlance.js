import { pagedRead } from './fetchAllRows.js'
import { withSessionPauses } from './attendanceRead'
import { useState, useEffect, useCallback } from 'react'
import { visiblePoll } from './visiblePoll'
import { supabase } from './supabase'
import { computePresence, presenceSinceISO, startOfTodayISO } from './presence'
import { laDayKey } from './eventDays'
import { computeShopStatus, SHOP_OPEN_KINDS } from './shopStatus'

// Shared "what's up" derivation: shop open/closed (from today's build windows),
// a live present-count override (presence.js), and the next event. Lifted out of
// GlanceCard so HomePage's Shop + Next Up tiles and the ParentHomePage glance card
// run the exact same query + derivation in one place.
// NOTE: deliberately NOT imported by the /checkin fast path.

const POLL_MS = 15_000

// Returns { shop, present, next, moreToday } | null (while loading). Polls every
// 15s and refreshes on tab focus, matching the board's pattern.
export function useGlance() {
  const [g, setG] = useState(null)

  const load = useCallback(async () => {
    const todayISO = startOfTodayISO()

    const [{ data: events, error }, { data: todayEvents }] = await Promise.all([
      supabase.from('events').select('id, title, kind, starts_at, ends_at, location, rsvp_enabled')
        .gte('ends_at', todayISO).order('starts_at', { ascending: true }).limit(50),
      // Presence reads from presenceSinceISO(), not today: a session open across
      // LA midnight still counts, as it does on the member's own tile.
      withSessionPauses((pauseFields) => pagedRead(() => supabase.from('attendance_events').select("id, user_id, type, event_time" + pauseFields).gte('event_time', presenceSinceISO()))),
    ])

    // One dropped poll on shop Wi-Fi keeps what was read last; only a load that
    // has never answered says so. The next poll (15 s) corrects either.
    if (error) { setG(prev => (prev && !prev.error ? prev : { error: 'Schedule unavailable. Trying again soon.' })); return }
    const now = new Date()
    const today = laDayKey(now)
    const upcoming = events.filter(e => new Date(e.ends_at) > now)
    // An overnight window still open belongs to today, too.
    const todays = upcoming.filter(e => laDayKey(e.starts_at) <= today)
    const todayBuild = todays.filter(e => SHOP_OPEN_KINDS.includes(e.kind))

    setG({
      shop: computeShopStatus(todayBuild, now),
      present: computePresence(todayEvents ?? []).size,
      next: upcoming[0] ?? null,
      nextIsToday: upcoming.length > 0 && laDayKey(upcoming[0].starts_at) === today,
      moreToday: Math.max(0, todays.length - 1),
    })
  }, [])

  useEffect(() => {
    load()
    return visiblePoll(load, POLL_MS)
  }, [load])

  return g
}
