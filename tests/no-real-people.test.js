// This repository is public and its members are minors. No student's school
// address or name belongs in it: not in a test, a comment, a doc or an example.
// Use the fictional people (src/dev/fixture/personas.js) or @example.test.
//
// The address rule runs everywhere. The name rule needs a list of real names,
// which cannot live here, so it runs where PRIVATE_NAMES_FILE (or the project
// folder's copy) exists, and says when it did not. A failure prints the file
// and line, never the name.
import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'

const ROOT = new URL('..', import.meta.url).pathname
const LIST = process.env.PRIVATE_NAMES_FILE || '/mnt/project-files/frc-app-private/names.txt'
const TEXT = /\.(jsx?|mjs|cjs|tsx?|json|md|sql|ya?ml|html|css|txt|csv|py|sh)$/

// Invented people who carry a school-shaped address (first initial, last name, year).
const INVENTED = new Set(['jvega.2029', 'bquillan.2027', 'dfenn.2028'])
// The public handbook names the student team leaders and the mentors on purpose.
const NAMES_ALLOWED = new Set(['src/handbook/handbook.md'])

export const studentAddresses = (text) =>
  [...text.matchAll(/\b([a-z][a-z'-]*\.20\d\d)@boscotech\.(?:net|edu)|\b([a-z0-9._+-]+)@boscotech\.net/gi)]
    .filter((m) => !INVENTED.has((m[1] ?? m[2]).toLowerCase()))

const files = () => execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })
  .split('\n').filter((f) => TEXT.test(f) && existsSync(ROOT + f))
const lineOf = (text, i) => text.slice(0, i).split('\n').length

describe('no real people in a public repository', () => {
  it('no student school address', () => {
    const hits = files().flatMap((f) => { const s = readFileSync(ROOT + f, 'utf8'); return studentAddresses(s).map((m) => `${f}:${lineOf(s, m.index)}`) })
    expect(hits).toEqual([])
  })
  it('positive control: the reader sees one, and lets an invented one by', () => {
    const at = '@boscotech.'
    expect(studentAddresses(`x zzexample.2031${at}net y`)).toHaveLength(1)
    expect(studentAddresses(`zzexample.2031${at}edu`)).toHaveLength(1)
    expect(studentAddresses(`dfenn.2028${at}net student.one${at}edu`)).toHaveLength(0)
  })
  it.skipIf(!existsSync(LIST))('no name from the private list', () => {
    const names = readFileSync(LIST, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
    expect(names.length).toBeGreaterThan(20)
    const re = new RegExp(`(?<![A-Za-z])(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![A-Za-z])`, 'g')
    expect(`zz ${names[0]} zz`.match(re)).toHaveLength(1)
    const hits = files().filter((f) => !NAMES_ALLOWED.has(f)).flatMap((f) => { const s = readFileSync(ROOT + f, 'utf8'); return [...s.matchAll(re)].map((m) => `${f}:${lineOf(s, m.index)}`) })
    expect(hits).toEqual([])
  })
})
