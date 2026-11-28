// P11-5 review: a broken face after valid standalone B-spline surfaces must
// name the broken face, and malformed oriented-face cycles must terminate.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditStepFaces } from '../../geom/stepFaceAudit'
import { GeomEngine } from '../../geom/worker/geom-engine'

describe('P11-5 STEP face audit review', () => {
  let engine: GeomEngine
  beforeAll(async () => {
    engine = new GeomEngine({ stepImportCache: false })
    await engine.init()
  }, 60_000)
  afterAll(async () => { await engine.disposeKernel() })

  it('names the actual dropped face after valid standalone B-spline faces', async () => {
    const text = readFileSync(new URL('../geom/fixtures/step-test-with-holes.step', import.meta.url), 'utf8')
    const face = "#1179=ADVANCED_FACE('',(#1049),#1092,.T.);"
    expect(text).toContain(face)
    const bad = text.replace(face, "#1179=ADVANCED_FACE('',(#1049),#999999,.T.);")
    const { bodies, diagnostics } = await engine.importStep(new TextEncoder().encode(bad).buffer as ArrayBuffer, 'REVIEW')
    expect(bodies.reduce((n, b) => n + b.elementMap.generated.length, 0)).toBe(86)
    const warnings = diagnostics.filter((d) => d.severity === 'warning').map((d) => d.params?.reason)
    expect(warnings).toEqual([
      'Import dropped 1 of 87 faces in the STEP file: face #1179 (its surface #999999 is missing from the file). The body is open, so its volume and anything cut from it may be wrong.',
    ])
    expect(warnings.join(' ')).not.toMatch(/#1103|B_SPLINE_SURFACE_WITH_KNOTS/)
  })

  it('terminates cyclic oriented-face wrappers and still audits real shell faces', () => {
    const text = `DATA;
      #1=CLOSED_SHELL('',(#2,#4));
      #2=ORIENTED_FACE('',*,#3,.T.);
      #3=ORIENTED_FACE('',*,#2,.T.);
      #4=ADVANCED_FACE('broken',(),#999999,.T.);
      ENDSEC;`
    expect(auditStepFaces(text)).toEqual({
      shellFaces: 1,
      broken: [{ id: 4, label: 'broken', why: 'its surface #999999 is missing from the file' }],
    })
  })
})
