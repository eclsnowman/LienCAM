// B-04 slice 2: the node-level re-solve both replays run, and the pre-solve a parameter edit passes
// before it applies (Architect ruling B on #474: "A parameter edit pre-solves before it applies. A
// failing solve refuses by name ... and the edit doesn't apply").
import { beforeAll, describe, expect, it } from 'vitest'
import type { GcsWrapper } from '@salusoft89/planegcs'
import { ElementMap, FeatureDag, ParameterTable, RegenScheduler, formatParamDiag } from '../../doc'
import { createGcsWrapper } from '../../lib/planegcs/planegcsLoader'
import { sketchParamConsumes } from '../../lib/sketch/sketchParameters'
import type { PointRef, Sketch, SketchEntity } from '../../lib/sketch/types'
import { presolveParameterEdit, resolveSketchNodeParameters } from '../../components/model3d/workbench/sketchParameters'
import type { PlaneFrame } from '../../sketch3d/planeMath'

const XY: PlaneFrame = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
const SKETCH_ID = 'sketch3d:S1'

function line(id: string, x1: number, y1: number, x2: number, y2: number): SketchEntity {
  return { id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }
}
const ref = (entityId: string, site: PointRef['site']): PointRef => ({ entityId, site })

function rectangle(pinFarCorner: boolean): Sketch {
  return {
    id: 'sk',
    layers: [{ id: 'layer', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    currentLayerId: 'layer',
    entities: [line('b', 0, 0, 40, 0), line('r', 40, 0, 40, 20), line('t', 40, 20, 0, 20), line('l', 0, 20, 0, 0)],
    constraints: [
      { id: 'c1', kind: 'coincident', a: ref('b', 'end'), b: ref('r', 'start') },
      { id: 'c2', kind: 'coincident', a: ref('r', 'end'), b: ref('t', 'start') },
      { id: 'c3', kind: 'coincident', a: ref('t', 'end'), b: ref('l', 'start') },
      { id: 'c4', kind: 'coincident', a: ref('l', 'end'), b: ref('b', 'start') },
      { id: 'h1', kind: 'horizontal', line: 'b' },
      { id: 'h2', kind: 'horizontal', line: 't' },
      { id: 'v1', kind: 'vertical', line: 'r' },
      { id: 'v2', kind: 'vertical', line: 'l' },
      { id: 'f', kind: 'fix', point: ref('b', 'start') },
      ...(pinFarCorner ? [{ id: 'f2', kind: 'fix' as const, point: ref('t', 'start') }] : []),
    ],
    dimensions: [
      { id: 'dw', kind: 'distance', driving: true, value: 40, a: ref('b', 'start'), b: ref('b', 'end'), expression: '=w' },
      { id: 'dh', kind: 'distance', driving: true, value: 20, a: ref('r', 'start'), b: ref('r', 'end') },
    ],
    solveStatus: null,
  }
}

async function partWith(sketch: Sketch): Promise<{ dag: FeatureDag; table: ParameterTable }> {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'plane1', kind: 'datum', consumes: [], payload: { datumType: 'plane', planeKind: 'base-plane', lastGoodFrame: XY } })
  const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
  expect((await table.setExpression('w', '40')).ok).toBe(true)
  dag.insertNode({
    id: SKETCH_ID,
    kind: 'sketch',
    consumes: [...sketchParamConsumes(['plane1'], sketch, (id) => dag.has(id))],
    payload: { name: 'Sketch 1', planeNodeId: 'plane1', sketch },
  })
  table.setEditGuard((name, ast) => presolveParameterEdit(dag, name, ast, wrapper, () => XY))
  return { dag, table }
}

const sketchOf = (dag: FeatureDag): Sketch => dag.getNode(SKETCH_ID)?.payload.sketch as Sketch
const widthOf = (sketch: Sketch): number => {
  const b = sketch.entities.find((e) => e.id === 'b') as Extract<SketchEntity, { kind: 'line' }>
  return Math.hypot(b.end.x - b.start.x, b.end.y - b.start.y)
}

let wrapper: GcsWrapper
beforeAll(async () => {
  wrapper = await createGcsWrapper()
})

describe('B-04 slice 2: a sketch node follows its parameters', () => {
  it('the sketch consumes the parameter, so a parameter edit reaches it', async () => {
    const { dag } = await partWith(rectangle(false))
    expect(dag.getNode(SKETCH_ID)?.consumes).toEqual(['plane1', 'param:w'])
  })

  it('a parameter edit applies and the replay re-solves the sketch once', async () => {
    const { dag, table } = await partWith(rectangle(false))
    expect((await table.setExpression('w', '55')).ok).toBe(true)
    const first = resolveSketchNodeParameters(dag, SKETCH_ID, XY, wrapper)
    expect(first).toEqual({ ok: true, changed: true, diagnostics: [] })
    expect(widthOf(sketchOf(dag))).toBeCloseTo(55, 6)
    const stored = JSON.stringify(sketchOf(dag))
    // Nothing changed since: no re-solve, no write.
    expect(resolveSketchNodeParameters(dag, SKETCH_ID, XY, wrapper)).toEqual({ ok: true, changed: false, diagnostics: [] })
    expect(JSON.stringify(sketchOf(dag))).toBe(stored)
  })

  it('an edit the sketch cannot take is refused by name before it applies', async () => {
    const { dag, table } = await partWith(rectangle(true))
    const before = JSON.stringify(sketchOf(dag))
    const outcome = await table.setExpression('w', '60')
    expect(outcome.ok).toBe(false)
    expect(outcome.diag?.code).toBe('PARAM_SKETCH_IMPOSSIBLE')
    const sentence = formatParamDiag(outcome.diag) ?? ''
    expect(sentence).toMatch(/^w = 60 makes Sketch 1 impossible: .+\. Pick another value\.$/)
    expect(table.valueOf('w')).toBe(40)
    expect(table.expressionOf('w')).toBe('40')
    expect(JSON.stringify(sketchOf(dag))).toBe(before)
  })

  it('a parameter that uses the edited one is followed too', async () => {
    const sketch = rectangle(true)
    sketch.dimensions[0] = { ...sketch.dimensions[0], expression: '=half*2' }
    const { dag, table } = await partWith(sketch)
    expect((await table.setExpression('half', 'w/2')).ok).toBe(true)
    dag.setConsumes(SKETCH_ID, [...sketchParamConsumes(['plane1'], sketch, (id) => dag.has(id))])
    const outcome = await table.setExpression('w', '70')
    expect(outcome.ok).toBe(false)
    expect(formatParamDiag(outcome.diag)).toMatch(/^w = 70 makes Sketch 1 impossible/)
  })

  it('a sketch with no named dimension is never touched', async () => {
    const plain = rectangle(false)
    plain.dimensions[0] = { ...plain.dimensions[0], expression: undefined }
    const { dag, table } = await partWith(plain)
    const node = JSON.stringify(dag.getNode(SKETCH_ID))
    expect(dag.getNode(SKETCH_ID)?.consumes).toEqual(['plane1'])
    expect((await table.setExpression('w', '90')).ok).toBe(true)
    expect(resolveSketchNodeParameters(dag, SKETCH_ID, XY, wrapper)).toEqual({ ok: true, changed: false, diagnostics: [] })
    expect(JSON.stringify(dag.getNode(SKETCH_ID))).toBe(node)
  })
})
