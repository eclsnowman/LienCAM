// LATER-75: balloons and note leaders attach to model geometry.
//
// Done-when: a balloon placed on a hole face follows the face after the part is edited; deleting the face shows the
// balloon stale with its last position; PDF and DXF show it; sheet-anchored balloons and saved drawings still work.
// Same plain plate (face map + triangles) the LATER-26 tests use.

import { describe, expect, it } from 'vitest'
import { ElementMap } from '../../doc/element-map'
import type { GeometrySnapshot } from '../../geom/geom-service'
import { addBalloon, brepSourceForBody, faceFacts, makeFaceReference, type BodyFaces } from '../../lib/drawing/annotations'
import { addAnchoredBalloon, addAnchoredNote, resolveAnchors, shownAnchor, withAnchorPositions } from '../../lib/drawing/anchoredAnnotations'
import { createDrawingDocument, readDrawingDocument, type DrawingBalloon, type DrawingDocument, type DrawingNote } from '../../lib/drawing/document'
import { exportDrawingDxf } from '../../lib/drawing/exportDxf'
import { standardViewFrame } from '../../lib/drawing/project'
import { buildSheetScene, type AnnotationRender } from '../../lib/drawing/scene'
import type { DrawingVec3, SourceRevision } from '../../lib/drawing/types'

const REV: SourceRevision = { geometryFingerprint: 'g1', frameFingerprint: 'body-local', producerVersion: 'p' }
const WALL = 'F2:HOL:i0:wall'

function plane(c: DrawingVec3, n: DrawingVec3, area: number): GeometrySnapshot {
  return { surfaceType: 'plane', centroid: { x: c[0], y: c[1], z: c[2] }, area, normal: { x: n[0], y: n[1], z: n[2] } }
}
function cylinder(c: DrawingVec3, area: number): GeometrySnapshot {
  return { surfaceType: 'cylinder', centroid: { x: c[0], y: c[1], z: c[2] }, area, axis: { x: 0, y: 0, z: 1 } }
}
function zRect(x0: number, y0: number, x1: number, y1: number, z: number): number[] {
  return [x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z]
}
function ring(cx: number, cy: number, r: number, z0: number, z1: number, n = 48): number[] {
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2
    const p = (a: number, z: number) => [cx + r * Math.cos(a), cy + r * Math.sin(a), z]
    out.push(...p(a0, z0), ...p(a1, z0), ...p(a1, z1), ...p(a0, z0), ...p(a1, z1), ...p(a0, z1))
  }
  return out
}
/** A 60 x 40 x 20 plate with an optional hole at (hx, 20) of the given radius. */
function plate(radius?: number, hx = 30): { faces: BodyFaces; map: ElementMap } {
  const tris = new Map<string, number[]>([['BOT', zRect(0, 0, 60, 40, 0)], ['TOP', zRect(0, 0, 60, 40, 20)]])
  const map = new ElementMap()
  map.applyDelta({ featureId: 'F1', modified: {}, deleted: [], generated: ['BOT', 'TOP'], geometry: { BOT: plane([30, 20, 0], [0, 0, -1], 2400), TOP: plane([30, 20, 20], [0, 0, 1], 2400) } })
  if (radius !== undefined) {
    tris.set(WALL, ring(hx, 20, radius, 6, 20))
    map.applyDelta({ featureId: 'F2', modified: {}, deleted: [], generated: [WALL], geometry: { [WALL]: cylinder([hx, 20, 13], 2 * Math.PI * radius * 14) } })
  }
  return { faces: { triangles: tris, bboxDiagMm: Math.hypot(60, 40, 20) }, map }
}

function newDoc(): DrawingDocument {
  const centre: DrawingVec3 = [30, 20, 50]
  return createDrawingDocument({
    id: 'drawing-1', name: 'Drawing of Plate',
    source: { modelItemId: 'item', documentId: 'doc', lineageId: 'F1', kind: 'model-brep', observedRevision: REV },
    frames: { front: standardViewFrame('front', centre), top: standardViewFrame('top', centre), right: standardViewFrame('right', centre), iso: standardViewFrame('iso', centre) },
    box: { min: [0, 0, 0], max: [60, 40, 20] },
    now: '2026-11-26T00:00:00.000Z',
  })
}

type Body = { faces: BodyFaces; map: ElementMap }
const ctxOf = (doc: DrawingDocument, b: Body) => ({ source: brepSourceForBody(doc, REV, b.map, b.faces), facts: (id: string) => faceFacts(b.map, b.faces, id) })

function balloonOnHole(b: Body): { doc: DrawingDocument; id: string } {
  const doc = newDoc()
  const view = doc.sheets[0].views.find((v) => v.frame.name === 'top')!
  const ref = makeFaceReference('ref-1', doc, REV, faceFacts(b.map, b.faces, WALL)!)
  return addAnchoredBalloon(doc, { viewId: view.id, reference: ref, anchorSheetMm: [0, 0], labelSheetMm: [view.sheetOriginMm[0] + 40, view.sheetOriginMm[1] - 25] })
}

