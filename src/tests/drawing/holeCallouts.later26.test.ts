// LATER-26: hole and thread callouts, written from the model's holes.
//
// The row's done-when: a callout on a tapped hole updates after the hole size changes and reads stale when the hole is
// deleted; PDF and DXF exports show it; existing drawing tests are unchanged. Geometry here is the same plain block the
// WO-3006 annotation tests use (a face map + triangles), with the hole's wall named the way the kernel names it
// (`F2:HOL:i0:wall`, geom/worker/sweep-lineage.ts holeFaceId) and the hole recipe read from a Hole feature payload.

import { describe, expect, it } from 'vitest'
import { ElementMap } from '../../doc/element-map'
import type { GeometrySnapshot } from '../../geom/geom-service'
import { faceFacts, makeFaceReference, withLastGood, type BodyFaces } from '../../lib/drawing/annotations'
import { createDrawingDocument, type DrawingDimension, type DrawingDocument } from '../../lib/drawing/document'
import { addHoleCallout, calloutGraphic, holeCalloutLines, holeFeatureIdOfFace, readHoleRecipe, resolveHoleCallout, type HoleRecipe } from '../../lib/drawing/holeCallouts'
import { brepSourceForBody } from '../../lib/drawing/annotations'
import { exportDrawingDxf } from '../../lib/drawing/exportDxf'
import { exportDrawingPdf } from '../../lib/drawing/exportPdf'
import { standardViewFrame } from '../../lib/drawing/project'
import { dxfTexts, pdfTexts } from './exportTextReaders'
import { buildSheetScene, type AnnotationRender } from '../../lib/drawing/scene'
import type { DrawingVec3, ProjectionScene, SourceRevision } from '../../lib/drawing/types'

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

/** A 60 x 40 x 20 plate; with `radius`, a hole F2 of that radius drilled from the top, wall named as the kernel names it. */
function plate(radius?: number): { faces: BodyFaces; map: ElementMap } {
  const tris = new Map<string, number[]>([['BOT', zRect(0, 0, 60, 40, 0)], ['TOP', zRect(0, 0, 60, 40, 20)]])
  const map = new ElementMap()
  map.applyDelta({ featureId: 'F1', modified: {}, deleted: [], generated: ['BOT', 'TOP'], geometry: { BOT: plane([30, 20, 0], [0, 0, -1], 2400), TOP: plane([30, 20, 20], [0, 0, 1], 2400) } })
  if (radius !== undefined) {
    tris.set(WALL, ring(30, 20, radius, 6, 20))
    map.applyDelta({ featureId: 'F2', modified: {}, deleted: [], generated: [WALL], geometry: { [WALL]: cylinder([30, 20, 13], 2 * Math.PI * radius * 14) } })
  }
  return { faces: { triangles: tris, bboxDiagMm: Math.hypot(60, 40, 20) }, map }
}

const TAPPED = (designation: string, pilot: number, tapDepth: number, depth = 14): Record<string, unknown> => ({
  opType: 'hole', style: { kind: 'simple', diameter: pilot }, depth: { kind: 'blind', distance: depth }, points: [{ x: 30, y: 20, z: 20 }], thread: { designation, tapDepth, drillPointDeg: 118 },
})

function newDoc(): DrawingDocument {
  const centre: DrawingVec3 = [30, 20, 50]
  return createDrawingDocument({
    id: 'drawing-1',
    name: 'Drawing of Plate',
    source: { modelItemId: 'item', documentId: 'doc', lineageId: 'F1', kind: 'model-brep', observedRevision: REV },
    frames: { front: standardViewFrame('front', centre), top: standardViewFrame('top', centre), right: standardViewFrame('right', centre), iso: standardViewFrame('iso', centre) },
    box: { min: [0, 0, 0], max: [60, 40, 20] },
    now: '2026-11-26T00:00:00.000Z',
  })
}

const SHEET = { unit: 'mm' as const, precision: 2 }

/** Place a callout on the plate's hole wall in the top view, the way the editor does. */
function withCallout(body: { faces: BodyFaces; map: ElementMap }, recipe: HoleRecipe | undefined): { doc: DrawingDocument; id: string } {
  const doc = newDoc()
  const f = faceFacts(body.map, body.faces, WALL)!
  const view = doc.sheets[0].views.find((v) => v.frame.name === 'top')!
  const ref = makeFaceReference('ref-1', doc, REV, f)
  const lines = holeCalloutLines(recipe, 2 * (f.radiusMm ?? 0), 'mm', 2)
  return addHoleCallout(doc, { viewId: view.id, references: [ref], labelSheetMm: [view.sheetOriginMm[0] + 20, view.sheetOriginMm[1] - 20], value: 2 * (f.radiusMm ?? 0), revision: REV, lines, featureId: 'F2' })
}

