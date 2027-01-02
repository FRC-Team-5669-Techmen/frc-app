// node tools/sql-harness/run.mjs --tests none --node tools/sql-harness/hours-true.mjs
import pg from 'pg'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { histories } from '../../tests/hours-histories.js'
import { IDS } from '../../src/dev/fixture/personas.js'

assert.match(process.env.PGHOST || '', /^\/tmp\/frc-sqlh-[\w-]+$/)
assert.equal(process.env.PGDATABASE, 'frc')
const pool = new pg.Pool({max:16, host:process.env.PGHOST})
const q = async (sql, args=[]) => (await pool.query(sql,args)).rows
async function as(id, sql, args=[], delay=0) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[id,JSON.stringify({sub:id,role:'authenticated'})])
    await c.query('set local role authenticated')
    if (delay) await sleep(delay)
    const result = await c.query('select '+sql+' as value',args)
    await c.query('commit')
    return result.rows[0].value
  } catch (e) {
    await c.query('rollback')
    throw e
  } finally { c.release() }
}
const enter = "attendance_record('in','shop','nfc','build')"
const ask = "(request_signout('Built the chassis',true,'shop','button')).id"
const leave = "(approve_signout($1)).status"
// Quick pulse (0071): the tap carries the newest event the screen read.
const lastId = async id => (await q('select id from attendance_events where user_id=$1 order by event_time desc,id desc limit 1',[id]))[0]?.id ?? null
const quickPulse = async (id, type, seen) => as(IDS.mentor,'staff_pulse($1,$2,$3)',[id,type,seen===undefined ? await lastId(id) : seen])
const events = id => q('select id,type,category,event_time,note,method from attendance_events where user_id=$1 order by event_time,id',[id])
const hours = async (id, date) => Number((await q(`select _member_hours($1, $2::date::timestamp at time zone 'America/Los_Angeles',
  ($2::date+1)::timestamp at time zone 'America/Los_Angeles') as n`,[id,date]))[0].n)
