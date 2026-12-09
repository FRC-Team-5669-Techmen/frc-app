#!/usr/bin/env node
// Deliberately permissive source mutations: exclusion checks must detect them.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('../../src/scouting/projection.js', import.meta.url), 'utf8')
const row = { id:'r', event_id:'e', member_id:'m', kind:'pick_list', version:1, payload:{rank:1} }
const result = {...row, version:2, payload:{rank:3}}
const op = {member_id:'m',event_id:'e',record_id:'r',status:'synced',result,args:{p_kind:'pick_list',p_expected_version:1,p_payload:{rank:3}}}
const cases = [
 ['definitive access denial', "return ['42501', 'PGRST301', 'ACCOUNT_CHANGED'].includes(error?.code)", 'return false', fn => { for (const code of ['42501','PGRST301','ACCOUNT_CHANGED']) assert.equal(fn.accessDenied({code}),true) }],
 ['downloaded event scope', 'r.event_id === eventId && ', '', fn => assert.equal(fn([{...row,event_id:'foreign'}],[],'m','e').confirmed.length,0)],
 ['queue member scope', 'op.member_id === memberId && ', '', fn => assert.equal(fn([row],[{...op,member_id:'other'}],'m','e').confirmed[0].version,1)],
 ['queue event scope', 'op.event_id === eventId)', 'true)', fn => assert.equal(fn([row],[{...op,event_id:'other'}],'m','e').confirmed[0].version,1)],
 ['receipt identity', 'row?.id === op.record_id && ', '', fn => assert.equal(fn([row],[{...op,result:{...result,id:'wrong'}}],'m','e').confirmed.length,1)],
 ['receipt event scope', 'row.event_id === eventId && ', '', fn => assert.equal(fn([row],[{...op,result:{...result,event_id:'other'}}],'m','e').confirmed[0].version,1)],
 ['confirmation required', "op.status === 'synced' && ", '', fn => assert.equal(fn([row],[{...op,status:'failed'}],'m','e').confirmed[0].version,1)],
 ['recovered proposal hold', '!op.recoveredFrom && ', '', fn => assert.deepEqual(fn([row],[{...op,status:'local',recoveredFrom:'failed'}],'m','e').visible,[row])],
 ['monotonic receipts', 'row.version > (confirmed.get(row.id)?.version ?? 0)', 'true', fn => assert.equal(fn([result],[{...op,result:row}],'m','e').confirmed[0].version,2)],
]
const load = async code => { const module = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64')); return Object.assign(module.projectRecords, { accessDenied: module.scoutingAccessDenied }) }
const original = await load(source)
for (const [name, from, to, oracle] of cases) {
  assert(source.includes(from),`missing mutation anchor ${name}`); oracle(original)
  const mutant = await load(source.replace(from,to))
  assert.throws(() => oracle(mutant),undefined,`${name} survived`)
  console.log(`PASS negative control: ${name}`)
}
// A data: module cannot resolve relative imports, so every './x.js' the module
// imports is pointed at its file (model.js gained './superscout.js' in 0030 and
// a hand-listed provenance-only rewrite broke this harness).
const absolutize = code => code.replace(/from (['"])(\.\.?\/[^'"]+)\1/g, (_, q, rel) => `from ${JSON.stringify(new URL(rel, new URL('../../src/scouting/', import.meta.url)).href)}`)
const modelSource = absolutize(readFileSync(new URL('../../src/scouting/model.js', import.meta.url), 'utf8'))
const modelOracle = async code => {
  const {reliability} = await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))
  const base = {event_id:'e',member_id:'m',team_number:5669,kind:'observation',version:1}
  assert.equal(reliability([{...base,id:'legacy',match_key:'qm1',payload:{source:'video',answers:{trench:'yes'}}},{...base,id:'live',match_key:'qm2',payload:{source:'live',answers:{trench:'no'}}}],5669,'trench').percent,0)
}
assert(modelSource.includes('.filter(isCurrentEvidence)'))
await modelOracle(modelSource)
await assert.rejects(() => modelOracle(modelSource.replace('.filter(isCurrentEvidence)', '.filter(() => true)')))
console.log('PASS negative control: unverified video scope exclusion')
console.log(`${cases.length + 1}/${cases.length + 1} permissive mutations detected`)
