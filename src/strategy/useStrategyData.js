// Everything the match strategy pages read (ledger 0046), loaded the way the
// pick board loads it, so both see the same numbers:
//   - scouting records (confirmed only) through loadScoutingEvent, which also
//     keeps an offline copy per member and event;
//   - The Blue Alliance feed (useEventFeed: found by date, or the key a lead
//     saved on the pick board), newer than the board's saved pull or not;
//   - the shared pick board row (our team number, the captain count);
//   - the season prior shipped for the event;
//   - the shared plans (match_strategy_get, 0060), polled every 15 seconds
//     while the page is visible, the last copy kept for no signal.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { isSchemaMissing } from '../schemaMissing'
import { createScoutingStore } from '../scouting/storage'
import { loadScoutingEvent } from '../scouting/client'
import { projectRecords } from '../scouting/projection'
import { importedMapKey } from '../scouting/pit-map-model'
import { useEventFeed } from '../scouting/eventLink'
import { useBoardSource } from '../scouting/useBoardSource'
import { boardInputs, feedResults, latestResults, rankRows, OUR_TEAM } from '../scouting/board'
import { strategyOutlook } from './predict'
import { cachedStrategy, cacheStrategy } from './sync'

const PRIORS = import.meta.glob('../scouting/priors/*.js')
const POLL_MS = 15000

export function useStrategyData(uid, eventId) {
  const [data, setData] = useState(null)
  const [boardError, setBoardError] = useState(null)
  const board = useBoardSource(eventId, undefined, setBoardError)
  const [prior, setPrior] = useState(null)
  const [shared, setShared] = useState(() => cachedStrategy(eventId))
  const [missing, setMissing] = useState(false)
  const [denied, setDenied] = useState(false)
  const [error, setError] = useState('')
  const [storeRef, setStoreRef] = useState(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    let store
    ;(async () => {
      try {
        store = await createScoutingStore()
        if (!alive.current) return
        setStoreRef(store)
        const snap = await loadScoutingEvent({ store, client: supabase, memberId: uid, eventId, isCurrent: () => alive.current })
        if (!alive.current) return
        setData(snap)
        if (snap.error && !snap.offline && !snap.missing) setError(snap.error.message || String(snap.error))
      } catch (e) { if (alive.current) setError(e?.message || String(e)) }
    })()
    return () => { alive.current = false; store?.close?.() }
  }, [uid, eventId])

  const loadShared = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    const r = await supabase.rpc('match_strategy_get', { p_event: eventId })
    if (!alive.current) return
    if (r.error) {
      if (isSchemaMissing(r.error)) setMissing(true)
      else if (r.error.code === '42501') setDenied(true)
      return
    }
    setMissing(false); setDenied(false)
    const next = { ...r.data, readAt: Date.now() }
    setShared(next); cacheStrategy(eventId, next)
  }, [eventId])
  useEffect(() => {
    loadShared()
    const t = setInterval(() => { if (document.visibilityState === 'visible') loadShared() }, POLL_MS)
    return () => clearInterval(t)
  }, [loadShared])

  const confirmed = useMemo(() => projectRecords(data?.records ?? [], [], uid, eventId).confirmed, [data, uid, eventId])
  const settings = board?.settings ?? {}
  const linked = useEventFeed(data?.event, settings.event_key || importedMapKey(confirmed) || '', { detail: true })
  const live = useMemo(() => feedResults(linked.feed, linked.key), [linked.feed, linked.key])
  const results = latestResults(live, board?.matches ?? null)
  const ourTeam = Number(settings.our_team) || OUR_TEAM

  useEffect(() => {
    const load = PRIORS[`../scouting/priors/${linked.key}.js`]
    if (!load) { setPrior(null); return }
    load().then(m => { if (alive.current) setPrior(m.default ?? m) }).catch(() => setPrior(null))
  }, [linked.key])

  const inputs = useMemo(() => boardInputs({ state: { matches: results }, records: confirmed, prior }), [results, confirmed, prior])
  const rows = useMemo(() => rankRows({ ...inputs, records: confirmed, ourTeam }), [inputs, confirmed, ourTeam])
  const rowOf = useMemo(() => new Map(rows.map(r => [r.id, r])), [rows])
  const outlook = useMemo(() => strategyOutlook({ matches: inputs.matches, rows, ourTeam, captains: Number(settings.alliances) || 8 }), [inputs.matches, rows, ourTeam, settings.alliances])
  const plans = useMemo(() => new Map((shared?.plans ?? []).map(p => [p.match_key, p])), [shared])

  return {
    loading: !data && !shared, data, event: data?.event ?? null, linked, results, ourTeam, rows, rowOf, outlook, plans,
    plays: shared?.plays ?? null, access: { manager: !!shared?.manager, coach: shared?.coach ?? [] },
    missing, denied,
    error: error || (boardError && !isSchemaMissing(boardError) ? 'The match schedule could not refresh. Reload to try again.' : ''),
    store: storeRef, reload: loadShared, setShared: next => { setShared(next); cacheStrategy(eventId, next) }, shared,
  }
}