const people = Array.from({length:78},()=>randomUUID())
const findings = []
function issue(label,ok,data) {
  if (!ok) findings.push(label)
  console.log(ok ? 'PASS' : 'FINDING',label,data)
}
try {
  await q("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id",[people])
  await q('update profiles set approved=true where id=any($1)',[people])
  await q("delete from member_roles where member_id=any($1)",[people])
  await q("insert into member_roles(member_id,role) select id,case when n<=10 then 'parent' else 'student' end from unnest($1::uuid[]) with ordinality t(id,n)",[people])
  const start = Date.now()
  const wave = people.slice(0,60)
  await Promise.all(wave.map(async (id,i) => {
    if (i%6===0) { // interrupted before server execution
      const lost = await pool.connect()
      lost.release(true)
    }
    await as(id,enter,[],150+(i%5)*100)
    if (i%4===0) {
      // Discard the answer and re-read, as the tag does on retry.
      assert.equal((await events(id)).length,1)
      await assert.rejects(as(id,enter),{code:'22023'})
    }
  }))
  const elapsed = Date.now()-start
  assert.ok(elapsed < 600000)
  const requests = await Promise.all(wave.map(id => as(id,ask)))
  await Promise.all(requests.map(async r => assert.equal(await as(IDS.mentor,leave,[r]),'approved')))
  for (const id of wave) assert.deepEqual((await events(id)).map(e=>e.type),['in','out'])
  console.log('PASS 50 students + 10 parents, 10 disconnected before send, 15 repeat attempts, 60 pairs, arrival ms',elapsed)
  const [phone,late,venue,night,dst,forgot,a,b,staff,stale,over1,over2,long,mentor,volunteer,after,waiting,newMember] = people.slice(60)
  await q("update profiles set approved=false where id=$1",[newMember])
  const [attempt]=await Promise.allSettled([as(newMember,enter)])
  // Deliberately not a database rule (0071's header): the app keeps an account
  // nobody approved off the tag screen, and its rows show on no board.
  console.log('NOT TAKEN membership gate in SQL before approval',attempt.reason?.code || attempt.status)
  await q("update profiles set approved=true where id=$1",[newMember])
  if (!(await events(newMember)).length) await as(newMember,enter)
  await as(IDS.mentor,leave,[await as(newMember,ask)])
  assert.deepEqual((await events(newMember)).map(e=>e.type),['in','out'])
  const both = await Promise.allSettled([as(phone,enter),as(phone,enter)])
  assert.equal(both.filter(r=>r.status==='fulfilled').length,1)
  assert.equal((await events(phone)).length,1)
  const two = await Promise.allSettled([as(phone,ask),as(phone,ask)])
  console.log('Two simultaneous requests', two.map(r=>r.reason?.code || r.status))
  const [r] = await q("select id from signout_requests where member_id=$1 and status='pending'",[phone])
  assert.ok(r)
  await Promise.all([as(IDS.mentor,leave,[r.id]),as(IDS.admin,leave,[r.id])])
  assert.equal((await events(phone)).length,2)
  console.log('PASS 2 phones, 1 IN, 1 approved OUT')
  await as(late,enter)
  const req = await as(late,ask)
  await sleep(200)
  await as(IDS.mentor,leave,[req])
  const [times] = await q('select event_time=decided_at and decided_at>requested_at as ok from signout_requests join attendance_events on out_event_id=attendance_events.id where signout_requests.id=$1',[req])
  assert.ok(times.ok)
  console.log('PASS delayed approval ends at decision')
  for (const [i,offset] of [5,26].entries()) {
    const [{id}] = await q("insert into events(title,kind,starts_at,ends_at) values('Kickoff','meeting',now()-make_interval(mins=>$1),now()+interval '1 hour') returning id",[offset])
    for (let tap=0;tap<2;tap++) assert.equal(await as(phone,'(meeting_checkin($1)).status',[id]),['present','late'][i])
  }
  assert.equal((await events(phone)).length,2)
  assert.equal((await q('select event_id from meeting_checkins where member_id=$1',[phone])).length,2)
  console.log('PASS two meetings, four taps, two marks, no added hours')
  const [{id:ev}] = await q("insert into events(title,kind,starts_at,ends_at) values('Venue','competition',now()-interval '1 hour',now()+interval '1 hour') returning id")
  await q('insert into event_checkin_venues(event_id,latitude,longitude,enabled) values($1,33,-117,true)',[ev])
  await as(venue,'event_venue_checkin($1,null,null,null)',[ev])
  assert.equal((await events(venue))[0].category,'competition')
  await assert.rejects(as(IDS.parent,'event_venue_checkin($1,null,null,null)',[ev]),{code:'42501'})
  await as(IDS.mentor,leave,[await as(venue,ask)])
  console.log('PASS venue and parent-only refusal')
  for (const [id,from,to,date,n] of [
    [night,'2027-01-06 23:30-08','2027-01-07 01:30-08','2027-01-06',2],
    [dst,'2027-03-14 01:30-08','2027-03-14 03:30-07','2027-03-14',1],
    [a,'2027-01-09 08:00-08','2027-01-09 09:00-08','2027-01-09',1],
    [b,'2027-01-09 10:00-08','2027-01-09 12:00-08','2027-01-09',2],
  ]) {
    await as(IDS.mentor,"staff_add_manual_session($1,$2,$3,'build','Fictional session')",[id,from,to])
    assert.equal(await hours(id,date),n)
  }
  assert.equal(await hours(night,'2027-01-07'),0)
  console.log('PASS midnight season change, spring forward, two Kickoff sessions')
  await q("insert into attendance_events(user_id,type,event_time,location,method) values($1,'in',now()-interval '2 days','shop','nfc')",[forgot])
  await q('select auto_close_open_checkins()')
  await q('select auto_close_open_checkins()')
  assert.equal((await events(forgot)).length,2)
  assert.equal((await q("select id from session_reviews where user_id=$1 and status='pending'",[forgot])).length,1)
  console.log('PASS two auto-close runs, one OUT for review')
  await as(IDS.admin,"admin_merge_member($1,$2,'Duplicate test account')",[a,b])
  assert.equal(await hours(b,'2027-01-09'),3)
  assert.equal((await events(a)).length,0)
  console.log('PASS merged account 3h')
  for (const [id,start,end] of [[over1,8,11],[over2,9,10]]) {
    await as(IDS.admin,"staff_add_manual_session($1,$2,$3,'build','Fictional duplicate identity')",
      [id,'2027-01-09 '+start+':00-08','2027-01-09 '+end+':00-08'])
  }
  try {
    await as(IDS.admin,"admin_merge_member($1,$2,'Overlapping test accounts')",[over1,over2])
    const actual = await hours(over2,'2027-01-09')
    issue('nested merge preserves outer 3h session',actual===3,actual)
  } catch(e) {
    assert.equal(e.code,'22023')
    assert.equal(await hours(over1,'2027-01-09'),3)
    assert.equal(await hours(over2,'2027-01-09'),1)
    console.log('PASS refused overlapping merge, both ledgers unchanged')
  }
  await as(IDS.mentor,"staff_add_manual_session($1,'2027-01-09 23:00-08','2027-01-10 14:00-08','build','Forgotten sign-out')",[long])
  const cap = await hours(long,'2027-01-09')
  issue('late OUT counts capped 12h on IN date',cap===12,cap)
  await as(volunteer,"attendance_record('in','fll','nfc','volunteer')")
  await as(volunteer,"attendance_record('out','button',null,null,null,'Coached FLL',true)")
  assert.equal((await events(volunteer)).length,2)
  const [{frc}] = await q("select _member_hours($1,now()-interval '1 day',now()+interval '1 day') as frc",[volunteer])
  assert.equal(Number(frc),0)
  await assert.rejects(as(volunteer,"attendance_record('out','button',null,null,null,'Coached FLL',true)"))
  assert.equal((await events(volunteer)).length,2)
  console.log('PASS volunteer direct OUT, repeated OUT refused')
  await q("insert into member_roles(member_id,role) values($1,'mentor')",[mentor])
  const double = await Promise.allSettled([as(mentor,enter),as(mentor,enter)])
  await as(mentor,"attendance_record('out','button',null,null,null,'Coached team',true)")
  issue('staff self double tap', (await events(mentor)).length===2,double.map(x=>x.status))
  const prevCount = (await events(mentor)).length
  const [again]=await Promise.allSettled([as(mentor,"attendance_record('out','button',null,null,null,'Coached team',true)")])
  issue('staff self repeated OUT', (await events(mentor)).length===prevCount,again.reason?.code || again.status)
  await q("insert into attendance_events(user_id,type,event_time,location,method) values($1,'in',now()-interval '2 days','shop','nfc')",[after])
  await as(after,enter)
  assert.deepEqual((await events(after)).map(e=>e.type),['in','out','in'])
  console.log('PASS forgotten session rescan')
  await as(waiting,enter)
  const waitingId=await as(waiting,ask)
  await q("update attendance_events set event_time=now()-interval '2 days' where user_id=$1",[waiting])
  await q("update signout_requests set requested_at=now()-interval '47 hours' where id=$1",[waitingId])
  await q('select auto_close_open_checkins()')
  assert.equal(await as(IDS.mentor,leave,[waitingId]),'withdrawn')
  assert.equal((await events(waiting)).length,2)
  console.log('PASS late approval after auto-close cannot add an OUT')
  // Two staff confirm "Sign in now" for the same student at the same instant.
  const twoStaff = await Promise.allSettled([quickPulse(staff,'in',null),as(IDS.admin,'staff_pulse($1,$2,$3)',[staff,'in',null])])
  issue('two staff, one sign-in',twoStaff.filter(r=>r.status==='fulfilled').length===1 && twoStaff.find(r=>r.status==='rejected')?.reason?.code==='22023',twoStaff.map(r=>r.reason?.code || r.status))
  // A wall that still shows them out (it read no event) taps again.
  const [staleTap] = await Promise.allSettled([quickPulse(staff,'in',null)])
  issue('a tap from a screen that is out of date is refused',staleTap.reason?.code==='22023',staleTap.reason?.code || staleTap.status)
  // The student asks to sign out; the wall's "Sign out now" was read before that.
  await q("update member_roles set role='student' where member_id=$1",[staff])
  const seenIn = await lastId(staff)
  const asked = await as(staff,ask)
  const [overRequest] = await Promise.allSettled([quickPulse(staff,'out',seenIn)])
  issue('a staff sign-out never skips a waiting note',overRequest.reason?.code==='22023',overRequest.reason?.code || overRequest.status)
  assert.equal(await as(IDS.mentor,leave,[asked]),'approved')
  const types = (await events(staff)).map(e=>e.type)
  issue('double pulse should produce one pair',types.join()==='in,out',types)
  // Out, in and out again by pulse alone.
  await quickPulse(staff,'in'); await quickPulse(staff,'out')
  assert.deepEqual((await events(staff)).map(e=>e.type),['in','out','in','out'])
  assert.equal((await q("select count(*)::int n from attendance_audit where member_id=$1 and reason='Staff override from the presence board'",[staff]))[0].n,3)
  await as(stale,enter)
  const old = await as(stale,ask)
  await as(IDS.mentor,"staff_add_event($1,'out',clock_timestamp(),'build','Reconstructed missing checkout')",[stale])
  await as(stale,enter)
  const fresh = await as(stale,ask)
  issue('request belongs to new IN',fresh!==old,await as(IDS.mentor,leave,[fresh]))
  await checkHistories()
  // 0071 closed every finding this script used to print; one coming back fails it.
  assert.deepEqual(findings,[])
  console.log('hours-true: 0 findings')
} catch(error) {
  console.log(error.message,error.code,error.where)
  throw error
} finally { await pool.end() }


