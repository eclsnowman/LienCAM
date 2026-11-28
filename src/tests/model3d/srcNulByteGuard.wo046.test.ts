// WO-046 closure 3: a literal NUL byte landed inside a source string (the
// holeSavedFaceKey join separator in SolidsWorkbenchPage.tsx) and silently
// flipped the whole file to "binary" for rg -- every subsequent text search
// skipped it. This guard makes that class of defect a red test instead of a
// silent search blind spot: NO source file under src/ may contain byte 0x00.
// Scope is deliberately src/-only and code/text extensions only (binary
// assets like .png/.stl/.wasm evidence fixtures legitimately contain NULs).

import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_ROOT = join(__dirname, '..', '..')

/** Extensions where a NUL byte can only be a defect. Everything else under
 *  src/ (captured meshes, screenshots, wasm, logs) is data, not source. */
const SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.mts', '.mjs', '.js',
  '.css', '.html', '.json', '.md', '.yml', '.sh',
])

/** Pre-existing offenders found by this guard's first sweep, pinned at their
 *  EXACT current NUL count so a fix forces deleting the entry and a NEW NUL
 *  in the same file still fails. WO-046 owns only model3d paths, so the fix
 *  itself needs its own WO (logged in WO-046's worker result). */
const KNOWN_OFFENDERS = new Map<string, number>([
  // Literal NUL join separators in lintAuthoringSpace's memo key (~line 1015).
  ['tests/ui/support/overlayAuthoringLint.ts', 2],
])

/** A file or folder another test deletes while this sweep runs (Spark 11-06: an export test's
 *  WO-3209/export-fixture-* output) is gone, not a NUL: ENOENT between listing and reading skips it.
 *  Any other read error still fails. */
const gone = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

function sourceFilesUnder(root: string): string[] {
  const out: string[] = []
  let entries
  try {
    entries = readdirSync(root, { withFileTypes: true })
  } catch (error) {
    if (gone(error)) return out
    throw error
  }
  for (const entry of entries) {
    const path = join(root, entry.name)
    if (entry.isDirectory()) {
      out.push(...sourceFilesUnder(path))
      continue
    }
    const dot = entry.name.lastIndexOf('.')
    if (dot < 0) continue
    if (SOURCE_EXTENSIONS.has(entry.name.slice(dot))) out.push(path)
  }
  return out
}

/** The NUL count of a file, or null when it vanished after it was listed. */
function nulCount(file: string): number | null {
  let bytes: Buffer
  try {
    bytes = readFileSync(file)
  } catch (error) {
    if (gone(error)) return null
    throw error
  }
  let count = 0
  for (const byte of bytes) if (byte === 0) count += 1
  return count
}

describe('src/ NUL-byte guard (WO-046)', () => {
  it('no source file under src/ contains a NUL byte', () => {
    const files = sourceFilesUnder(SRC_ROOT)
    // The sweep must actually be sweeping: an empty list would pass vacuously
    // if the walk root ever went stale.
    expect(files.length).toBeGreaterThan(1000)
    const offenders: string[] = []
    const staleAllowlist: string[] = []
    const seenKnown = new Set<string>()
    for (const file of files) {
      const count = nulCount(file)
      if (count === null) continue
      const key = relative(SRC_ROOT, file).split(sep).join('/')
      const allowed = KNOWN_OFFENDERS.get(key)
      if (allowed !== undefined) {
        seenKnown.add(key)
        // An exact pin: fixing the file (or adding another NUL) both fail,
        // so the allowlist can only shrink.
        if (count !== allowed) staleAllowlist.push(`${key}: expected ${allowed} NULs, found ${count}`)
        continue
      }
      if (count > 0) offenders.push(key)
    }
    expect(offenders).toEqual([])
    expect(staleAllowlist).toEqual([])
    expect([...KNOWN_OFFENDERS.keys()].filter((k) => !seenKnown.has(k))).toEqual([])
  })

  it('skips a file that vanished after listing, and still finds a real NUL', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wo046-'))
    try {
      writeFileSync(join(dir, 'clean.ts'), 'export const a = 1\n')
      writeFileSync(join(dir, 'bad.ts'), Buffer.concat([Buffer.from('export const b = "x'), Buffer.from([0]), Buffer.from('y"\n')]))
      const listed = sourceFilesUnder(dir)
      expect(listed.map(f => f.slice(dir.length + 1)).sort()).toEqual(['bad.ts', 'clean.ts'])
      // deleted between listing and reading, as the export test's output is
      rmSync(join(dir, 'clean.ts'))
      expect(nulCount(join(dir, 'clean.ts'))).toBeNull()
      expect(nulCount(join(dir, 'bad.ts'))).toBe(1)
      // a folder that is gone lists as empty
      expect(sourceFilesUnder(join(dir, 'gone'))).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
