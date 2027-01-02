import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { visiblePoll } from '../visiblePoll'

// A manager's saved match pull can be ahead of the public schedule.
// Use the same event key and fallback in the stands, pit and strategy views.
export function useBoardSource(eventId) {
  const [board, setBoard] = useState(null)
  useEffect(() => {
    let active = true, request = 0
    const load = async () => {
      if (!navigator.onLine) return
      const seq = ++request
      const r = await supabase.rpc('scouting_pick_board_get', { p_event: eventId })
      if (active && request === seq && !r.error) setBoard(r.data)
    }
    load()
    const stop = visiblePoll(load, 60000)
    return () => { active = false; stop() }
  }, [eventId])
  return board?.event_id === eventId ? board.state : null
}