// Replay the same independent 250 histories as Vitest. The clock is fixed
// by the historical event instants, not by changing the database clock.
async function checkHistories() {
  const expected = new Map(), scans = [], reviews = []
  for (const h of histories()) {
    const user_id = randomUUID()
    expected.set(user_id,{frc:Math.round(h.frc*100)/100, volunteer:h.total-h.frc})
    const ids = new Map(h.events.map(e => [e.id, randomUUID()]))
    for (const e of h.events) scans.push({...e, user_id, id:ids.get(e.id)})
    for (const r of h.reviews) reviews.push({ user_id, status:r.status,
      checkin_id:ids.get(r.checkin_id), checkout_id:ids.get(r.checkout_id) })
  }
  const ids = [...expected.keys()]
  await q("insert into auth.users(id,email) select id,id::text||'@example.invalid' from unnest($1::uuid[]) id",[ids])
  await q(`insert into attendance_events(id,user_id,type,event_time,category,pauses,location,method)
    select id,user_id,type,event_time,category,coalesce(pauses,'[]'::jsonb),'shop','nfc'
    from jsonb_to_recordset($1) as e(id uuid,user_id uuid,type text,event_time timestamptz,category text,pauses jsonb)
    order by event_time`,[JSON.stringify(scans)])
  await q(`insert into session_reviews(user_id,checkin_id,checkout_id,status)
    select * from jsonb_to_recordset($1) as r(user_id uuid,checkin_id uuid,checkout_id uuid,status text)`,[JSON.stringify(reviews)])
  const totals = await q(`select id,_member_hours(id,'2027-01-01 00:00-08','2027-04-01 00:00-07') as h,
      _volunteer_hours(id,'2027-01-01') as volunteer
    from unnest($1::uuid[]) id`,[ids])
  assert.equal(totals.length,250)
  for (const {id,h,volunteer} of totals) {
    assert.equal(Number(h),expected.get(id).frc)
    assert.ok(Math.abs(Number(volunteer)-expected.get(id).volunteer)<1e-8)
  }
  console.log('PASS 250 randomized FRC and volunteer histories, scans',scans.length,'reviews',reviews.length)
}
