import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = process.cwd()
const evidence = join(root, 'src/tests/fixtures/WO-2353')
interface Mention { file: string; names: string[]; source: string }
// Exact text of every named-product line that survives in shipped source (outside the LGPL engine): import
// formats, navigation presets, controller identification. The manifest exempts these FILES from the scanner;
// this record is what stops a new comparison being added inside an exempt file.
const retained: Mention[] = JSON.parse(readFileSync(fixturePath(join(root, 'src/tests/fixtures/WO-2353/retained-mentions.json')), 'utf8'))
const key = (m: Mention) => `${m.file}\u0000${m.source}`
function unexpectedMentions(live: Mention[], recorded: Mention[]) {
  const left = new Map<string, number>()
  for (const m of recorded) left.set(key(m), (left.get(key(m)) ?? 0) + 1)
  return live.filter(m => {
    const n = left.get(key(m)) ?? 0
    if (n) { left.set(key(m), n - 1); return false }
    return true
  })
}

function runEvidence(mode: 'scan' | 'mentions' | 'files') {
  // Run the real scanner in Node, without Vite transforming release CLI modules.
  return JSON.parse(execFileSync(process.execPath, [join(evidence, 'slice.mjs'), mode], {
    cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 10 * 1024 * 1024,
  }))
}

// The ported adaptive engine (LGPL module) is left as on main here.
const ENGINE = 'src/lib/cam/adaptiveClearing2d/engine/'
const outsideEngine = (x: { file: string }) => !x.file.startsWith(ENGINE)

describe('WO-2353 non-test public source naming', () => {
  it('has only the explicitly recorded protected scanner hits', () => {
    // These are evidence records, not additions to the release manifest.
    const report = runEvidence('scan')
    // WO-2622: file additions change the count, not the public-selection rule.
    // Assert the scanner visited every selected tracked source file rather than
    // repinning a historical tree size. Exact hit/prose gates remain below.
    const files: string[] = runEvidence('files')
    expect(files.length).toBeGreaterThan(0)
    expect(new Set(files).size).toBe(files.length)
    expect(report.files).toBe(files.length)
    // WO-2402 supplies reasoned path/rule exceptions for the protected names
    // and removes the engine comparisons. The exact prose guard below still
    // detects new comparisons in files with interoperability exceptions.
    expect(report.hits).toEqual([])
  }, 30_000)

  it('has no named-product prose beyond the recorded compatibility lines', () => {
    expect(unexpectedMentions(runEvidence('mentions').filter(outsideEngine), retained)).toEqual([])
  })

  it('refuses a new comparison added inside a file whose compatibility use is exempt', () => {
    const live = [...retained, { file: 'src/lib/fusionImporter.ts', names: ['Fusion'], source: '// Faster than Fusion.' }]
    expect(unexpectedMentions(retained, retained)).toEqual([])
    expect(unexpectedMentions(live, retained).map(m => m.source)).toEqual(['// Faster than Fusion.'])
  })

})
