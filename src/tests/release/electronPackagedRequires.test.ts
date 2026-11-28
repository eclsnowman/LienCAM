// 11-13: the packaged rc1 rehearsal died at start with "Cannot find module './projectGuard.cjs'":
// main.cjs required a local file that electron-builder.yml's files list never named.
// Every local module the desktop entry points load must be packaged.
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { join, posix } from 'node:path'

const root = join(__dirname, '..', '..', '..')
const yml = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
const files = (yml.split(/^files:\s*$/m)[1] ?? '').split(/^\S/m)[0]
  .split('\n').map(l => l.match(/^\s+-\s+(\S+)/)?.[1]).filter((p): p is string => !!p && !p.startsWith('!'))
const covered = (rel: string) => files.some(f => f === rel || (f.endsWith('/**/*') && rel.startsWith(f.slice(0, -4))))

function localRequires(rel: string, seen = new Set<string>()): Set<string> {
  if (seen.has(rel)) return seen
  seen.add(rel)
  const src = readFileSync(join(root, rel), 'utf8')
  for (const m of src.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
    const next = posix.normalize(posix.join(posix.dirname(rel), m[1]))
    if (existsSync(join(root, next))) localRequires(next, seen)
  }
  return seen
}

describe('packaged desktop app carries every local module it loads', () => {
  it('electron-builder.yml files covers the whole require graph of the entry points', () => {
    const entries = ['electron/main.cjs', 'electron/preload.cjs']
    const all = new Set<string>()
    for (const e of entries) for (const r of localRequires(e)) all.add(r)
    const missing = [...all].filter(r => !covered(r))
    expect(missing).toEqual([])
    expect(all.has('electron/projectGuard.cjs')).toBe(true)
  })
})