function resolve(doc: DrawingDocument, id: string, body: { faces: BodyFaces; map: ElementMap }, recipes: Record<string, Record<string, unknown>>) {
  const dim = doc.annotations.find((a): a is DrawingDimension => a.kind === 'dimension' && a.id === id)!
  const source = brepSourceForBody(doc, REV, body.map, body.faces)
  return resolveHoleCallout(dim, doc, { source, facts: (fid) => faceFacts(body.map, body.faces, fid), recipeOf: (fid) => readHoleRecipe(recipes[fid]) }, SHEET)
}

describe('LATER-26 hole callout text', () => {
  it('is written from the hole recipe: simple, blind, counterbore, countersink, a row, tapped', () => {
    const r = (over: Partial<HoleRecipe>): HoleRecipe => ({ style: { kind: 'simple', diameter: 6 }, depth: { kind: 'throughAll' }, count: 1, ...over })
    expect(holeCalloutLines(r({}), 6, 'mm', 2)).toEqual(['⌀6.00 THRU'])
    expect(holeCalloutLines(r({ depth: { kind: 'blind', distance: 12 } }), 6, 'mm', 2)).toEqual(['⌀6.00 X 12.00 DEEP'])
    expect(holeCalloutLines(r({ count: 4 }), 6, 'mm', 2)).toEqual(['4X ⌀6.00 THRU'])
    expect(holeCalloutLines(r({ style: { kind: 'counterbore', diameter: 6, cbDiameter: 11, cbDepth: 6.5 } }), 11, 'mm', 2)).toEqual(['⌀6.00 THRU', 'CBORE ⌀11.00 X 6.50 DEEP'])
    expect(holeCalloutLines(r({ style: { kind: 'countersink', diameter: 6, csDiameter: 12, csAngleDeg: 90 } }), 6, 'mm', 2)).toEqual(['⌀6.00 THRU', 'CSK ⌀12.00 X 90°'])
    expect(holeCalloutLines(r({ style: { kind: 'simple', diameter: 5 }, depth: { kind: 'blind', distance: 14 }, thread: { designation: 'M6x1.0', tapDepth: 10 } }), 5, 'mm', 2)).toEqual(['M6x1.0 X 10.00 DEEP', '⌀5.00 DRILL X 14.00 DEEP'])
    expect(holeCalloutLines(r({ thread: { designation: 'M6x1.0', tapDepth: 10 }, count: 4 }), 5, 'mm', 2)).toEqual(['4X M6x1.0 X 10.00 DEEP', '⌀5.00 DRILL THRU'])
    expect(holeCalloutLines(r({}), 25.4, 'inch', 3)).toEqual(['⌀1.000 THRU'])
  })

  it('reads the recipe from a Hole payload and the feature id from the wall id; imported faces have neither', () => {
    expect(readHoleRecipe(TAPPED('M6x1.0', 5, 10))).toMatchObject({ thread: { designation: 'M6x1.0', tapDepth: 10 }, count: 1 })
    expect(readHoleRecipe({ opType: 'extrude' })).toBeUndefined()
    expect(readHoleRecipe(undefined)).toBeUndefined()
    expect(holeFeatureIdOfFace('F12:HOL:i3:wall#1')).toBe('F12')
    expect(holeFeatureIdOfFace('IMP1:step:face#4')).toBeUndefined()
    // without a recipe the callout still says the measured size
    expect(holeCalloutLines(undefined, 8, 'mm', 1)).toEqual(['⌀8.0'])
  })
})

