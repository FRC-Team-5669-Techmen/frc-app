import { fetchAllRows } from './fetchAllRows.js'
import { isMissingColumn } from './schemaMissing.js'

// Keep attendance projections narrow. Before the pause column lands, retry
// the same bounded/paged read without that column; other errors stay errors.
export async function withSessionPauses(read) {
  const result = await read(',pauses')
  return result.error && isMissingColumn(result.error) ? read('') : result
}

// A reviewed OUT stays out of every official tally until approved.
export const readExclusions = client => fetchAllRows(() => client.from('session_reviews')
  .select('id, user_id, checkout_id').in('status', ['pending', 'voided']).order('id'))