const balloon = (doc: DrawingDocument, id: string) => doc.annotations.find((a): a is DrawingBalloon => a.kind === 'balloon' && a.id === id)!

describe('LATER-75 a balloon on a model face', () => {
  it('follows the face after the part is edited and reads stale, at its last position, when the face is deleted', () => {
    const before = plate(3, 20)
    const made = balloonOnHole(before)
    const first = resolveAnchors(made.doc, ctxOf(made.doc, before)).get(made.id)!
    expect(first.state).toBe('current')
    const kept = withAnchorPositions(made.doc, new Map([[made.id, first]]))
    expect(balloon(kept, made.id).anchorSheetMm).toEqual(first.anchorSheetMm)

    // the hole moves 15 mm: the leader end moves with it
    const moved = plate(3, 35)
    const second = resolveAnchors(kept, ctxOf(kept, moved)).get(made.id)!
    expect(second.state).toBe('current')
    expect(second.anchorSheetMm![0]).toBeGreaterThan(first.anchorSheetMm![0] + 10)

    // the hole is deleted: stale, and the last proved position is what is shown
    const later = withAnchorPositions(kept, new Map([[made.id, second]]))
    const gone = plate(undefined)
    const stale = resolveAnchors(later, ctxOf(later, gone)).get(made.id)!
    expect(stale.state).not.toBe('current')
    expect(shownAnchor(balloon(later, made.id), stale)).toEqual(second.anchorSheetMm)
  })

  it('PDF/DXF scene draws the leader at the live end, and a stale balloon with its state word', () => {
    const body = plate(3)
    const made = balloonOnHole(body)
    const live = resolveAnchors(made.doc, ctxOf(made.doc, body)).get(made.id)!
    const scene = (render: AnnotationRender | undefined) => buildSheetScene(made.doc, { projections: {}, annotations: { [made.id]: render }, partName: 'Plate' })
    const current = scene({ state: 'current', anchor: live.anchorSheetMm })
    const dot = current.items.find((i) => i.kind === 'circle' && i.radiusMm === 0.5)
    expect(dot).toMatchObject({ center: live.anchorSheetMm })
    const stale = scene({ state: 'missing', reason: 'not-found' as never })
    expect(stale.issues.some((i) => i.kind === 'reference-state' && i.ownerId === made.id)).toBe(true)
    expect(exportDrawingDxf(current).dxf).toContain('AcDbCircle')
  })

  it('a sheet-anchored balloon has no reference, is never resolved, and keeps its anchor', () => {
    const doc = newDoc()
    const made = addBalloon(doc, { anchorSheetMm: [100, 80], labelSheetMm: [110, 70] })
    expect(balloon(made.doc, made.id).referenceId).toBeUndefined()
    expect(resolveAnchors(made.doc, ctxOf(made.doc, plate(3))).size).toBe(0)
    expect(shownAnchor(balloon(made.doc, made.id), undefined)).toEqual([100, 80])
  })

  it('a saved drawing keeps the reference, and an old one without it still loads', () => {
    const made = balloonOnHole(plate(3))
    const back = readDrawingDocument(JSON.parse(JSON.stringify(made.doc)))!
    expect(balloon(back, made.id).referenceId).toBe('ref-1')
    expect(back.references.map((r) => r.id)).toContain('ref-1')
    const old = readDrawingDocument(JSON.parse(JSON.stringify(addBalloon(newDoc(), { anchorSheetMm: [5, 5], labelSheetMm: [9, 1] }).doc)))!
    expect(old.annotations).toHaveLength(1)
  })

  it('a note leader attaches to a face the same way and shows its last end when stale', () => {
    const body = plate(3)
    const doc = newDoc()
    const view = doc.sheets[0].views.find((v) => v.frame.name === 'top')!
    const ref = makeFaceReference('ref-n', doc, REV, faceFacts(body.map, body.faces, WALL)!)
    const made = addAnchoredNote(doc, { viewId: view.id, reference: ref, text: 'BREAK EDGES', anchorSheetMm: [150, 60], leaderToSheetMm: [0, 0] })
    const live = resolveAnchors(made.doc, ctxOf(made.doc, body)).get(made.id)!
    expect(live.state).toBe('current')
    const kept = withAnchorPositions(made.doc, new Map([[made.id, live]]))
    const note = kept.annotations.find((a): a is DrawingNote => a.kind === 'note')!
    expect(note.leaderToSheetMm).toEqual(live.anchorSheetMm)
    const stale = resolveAnchors(kept, ctxOf(kept, plate(undefined))).get(made.id)!
    expect(shownAnchor(note, stale)).toEqual(live.anchorSheetMm)
  })
})