describe('LATER-26 a callout follows the hole', () => {
  it('on a tapped hole it updates after the hole size changes and reads stale when the hole is deleted', () => {
    const m6 = plate(2.5)
    const made = withCallout(m6, readHoleRecipe(TAPPED('M6x1.0', 5, 10)))
    const first = resolve(made.doc, made.id, m6, { F2: TAPPED('M6x1.0', 5, 10) })
    expect(first.status.state).toBe('current')
    expect(first.lines).toEqual(['M6x1.0 X 10.00 DEEP', '⌀5.00 DRILL X 14.00 DEEP'])

    // the hole is edited to M8: a bigger pilot, a deeper tap; the same wall id, new geometry and recipe
    const m8 = plate(3.4)
    const edited = resolve(made.doc, made.id, m8, { F2: TAPPED('M8x1.25', 6.8, 12, 16) })
    expect(edited.status.state).toBe('current')
    expect(edited.lines).toEqual(['M8x1.25 X 12.00 DEEP', '⌀6.80 DRILL X 16.00 DEEP'])

    // the editor caches what the model proved; then the hole is deleted
    const cached = withLastGood(made.doc, [{ id: made.id, value: edited.status.value!, unit: 'mm', measuredAt: REV, text: edited.lines }])
    const gone = resolve(cached, made.id, plate(), { F2: TAPPED('M8x1.25', 6.8, 12, 16) })
    expect(gone.status.state).not.toBe('current')
    expect(gone.lastKnown).toBe(true)
    expect(gone.lines).toEqual(['M8x1.25 X 12.00 DEEP', '⌀6.80 DRILL X 16.00 DEEP'])
  })

  it('does not move to a look-alike hole when its own is deleted', () => {
    const body = plate(2.5)
    const made = withCallout(body, undefined)
    // a second identical hole under another feature id; the first is deleted
    const other = plate()
    const wall2 = 'F3:HOL:i0:wall'
    other.faces.triangles.set(wall2, ring(30, 20, 2.5, 6, 20))
    other.map.applyDelta({ featureId: 'F3', modified: {}, deleted: [], generated: [wall2], geometry: { [wall2]: cylinder([30, 20, 13], 2 * Math.PI * 2.5 * 14) } })
    expect(resolve(made.doc, made.id, other, {}).status.state).not.toBe('current')
  })
})

describe('LATER-26 PDF and DXF show the callout', () => {
  const projection = (): ProjectionScene => ({
    frame: standardViewFrame('top', [30, 20, 50]), producer: 'occt-hlr', producerVersion: 'p', chordToleranceMm: 0.001,
    lines: [{ visibility: 'visible', category: 'sharp', points: [[0, 0], [60, 0], [60, 40], [0, 40], [0, 0]] }], limits: [],
    stats: { visibleLengthMm: 200, hiddenLengthMm: 0, hiddenSuppressedLengthMm: 0, duplicateSuppressedLengthMm: 0, ms: 0 },
  })
  it('both files carry every line of a tapped hole callout, and a stale one says so with its last text', () => {
    const body = plate(2.5)
    const recipe = TAPPED('M6x1.0', 5, 10)
    const made = withCallout(body, readHoleRecipe(recipe))
    const current = resolve(made.doc, made.id, body, { F2: recipe })
    const dim = made.doc.annotations[0] as DrawingDimension
    const view = made.doc.sheets[0].views.find((v) => v.id === dim.viewId)!
    const graphic = calloutGraphic(view, current.status.faces![0], dim.labelSheetMm!)
    const render: AnnotationRender = { state: 'current', valueMm: current.status.value, holeLines: current.lines, graphic: { lines: graphic.lines, arrows: graphic.arrows, label: graphic.label } }
    const scene = buildSheetScene(made.doc, { projections: { [view.id]: projection() }, annotations: { [made.id]: render } })
    const want = ['M6x1.0 X 10.00 DEEP', '⌀5.00 DRILL X 14.00 DEEP']
    for (const line of want) {
      expect(scene.items.some((i) => i.kind === 'text' && i.ownerId === made.id && i.text === line)).toBe(true)
      expect(pdfTexts(exportDrawingPdf(scene).bytes)).toContain(line)
      expect(dxfTexts(exportDrawingDxf(scene).dxf)).toContain(line)
    }
    // one leader with one arrow, no diameter line across the hole
    expect(graphic.arrows).toHaveLength(1)

    const stale = buildSheetScene(
      { ...made.doc, annotations: [{ ...dim, hole: { ...dim.hole!, lastGoodText: want } }] },
      { projections: { [view.id]: projection() }, annotations: { [made.id]: { state: 'missing', reason: 'not-found' } } },
    )
    const staleDxf = dxfTexts(exportDrawingDxf(stale).dxf)
    expect(staleDxf).toContain(want[0])
    expect(staleDxf.some((t) => t.startsWith('MISSING'))).toBe(true)
    expect(staleDxf.some((t) => t.startsWith('LAST KNOWN'))).toBe(true)
    expect(stale.issues.some((i) => i.kind === 'reference-state' && /Hole callout/.test(i.message))).toBe(true)
  })
})
