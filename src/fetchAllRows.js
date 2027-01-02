// Read every row of a PostgREST query, past the project's max-rows cap.
//
// An unranged select silently stops at the API's max rows (1000 on a default
// Supabase project) and says nothing: no error, just a short array. Every hours
// read orders attendance_events oldest-first, so a truncated read drops the
// NEWEST check-ins from the session lists and from every total at once. For
// one member that is about 500 sessions, years; for a team-wide read (Team
// Hours, Reports, the anomaly list, the roster's hours sort) about 60 members
// pass it inside a season. So every attendance_events read that is not bounded
// to today goes through here, and so does any other hours table a team-wide
// page reads whole (logged_hours, session_reviews, hour_adjustments).
//
// Callers select `id` and order by it last (`.order('event_time').order('id')`):
// two check-ins can share an instant, and without a unique final key PostgREST
// may return them in a different order on the next page's query, so a row is
// read twice or never.
//
// Pure: it takes a function that builds a fresh query and never imports
// Supabase. Pages are requested until one comes back EMPTY rather than short,
// so a project whose max-rows is lower than `pageSize` is still read in full
// (each page advances by what actually arrived). Rows are de-duplicated by
// `id`, and a builder that ignores `.range()` -- or has none -- is read once.
// `maxPages` only stops a runaway loop: running out of pages before the empty
// one is an ERROR, never the rows so far, because those are the oldest part of
// the ledger and handing them back is the short read this exists to prevent.

/**
 * @param {() => object} makeQuery - returns a NEW, fully ordered query builder
 *        each call (order by a unique key last, so pages cannot overlap or skip)
 * @param {{ pageSize?: number, maxPages?: number }} [opts]
 * @returns {Promise<{ data: object[]|null, error: object|null }>}
 */
export async function fetchAllRows(makeQuery, { pageSize = 1000, maxPages = 200 } = {}) {
  const rows = []
  const seen = new Set()
  let from = 0
  for (let page = 0; page < maxPages; page++) {
    const query = makeQuery()
    if (typeof query.range !== 'function') {
      const { data, error } = await query
      return error ? { data: null, error } : { data: data ?? [], error: null }
    }
    const { data, error, count } = await query.range(from, from + pageSize - 1)
    if (error) return { data: null, error }
    if (!data?.length) return { data: rows, error: null }
    let added = 0
    for (const row of data) {
      if (row.id != null) {
        if (seen.has(row.id)) continue
        seen.add(row.id)
      }
      rows.push(row)
      added++
    }
    if (added === 0) return { data: rows, error: null }   // the range was ignored: the same rows again
    from += data.length
    if (from === count) return { data: rows, error: null }
  }
  return {
    data: null,
    error: { code: 'PAGE_LIMIT', message: `Read stopped after ${maxPages} pages without reaching the end of the table.` },
  }
}

// An IN list with 1,000 UUIDs is already a 37 KB URL, before encoding.
// Each filter here looks up a primary key, so one batch returns at most 100 rows.
export async function fetchByIds(ids, read) {
  const unique = [...new Set(ids)]
  const data = []
  for (let i = 0; i < unique.length; i += 100) {
    const result = await read(unique.slice(i, i + 100))
    if (result.error) return { data: null, error: result.error }
    data.push(...result.data)
  }
  return { data, error: null }
}

// Preserve the requested sort, then break ties on the primary key. Use both
// columns on joins, even when the screen only needs one of them.
export function pagedRead(makeQuery, ...keys) {
  return fetchAllRows(() => {
    let query = makeQuery()
    if (typeof query.range === 'function' && typeof query.order === 'function') {
      for (const key of keys.length ? keys : ['id']) query = query.order(key)
    }
    return query
  })
}

// A set-returning write may commit every row yet return only the first 1,000.
// Send each batch once. Keep confirmed changes (including undo details) even
// when a later batch fails. Never range or retry the mutation.
export async function collectReceipts(items, send, size = 1000) {
  const data = []
  for (let i = 0; i < items.length; i += size) {
    const result = await send(items.slice(i, i + size))
    if (result.error) return { data, error: result.error }
    data.push(...(result.data ?? []))
  }
  return { data, error: null }
}
