// Weak Wi-Fi on the tag routes. A read that never reached the server is tried
// again before the page gives up, and a dropped connection is told apart from a
// refusal, so a student reads "No signal" instead of "System fault".
//
// READS ONLY. A write that dropped may still have landed, so it is never
// repeated here: the page re-reads the status and lets the member decide.
//
// Pure: no React, no Supabase.

const DROPPED = /failed to fetch|load failed|network ?error|network request failed|connection was lost|fetch failed|timed? ?out/i

// supabase-js reports a dropped request as an error with an empty code and the
// browser's own words; fetch itself throws a TypeError with the same words.
export function isDropped(err) {
  return !!err && !err.code && DROPPED.test(String(err.message ?? err))
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// Runs `read` (answers { data, error }, or throws) up to 1 + delays.length
// times, again only when the connection dropped. A refusal answers at once.
export async function retryRead(read, delays = [400, 1200]) {
  for (let i = 0; ; i++) {
    let res, thrown
    try { res = await read() } catch (e) { thrown = e }
    const err = thrown ?? res?.error
    if (!isDropped(err) || i >= delays.length) {
      if (thrown) throw thrown
      return res
    }
    await wait(delays[i])
  }
}

// What both tag routes keep in `fault`, and say, when the connection dropped.
export const DROPPED_FAULT = 'dropped'
export const NO_SIGNAL = Object.freeze({
  heading: 'No signal',
  detail: 'Your phone lost its connection, so this may not have been saved. Move closer to the Wi-Fi or turn on cellular data, then tap Try again. It checks where you stand before anything else.',
})

// The same, inside a note form: the words typed are still there.
export const NO_SIGNAL_NOTE = 'No signal, so this may not have been saved. Move closer to the Wi-Fi or turn on cellular data, then tap again. Your note is still here.'
