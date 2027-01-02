import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { visiblePoll } from '../visiblePoll'

// A manager's saved match pull can be ahead of the public schedule.
// Use the same event key and fallback in the stands, pit and strategy views.
// The board carries every saved match, so the many phones in the stands ask for it
// less often (every) than the one screen in the pit.
export function useBoardSource(eventId, every = 60000) {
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
    const stop = visiblePoll(load, every)
    return () => { active = false; stop() }
  }, [eventId, every])
  return board?.event_id === eventId ? board.state : null
}
