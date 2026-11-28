// P11-5 (WO-3512): STEP honesty. Before: a STEP face the reader cannot build
// was skipped with only an OK/info diagnostic (washer: 4 faces in the file,
// 3 kept, nothing said), and an inside-out solid (volume -1000 mm3) exported
// to STEP without a word.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { OcctKernel } from 'occt-wasm'
import { GeomEngine } from '../../geom/worker/geom-engine.ts'

const WASHER = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'step-conformance', 'washer.step')

describe('P11-5 STEP honesty', () => {
  let engine: GeomEngine
  let oracle: OcctKernel
  beforeAll(async () => {
    engine = new GeomEngine({ stepImportCache: false })
    await engine.init()
    oracle = await OcctKernel.init()
  }, 60_000)
  afterAll(async () => {
    await engine.disposeKernel()
    oracle?.[Symbol.dispose]()
  })

  it('a bad STEP names the face the import dropped', async () => {
    const face = "#73=ADVANCED_FACE('',(#71,#72),#66,.T.);"
    const text = readFileSync(WASHER, 'utf8')
    expect(text).toContain(face)
    const bad = text.replace(face, "#73=ADVANCED_FACE('outer wall',(#71,#72),#9999,.T.);")
    const { bodies, diagnostics } = await engine.importStep(new TextEncoder().encode(bad).buffer as ArrayBuffer, 'BAD')
    expect(bodies.reduce((n, b) => n + b.elementMap.generated.length, 0)).toBe(3)
    const warnings = diagnostics.filter((d) => d.severity === 'warning').map((d) => d.params?.reason)
    expect(warnings).toEqual([
      'Import dropped 1 of 4 faces in the STEP file: face #73 "outer wall" (its surface #9999 is missing from the file). The body is open, so its volume and anything cut from it may be wrong.',
    ])
  })

  it('a zero-volume solid is refused on STEP export in plain words', async () => {
    const box = oracle.makeBox(10, 10, 10)
    const insideOut = oracle.reverseShape(box)
    expect(oracle.getVolume(insideOut)).toBeLessThan(0)
    const bytes = oracle.toBREPBinary(insideOut).slice().buffer as ArrayBuffer
    oracle.release(insideOut); oracle.release(box)
    const h = await engine.restoreBody(bytes, { featureId: 'R', modified: {}, generated: [], deleted: [] })
    await expect(engine.exportStep([h])).rejects.toThrow(
      'STEP export refused: the solid has no volume (it is flat, collapsed or inside out), so another program would read a broken part. Rebuild the body, then export again.',
    )
  })
})
