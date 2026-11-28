// A new callout or dimension label starts clear of the view's own name and of the labels already on the sheet.
import { describe, expect, it } from 'vitest'
import { ElementMap } from '../../doc/element-map'
import type { GeometrySnapshot } from '../../geom/geom-service'
import { defaultDimensionLabel, existingLabelRects, faceFacts, viewBounds, type BodyFaces } from '../../lib/drawing/annotations'
import { createDrawingDocument } from '../../lib/drawing/document'
import { defaultCalloutLabel } from '../../lib/drawing/holeCallouts'
import { standardViewFrame } from '../../lib/drawing/project'
import type { DrawingVec3, SourceRevision } from '../../lib/drawing/types'

const REV: SourceRevision = { geometryFingerprint: 'g1', frameFingerprint: 'body-local', producerVersion: 'p' }
const zRect = (x0: number, y0: number, x1: number, y1: number, z: number): number[] => [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z]
const snap = (surfaceType: 'plane' | 'cylinder', c: DrawingVec3, extra: Record<string, unknown>): GeometrySnapshot =>
  ({ surfaceType, centroid: { x: c[0], y: c[1], z: c[2] }, area: 100, ...extra }) as GeometrySnapshot

function setup() {
  const tris = new Map<string, number[]>([['TOP', zRect(0, 0, 60, 40, 20)], ['WALL', []]])
  const n = 24
  const wall: number[] = []
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
    const p = (a: number, z: number) => [30 + 3 * Math.cos(a), 20 + 3 * Math.sin(a), z]
    wall.push(...p(a0, 6), ...p(a1, 6), ...p(a1, 20), ...p(a0, 6), ...p(a1, 20), ...p(a0, 20))
  }
  tris.set('WALL', wall)
  const map = new ElementMap()
  map.applyDelta({ featureId: 'F1', modified: {}, deleted: [], generated: ['TOP', 'WALL'], geometry: {
    TOP: snap('plane', [30, 20, 20], { normal: { x: 0, y: 0, z: 1 } }),
    WALL: snap('cylinder', [30, 20, 13], { axis: { x: 0, y: 0, z: 1 } }),
  } })
  const faces: BodyFaces = { triangles: tris, bboxDiagMm: 75 }
  const centre: DrawingVec3 = [30, 20, 50]
  const doc = createDrawingDocument({
    id: 'd', name: 'Plate', source: { modelItemId: 'i', documentId: 'd', lineageId: 'F1', kind: 'model-brep', observedRevision: REV },
    frames: { front: standardViewFrame('front', centre), top: standardViewFrame('top', centre), right: standardViewFrame('right', centre), iso: standardViewFrame('iso', centre) },
    box: { min: [0, 0, 0], max: [60, 40, 20] }, now: '2026-11-26T00:00:00.000Z',
  })
  const view = doc.sheets[0].views.find((v) => v.frame.name === 'top')!
  return { doc, view, faces, wall: faceFacts(map, faces, 'WALL')!, bounds: viewBounds(view, faces)! }
}

describe('default label placement', () => {
  it('a hole callout in the middle of the part does not leave through the view name under it', () => {
    const { view, wall, bounds } = setup()
    const room = { minX: 0, maxX: 400, minY: 0, maxY: 400, textWidthMm: 40, lineCount: 1 }
    const at = defaultCalloutLabel(view, wall, bounds, room)
    const throughName = Math.abs(at[0] - view.sheetOriginMm[0]) < 14 && at[1] > bounds.max[1]
    expect(throughName).toBe(false)
  })

  it('a second dimension label is stepped clear of the first', () => {
    const { doc, view, wall } = setup()
    const first = defaultDimensionLabel('diameter', view, [wall])
    const taken = existingLabelRects({ annotations: [{ kind: 'dimension', labelSheetMm: first } as never] })
    const second = defaultDimensionLabel('diameter', view, [wall], taken)
    expect(Math.hypot(second[0] - first[0], second[1] - first[1])).toBeGreaterThan(6)
    expect(doc.annotations).toHaveLength(0)
  })
})
