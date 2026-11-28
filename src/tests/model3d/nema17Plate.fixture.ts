// The NEMA17 motor plate as a sketch (42.3 mm square, four 3.4 mm holes on a 31 mm square, a 22 mm
// boss bore) on XY, and a part holding it with one parameter `w` = 42.3. Shared by the B-04 slice 2
// timing and G-code identity tests.
import { ElementMap, FeatureDag, ParameterTable, RegenScheduler } from '../../doc'
import type { PointRef, Sketch, SketchDimension, SketchEntity } from '../../lib/sketch/types'
import type { PlaneFrame } from '../../sketch3d/planeMath'

export const XY: PlaneFrame = { origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }
export const ID = 'sketch3d:NEMA17'
const ref = (entityId: string, site: PointRef['site']): PointRef => ({ entityId, site })
const line = (id: string, x1: number, y1: number, x2: number, y2: number): SketchEntity =>
  ({ id, kind: 'line', construction: false, start: { x: x1, y: y1 }, end: { x: x2, y: y2 } })
const circle = (id: string, x: number, y: number, d: number): SketchEntity =>
  ({ id, kind: 'circle', construction: false, center: { x, y }, radius: d / 2 } as SketchEntity)

export function nema17Plate(width: SketchDimension['expression']): Sketch {
  const h = 42.3 / 2
  const p = 31 / 2
  const holes = [[-p, -p], [p, -p], [p, p], [-p, p]].map(([x, y], i) => circle(`hole${i}`, x, y, 3.4))
  return {
    id: 'nema17',
    layers: [{ id: 'layer', name: 'Layer 1', color: '#4fc3f7', lineLook: 'solid', visible: true, locked: false }],
    currentLayerId: 'layer',
    entities: [
      line('b', -h, -h, h, -h), line('r', h, -h, h, h), line('t', h, h, -h, h), line('l', -h, h, -h, -h),
      ...holes, circle('bore', 0, 0, 22),
    ],
    constraints: [
      { id: 'c1', kind: 'coincident', a: ref('b', 'end'), b: ref('r', 'start') },
      { id: 'c2', kind: 'coincident', a: ref('r', 'end'), b: ref('t', 'start') },
      { id: 'c3', kind: 'coincident', a: ref('t', 'end'), b: ref('l', 'start') },
      { id: 'c4', kind: 'coincident', a: ref('l', 'end'), b: ref('b', 'start') },
      { id: 'h1', kind: 'horizontal', line: 'b' },
      { id: 'h2', kind: 'horizontal', line: 't' },
      { id: 'v1', kind: 'vertical', line: 'r' },
      { id: 'v2', kind: 'vertical', line: 'l' },
    ],
    dimensions: [
      { id: 'dw', kind: 'distance', driving: true, value: 42.3, a: ref('b', 'start'), b: ref('b', 'end'), ...(width ? { expression: width } : {}) },
      { id: 'dh', kind: 'distance', driving: true, value: 42.3, a: ref('r', 'start'), b: ref('r', 'end') },
      ...holes.map((e, i): SketchDimension => ({ id: `dd${i}`, kind: 'diameter', driving: true, value: 3.4, entityId: e.id })),
      { id: 'dbore', kind: 'diameter', driving: true, value: 22, entityId: 'bore' },
    ],
    solveStatus: null,
  }
}

export async function partWith(sketch: Sketch): Promise<FeatureDag> {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'plane1', kind: 'datum', consumes: [], payload: { datumType: 'plane', planeKind: 'base-plane', lastGoodFrame: XY } })
  const table = new ParameterTable(dag, new RegenScheduler(dag, new ElementMap()))
  await table.setExpression('w', '42.3')
  dag.insertNode({ id: ID, kind: 'sketch', consumes: ['plane1', 'param:w'], payload: { name: 'Plate', planeNodeId: 'plane1', sketch } })
  return dag
}

