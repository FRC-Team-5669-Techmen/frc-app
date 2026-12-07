/**
 * A PostgREST STAND-IN for the scouting crowd drill (tools/e2e/scouting-crowd.mjs).
 *
 * NOT PostgREST. It speaks the subset of PostgREST's HTTP dialect that
 * supabase-js sends from this app (table reads with eq/neq/in/is/gt/lt
 * filters, order, offset/limit, Prefer count=exact, object Accept, simple
 * inserts and updates, and /rpc/<function> with named JSON arguments) and runs
 * each request against the REAL harness PostgreSQL the way PostgREST does:
 * one transaction, `set local role authenticated` (anon without a token), and
 * the verified JWT claims in request.jwt.claims, so auth.uid(), RLS, grants
 * and scouting_save are the real ones. Errors carry the PostgreSQL code, and
 * the HTTP status PostgREST would give it (42501 -> 403, PTxyz -> xyz, 23505
 * -> 409, unknown function -> 404 PGRST202).
 *
 * Why it exists: tools/e2e/scouting-pwa.mjs runs against a real PostgREST
 * binary (POSTGREST_BIN). On 2026-12-07 this container could not run one (a
 * downloaded binary was refused by the sandbox's policy), so the 40-scout
 * drill uses this stand-in; anything it cannot translate is counted and
 * reported as `unsupported`, never answered with invented data.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

const ident = name => { if (!/^[a-z_][a-z0-9_]*$/i.test(name)) throw Object.assign(new Error(`Unsupported identifier ${name}`), { unsupported: true }); return `"${name}"` }
const STATUS = { '42501': 403, '23505': 409, '23503': 409, 'P0001': 400, '42P01': 404, '42883': 404 }
function statusFor(code, authed) {
  if (/^PT\d{3}$/.test(code)) return Number(code.slice(2))
  if (code === '42501') return authed ? 403 : 401
  if (STATUS[code]) return STATUS[code]
  if (/^(22|23)/.test(code)) return 400
  return 500
}

export function verifyJwt(token, key) {
  const [h, p, s] = String(token).split('.')
  if (!h || !p || !s) return null
  const want = createHmac('sha256', key).update(`${h}.${p}`).digest()
  const got = Buffer.from(s, 'base64url')
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString())
  if (claims.exp && claims.exp * 1000 < Date.now()) return null
  return claims
}
export function signJwt(claims, key) {
  const body = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url') + '.' + Buffer.from(JSON.stringify(claims)).toString('base64url')
  return body + '.' + createHmac('sha256', key).update(body).digest('base64url')
}

function parseValue(op, raw) {
  if (op === 'in') {
    const m = /^\((.*)\)$/.exec(raw); if (!m) throw Object.assign(new Error('bad in'), { unsupported: true })
    return m[1] === '' ? [] : m[1].split(',').map(v => v.replace(/^"(.*)"$/, '$1'))
  }
  return raw
}
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=', like: 'like', ilike: 'ilike' }
function whereFrom(params, args) {
  const clauses = []
  for (const [key, value] of params) {
    if (['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'].includes(key)) continue
    if (key === 'or' || key === 'and') throw Object.assign(new Error(`Unsupported ${key} filter`), { unsupported: true })
    const col = ident(key)
    let [op, ...rest] = value.split('.'); let raw = rest.join('.'), not = false
    if (op === 'not') { not = true; [op, ...rest] = raw.split('.'); raw = rest.join('.') }
    let sql
    if (op === 'is') sql = `${col} is ${{ null: 'null', true: 'true', false: 'false' }[raw] ?? (() => { throw Object.assign(new Error('bad is'), { unsupported: true }) })()}`
    else if (op === 'in') { args.push(parseValue('in', raw)); sql = `${col}::text = any($${args.length}::text[])` }
    else if (OPS[op]) { args.push(op.endsWith('like') ? raw.replaceAll('*', '%') : raw); sql = `${col}::text ${OPS[op]} $${args.length}` ; if (['gt', 'gte', 'lt', 'lte'].includes(op)) sql = `${col} ${OPS[op]} $${args.length}` }
    else throw Object.assign(new Error(`Unsupported operator ${op}`), { unsupported: true })
    clauses.push(not ? `not (${sql})` : sql)
  }
  return clauses.length ? ` where ${clauses.join(' and ')}` : ''
}
function selectList(select) {
  if (!select || select === '*') return '*'
  const parts = []
  let depth = 0, cur = ''
  for (const ch of select) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur); cur = '' } else cur += ch }
  if (cur) parts.push(cur)
  return parts.map(part => {
    part = part.trim()
    if (part.includes('(')) throw Object.assign(new Error(`Unsupported embedded select ${part}`), { unsupported: true })
    if (part === '*') return '*'
    const [alias, col] = part.includes(':') && !part.includes('::') ? part.split(':') : [null, part]
    const [name, cast] = col.split('::')
    const expr = ident(name) + (cast ? `::${ident(cast)}` : '')
    return alias ? `${expr} as ${ident(alias)}` : expr
  }).join(', ')
}
function orderBy(order) {
  if (!order) return ''
  return ' order by ' + order.split(',').map(term => {
    const [col, ...mods] = term.split('.')
    return ident(col) + (mods.includes('desc') ? ' desc' : ' asc') + (mods.includes('nullsfirst') ? ' nulls first' : mods.includes('nullslast') ? ' nulls last' : '')
  }).join(', ')
}

export function createRestStandIn({ pool, key, stats = { requests: 0, unsupported: [], byPath: new Map() } }) {
  const procCache = new Map()
  async function procs(client, name) {
    if (!procCache.has(name)) {
      const r = await client.query(`select p.proargnames as names, p.proargtypes::regtype[]::text[] as types, p.pronargdefaults as defaults, p.proretset as set, p.prorettype::regtype::text as returns, t.typtype as kind
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_type t on t.oid=p.prorettype where n.nspname='public' and p.proname=$1`, [name])
      procCache.set(name, r.rows)
    }
    return procCache.get(name)
  }
  async function run(claims, fn) {
    const client = await pool.connect()
    try {
      await client.query('begin')
      await client.query(`select set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true), set_config('request.jwt.claim.role',$3,true)`, [JSON.stringify(claims ?? { role: 'anon' }), claims?.sub ?? '', claims?.role ?? 'anon'])
      await client.query(claims ? 'set local role authenticated' : 'set local role anon')
      const out = await fn(client)
      await client.query('commit')
      return out
    } catch (e) { await client.query('rollback').catch(() => {}); throw e }
    finally { client.release() }
  }

  // (req, body:Buffer, url:URL, path after /rest/v1) -> { status, headers, body }
  return async function handle({ method, headers, url, path, body }) {
    stats.requests++
    const auth = headers.authorization?.startsWith('Bearer ') ? headers.authorization.slice(7) : null
    const claims = auth ? verifyJwt(auth, key) : null
    if (auth && !claims && auth !== 'local-test-placeholder') return { status: 401, body: { code: 'PGRST301', message: 'JWT invalid or expired' } }
    const json = (status, data, extra = {}) => ({ status, headers: { 'content-type': 'application/json', ...extra }, body: data })
    const label = `${method} ${path.replace(/[0-9a-f-]{36}/g, ':id')}`
    stats.byPath.set(label, (stats.byPath.get(label) ?? 0) + 1)
    try {
      if (path.startsWith('/rpc/')) {
        const name = path.slice(5)
        const args = method === 'GET' ? Object.fromEntries(url.searchParams) : (body?.length ? JSON.parse(body) : {})
        return await run(claims, async client => {
          const candidates = (await procs(client, name))
          const keys = Object.keys(args)
          const proc = candidates.find(p => keys.every(k => (p.names ?? []).includes(k)) && (p.names?.length ?? 0) - p.defaults <= keys.length)
          if (!proc) return json(404, { code: 'PGRST202', message: `Could not find the function public.${name}`, details: null, hint: null })
          const values = [], named = keys.map(k => {
            const type = proc.types[proc.names.indexOf(k)], v = args[k]
            if (v === null || v === undefined) { values.push(null); return `${ident(k)} => $${values.length}::${type}` }
            if (type.endsWith('[]')) { values.push(JSON.stringify(v)); return `${ident(k)} => (select array_agg(x) from jsonb_array_elements_text($${values.length}::jsonb) x)::${type}` }
            values.push(['json', 'jsonb'].includes(type) ? JSON.stringify(v) : typeof v === 'object' ? JSON.stringify(v) : String(v))
            return `${ident(k)} => $${values.length}::${type}`
          })
          const call = `public.${ident(name)}(${named.join(', ')})`
          if (proc.returns === 'void') { await client.query(`select ${call}`, values); return json(200, null) }
          if (proc.set || proc.kind === 'c' || proc.returns === 'record') {
            const r = await client.query(`select coalesce(json_agg(r), '[]'::json) as v from ${call} r`, values)
            const rows = r.rows[0].v
            return json(200, proc.set ? rows : rows[0] ?? null)
          }
          const r = await client.query(`select to_json(${call}) as v`, values)
          return json(200, r.rows[0].v)
        })
      }
      const table = ident(path.slice(1))
      const params = [...url.searchParams]
      const prefer = headers.prefer ?? '', single = /vnd\.pgrst\.object/.test(headers.accept ?? '')
      if (method === 'GET' || method === 'HEAD') {
        return await run(claims, async client => {
          const args = [], where = whereFrom(params, args)
          const limit = url.searchParams.get('limit'), offset = url.searchParams.get('offset')
          const rows = method === 'HEAD' ? [] : (await client.query(`select coalesce(json_agg(t), '[]'::json) as v from (select ${selectList(url.searchParams.get('select'))} from public.${table}${where}${orderBy(url.searchParams.get('order'))}${limit ? ` limit ${Number(limit)}` : ''}${offset ? ` offset ${Number(offset)}` : ''}) t`, args)).rows[0].v
          const extra = {}
          const start = Number(offset || 0)
          if (/count=exact/.test(prefer)) {
            const n = Number((await client.query(`select count(*) as n from public.${table}${where}`, args)).rows[0].n)
            extra['content-range'] = rows.length ? `${start}-${start + rows.length - 1}/${n}` : `*/${n}`
          } else extra['content-range'] = rows.length ? `${start}-${start + rows.length - 1}/*` : '*/*'
          if (single) return rows.length === 1 ? json(200, rows[0], extra) : json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null })
          return json(200, method === 'HEAD' ? null : rows, extra)
        })
      }
      if (method === 'POST' || method === 'PATCH') {
        const payload = body?.length ? JSON.parse(body) : {}
        return await run(claims, async client => {
          const args = [JSON.stringify(payload)]
          let sql
          if (method === 'POST') {
            const cols = [...new Set((Array.isArray(payload) ? payload : [payload]).flatMap(Object.keys))].map(ident)
            const conflict = /resolution=merge-duplicates/.test(prefer) ? ` on conflict (${(url.searchParams.get('on_conflict') ?? 'id').split(',').map(ident).join(',')}) do update set ${cols.map(c => `${c}=excluded.${c}`).join(',')}` : /resolution=ignore-duplicates/.test(prefer) ? ' on conflict do nothing' : ''
            sql = `insert into public.${table} (${cols.join(',')}) select ${cols.join(',')} from json_populate_recordset(null::public.${table}, case when json_typeof($1::json)='array' then $1::json else json_build_array($1::json) end)${conflict} returning *`
          } else {
            const cols = Object.keys(payload).map(ident)
            sql = `update public.${table} set (${cols.join(',')}) = (select ${cols.join(',')} from json_populate_record(null::public.${table}, $1::json))${whereFrom(params, args)} returning *`
            if (cols.length === 1) sql = sql.replace(/set \((.*?)\) = \(select (.*?) from/, 'set $1 = (select $2 from')
          }
          const r = await client.query(`with w as (${sql}) select coalesce(json_agg(w), '[]'::json) as v from w`, args)
          const rows = r.rows[0].v
          if (!/return=representation/.test(prefer)) return { status: method === 'POST' ? 201 : 204, headers: {}, body: null }
          return json(method === 'POST' ? 201 : 200, single ? rows[0] ?? null : rows)
        })
      }
      throw Object.assign(new Error(`Unsupported method ${method}`), { unsupported: true })
    } catch (e) {
      if (e.unsupported) { stats.unsupported.push(`${label}: ${e.message}`); return json(400, { code: 'PGRST100', message: `Drill stand-in cannot translate: ${e.message}`, details: null, hint: null }) }
      if (e.code) return json(statusFor(e.code, !!claims), { code: e.code, message: e.message, details: e.detail ?? null, hint: e.hint ?? null })
      return json(500, { code: 'XX000', message: e.message })
    }
  }
}
