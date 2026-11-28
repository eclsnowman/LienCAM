// P2-15 (owner 11-22, #1860), the sweep half: "sweep every Design tool once with the bar rolled back"
// (#1857 found two face probes adding steps at the END of the history instead of at the bar).
// Every Design tool's create goes through createFeatureCommand, which lands the new step AT the bar
// (InsertAtMarkerCommand) when the history is rolled back. This census fails, by file and line, on
// any production call that puts a node into the history some other way and is not listed below with
// the reason it is safe.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const SRC = path.resolve(__dirname, '../..')
const SKIP_DIRS = new Set(['tests', 'doc'])

/** Raw inserts that are safe with the bar rolled back, each with why. */
const ALLOWED: Record<string, string> = {
  'components/model3d/dialogs/createFeatureCommand.ts': 'the one marker-aware create path itself',
  'components/model3d/runtime/tools/useStlTools.ts': 'inserts at markerInsertIndex(featureOrder, bar)',
  'components/model3d/runtime/useBodyPresentation.ts': 'inserts at markerInsertIndex(featureOrder, bar)',
  'components/model3d/runtime/tools/usePackageSketch.ts': 'non-undoable genesis-style sketch insert while the session opens; undoable creates use createFeatureCommand',
  'sketch3d/regen.ts': 'legacy sketch3d document commit (no Design tool reaches it with a rolled-back bar)',
  'sketch3d/datumPlane.ts': 'createFacePlaneDatumNode / createOffsetPlaneDatumNode helpers for documents and tests; the live tools build inputs and use createFeatureCommand',
}

function walk(dir: string, out: string[]): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (!SKIP_DIRS.has(name) || path.dirname(full) !== SRC) walk(full, out)
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(full)
    }
  }
  return out
}

describe('Design tools land new steps at the rolled-back bar (P2-15 sweep)', () => {
  it('no production code inserts a history step except through the marker-aware path or a listed safe site', () => {
    const offenders: string[] = []
    for (const file of walk(SRC, [])) {
      const rel = path.relative(SRC, file).split(path.sep).join('/')
      const lines = readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '')
        if (/^\s*\*/.test(code)) return
        if (/\.insertNode\(|new InsertNodeCommand\(/.test(code) && ALLOWED[rel] === undefined) offenders.push(`${rel}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(offenders).toEqual([])
  })
})
