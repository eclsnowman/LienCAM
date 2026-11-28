import type { FeatureDag } from '../../../doc'
import type { ProfileRegion } from '../../../geom/geom-service'

export function cutProfile(): ProfileRegion {
  const xy = [[8, 17], [12, 17], [12, 23], [8, 23]]
  return { sketchId: 'SK-CUT', plane: { origin: { x: 0, y: 0, z: 8 }, normal: { x: 0, y: 0, z: 1 }, xDir: { x: 1, y: 0, z: 0 } }, loops: [xy.map((a, i) => ({ kind: 'line' as const, a: a as [number, number], b: xy[(i + 1) % 4] as [number, number], srcId: `edge-${i}` }))] }
}

export function insertCut(dag: FeatureDag, depth = 3): void {
  const profile = cutProfile()
  dag.insertNode({ id: 'SK-CUT', kind: 'sketch', payload: { regions: [profile] } })
  dag.insertNode({ id: 'CUT', kind: 'feature', consumes: ['PLATE', 'SK-CUT'], payload: { opType: 'extrude', sketchId: 'SK-CUT', distance: depth, direction: 'down', endCondition: 'blind', boolMode: 'remove', targetFeatureIds: ['PLATE'], name: 'Blind rectangular cut' } })
}
