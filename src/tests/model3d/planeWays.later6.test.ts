// LATER-6 (the owner's 11-22 tryout: "more ways to define a plane", and he found only Plane): every
// way to make a plane is one press under the Plane button, and two new ways exist. Through a point,
// parallel to a plane (a vertex, and World XY / any datum plane / a flat face) and normal to an edge
// at a point (an edge, where it was clicked or at a vertex). The math, the picks, the regen scheduler
// and save/load, and the ribbon's one Plane button.

import { describe, expect, it } from 'vitest'
import { FeatureDag } from '../../doc/dag'
import { ElementMap } from '../../doc/element-map'
import { RegenScheduler } from '../../doc/regen'
import { createDocumentArchive, loadDocumentArchive } from '../../doc/persist'
import type { GeometrySnapshot, Vec3 } from '../../geom/geom-service'
import {
  buildPickedPlaneDatumNodeInput,
  computePickedPlane,
  isPickedPlaneDefinition,
  isPickedPlaneState,
  pickedPlaneFrame,
  PICKED_PLANE_KINDS,
} from '../../sketch3d/datumConstruct'
import { isOffsetPlaneDatumPayload, makeDatumPlaneExecutor, type OffsetPlaneDatumPayload } from '../../sketch3d/datumPlane'
import type { PlaneFrame } from '../../sketch3d/planeMath'
import { planeNormalToEdge, planeThroughPointParallel, type PickedLine } from '../../components/model3d/dialogs/constructDatum'
import { PICKED_PLANE_HINTS, PICKED_PLANE_TYPE_WORDS } from '../../components/model3d/dialogs/ConstructDatumDialog'
import { datumPickFilters } from '../../components/model3d/runtime/pickPreview'
import type { DialogState } from '../../components/model3d/runtime/previewTypes'
import { MODEL_TOOL_COMMANDS } from '../../components/model3d/runtime/modelRuntimeCommands'
import { registration } from '../../ui2/model/registration'
import { ribbonLook } from '../../ui2/shell/ribbonLook'
import { UI2_ICON_IDS } from '../../components/icons/ui2'
import { resolveMessage } from '../../notices'

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z })
const close = (a: Vec3, b: [number, number, number], digits = 9) => {
  expect(a.x).toBeCloseTo(b[0], digits); expect(a.y).toBeCloseTo(b[1], digits); expect(a.z).toBeCloseTo(b[2], digits)
}
const plane = (centroid: Vec3, normal: Vec3): GeometrySnapshot => ({ surfaceType: 'plane', centroid, normal, area: 100 })
const offPlane = (frame: PlaneFrame, p: Vec3): number =>
  (p.x - frame.origin.x) * frame.normal.x + (p.y - frame.origin.y) * frame.normal.y + (p.z - frame.origin.z) * frame.normal.z
const frameOf = (dag: FeatureDag, id: string): PlaneFrame => (dag.getNode(id)!.payload as OffsetPlaneDatumPayload).lastGoodFrame!

describe('through a point, parallel to a plane', () => {
  it('holds the point, takes the plane\'s normal and X, and flips', () => {
    const r = pickedPlaneFrame({ kind: 'point-parallel', point: v(30, 24, 4), normal: v(0, 0, 2), xDir: v(1, 0, 0) }, false)
    if (!r.ok) throw new Error('refused')
    close(r.frame.origin, [30, 24, 4]); close(r.frame.normal, [0, 0, 1]); close(r.frame.xDir, [1, 0, 0])
    const flipped = pickedPlaneFrame({ kind: 'point-parallel', point: v(30, 24, 4), normal: v(0, 0, 1), xDir: v(1, 0, 0) }, true)
    if (!flipped.ok) throw new Error('refused')
    close(flipped.frame.normal, [0, 0, -1])
    // an X along the normal still makes a frame (square to it)
    const odd = pickedPlaneFrame({ kind: 'point-parallel', point: v(0, 0, 0), normal: v(1, 0, 0), xDir: v(1, 0, 0) }, false)
    if (!odd.ok) throw new Error('refused')
    expect(Math.abs(odd.frame.xDir.x)).toBeLessThan(1e-9)
  })

  it('follows the vertex\'s faces and the face it runs parallel to; a datum plane wins over the prior', () => {
    const prior = { kind: 'point-parallel' as const, point: v(30.2, 23.9, 4.1), normal: v(0, 0, 1), xDir: v(1, 0, 0) }
    const corner = [plane(v(30, 0, 2), v(1, 0, 0)), plane(v(0, 24, 2), v(0, 1, 0)), plane(v(0, 0, 9), v(0, 0, 1))]
    const r = computePickedPlane({ kind: 'point-parallel', flipNormal: false }, [
      ...corner.map((geometry) => ({ role: 'pointA' as const, geometry })),
      { role: 'planeFace', geometry: plane(v(0, 0, -5), v(0, 0, -1)) },
    ], prior)
    if (!r.ok) throw new Error('refused')
    // the corner moved up to z 9; the face's normal is taken with the prior's sense (never flips by itself)
    close(r.frame.origin, [30, 24, 9]); close(r.frame.normal, [0, 0, 1])
    const tilted = computePickedPlane({ kind: 'point-parallel', flipNormal: false }, [], prior, { normal: v(0, 1, 0), xDir: v(0, 0, 1) })
    if (!tilted.ok) throw new Error('refused')
    close(tilted.frame.normal, [0, 1, 0]); close(tilted.frame.xDir, [0, 0, 1]); close(tilted.frame.origin, [30.2, 23.9, 4.1])
  })
})

describe('normal to an edge at a point', () => {
  const front = { origin: v(-30, -30, 4), dir: v(1, 0, 0), length: 60 }
  it('is square to the edge through the point', () => {
    const r = pickedPlaneFrame({ kind: 'edge-normal', line: front, point: v(0, -30, 4) }, false)
    if (!r.ok) throw new Error('refused')
    close(r.frame.normal, [1, 0, 0]); close(r.frame.origin, [0, -30, 4])
    expect(offPlane(r.frame, v(0, 99, -7))).toBeCloseTo(0, 9)
    expect(pickedPlaneFrame({ kind: 'edge-normal', line: { ...front, dir: v(0, 0, 0) }, point: v(0, 0, 0) }, false).ok).toBe(false)
  })

  it('with no vertex it stays at its share of the edge when the edge grows; a vertex pins it', () => {
    const prior = { kind: 'edge-normal' as const, line: front, point: v(-15, -30, 4) }
    // the plate grew to 80 wide: its front edge now runs x -40..40 (faces TOP z 4 and FRONT y -30)
    const faces = [{ role: 'lineA' as const, geometry: plane(v(0, 0, 4), v(0, 0, 1)) }, { role: 'lineA' as const, geometry: plane(v(0, -30, 2), v(0, -1, 0)) }]
    const r = computePickedPlane({ kind: 'edge-normal', flipNormal: false, lineKind: 'edge' }, faces, prior)
    if (!r.ok) throw new Error('refused')
    close(r.frame.normal, [1, 0, 0])
    expect(r.state.kind).toBe('edge-normal')
    // a quarter of the way along, as before
    if (r.state.kind === 'edge-normal') {
      const share = (r.state.point.x - r.state.line.origin.x) / r.state.line.length
      expect(share).toBeCloseTo(0.25, 9)
    }
    const pinned = computePickedPlane({ kind: 'edge-normal', flipNormal: false, lineKind: 'edge' }, [
      ...faces,
      { role: 'pointA', geometry: plane(v(30, 0, 2), v(1, 0, 0)) }, { role: 'pointA', geometry: plane(v(0, -30, 2), v(0, -1, 0)) }, { role: 'pointA', geometry: plane(v(0, 0, 4), v(0, 0, 1)) },
    ], { ...prior, point: v(29.8, -30.1, 4.2) })
    if (!pinned.ok) throw new Error('refused')
    close(pinned.frame.origin, [30, -30, 4])
  })

  it('a definition needs how its edge became a line; every kind is known', () => {
    expect(isPickedPlaneDefinition({ kind: 'edge-normal', flipNormal: false })).toBe(false)
    expect(isPickedPlaneDefinition({ kind: 'edge-normal', flipNormal: false, lineKind: 'cylinder' })).toBe(true)
    expect(isPickedPlaneDefinition({ kind: 'point-parallel', flipNormal: true })).toBe(true)
    expect(isPickedPlaneState({ kind: 'edge-normal', line: front, point: v(0, 0, 0) })).toBe(true)
    expect(isPickedPlaneState({ kind: 'point-parallel', point: v(0, 0, 0), normal: v(0, 0, 1) })).toBe(false)
    expect(PICKED_PLANE_KINDS).toEqual(['three-points', 'two-edges', 'tangent', 'point-parallel', 'edge-normal'])
  })
})

describe('the picks the viewport makes', () => {
  const corner = { point: v(30, 24, 4), faceIds: ['F:a', 'F:b', 'F:c'], ownerId: 'IMP1' }
  const edge: PickedLine = { kind: 'edge', faceIds: ['F:top', 'F:front'], ownerId: 'IMP1', line: { origin: v(-30, -30, 4), dir: v(1, 0, 0), length: 60 }, said: 'along the edge' }

  it('a vertex and World XY: the plane consumes the datum plane and the body, references the vertex', () => {
    const made = planeThroughPointParallel(corner, { kind: 'datum', id: 'datum:XY', frame: { normal: v(0, 0, 1), xDir: v(1, 0, 0) }, label: 'XY plane' })
    if (!made.ok) throw new Error(made.message)
    expect(made.pick.kind).toBe('point-parallel')
    expect(made.pick.ownerIds.sort()).toEqual(['IMP1', 'datum:XY'])
    expect(made.pick.faces.map((f) => f.role)).toEqual(['pointA', 'pointA', 'pointA'])
    expect(made.pick.said).toContain('XY plane')
    const face = planeThroughPointParallel(corner, { kind: 'face', faceId: 'F:side', ownerId: 'IMP1', frame: { normal: v(1, 0, 0) } })
    if (!face.ok) throw new Error(face.message)
    expect(face.pick.faces.at(-1)).toEqual({ role: 'planeFace', faceId: 'F:side' })
    expect(face.pick.ownerIds).toEqual(['IMP1'])
  })

  it('an edge alone: square to it where it was clicked; with a vertex, at the vertex', () => {
    const clicked = planeNormalToEdge(edge, { kind: 'click', point: v(10, -29.6, 4.3) })
    if (!clicked.ok) throw new Error(clicked.message)
    expect(clicked.pick.lineKind).toBe('edge')
    expect(clicked.pick.seed).toEqual({ kind: 'edge-normal', line: edge.line, point: v(10, -30, 4) })
    const atVertex = planeNormalToEdge(edge, { kind: 'vertex', point: corner })
    if (!atVertex.ok) throw new Error(atVertex.message)
    expect(atVertex.pick.faces.filter((f) => f.role === 'pointA')).toHaveLength(3)
  })

  it('the pick filters: a vertex first, then the face or the edge', () => {
    const open = (planeType: 'point-parallel' | 'edge-normal'): DialogState => ({ kind: 'picked-plane', mode: 'create', planeType, initialName: 'Plane RP1' })
    expect(datumPickFilters(open('point-parallel'))).toEqual(['vertex', 'face'])
    expect(datumPickFilters(open('edge-normal'))).toEqual(['vertex', 'edge'])
  })

  it('the palette names every kind and says what to click', () => {
    for (const kind of PICKED_PLANE_KINDS) {
      expect(PICKED_PLANE_TYPE_WORDS[kind].length).toBeGreaterThan(5)
      expect(PICKED_PLANE_HINTS[kind]).toMatch(/^Click /)
    }
  })
})

describe('through the regen scheduler, and saved and loaded', () => {
  const TOP = 'IMP1:top', FRONT = 'IMP1:front', RIGHT = 'IMP1:right', BACK = 'IMP1:back'
  const delta = (lift: number, wide = 30) => ({
    featureId: 'IMP1', modified: {}, generated: [TOP, FRONT, RIGHT, BACK], deleted: [],
    geometry: {
      [TOP]: plane(v(0, 0, 4 + lift), v(0, 0, 1)),
      [FRONT]: plane(v(0, -30, 2), v(0, -1, 0)),
      [RIGHT]: plane(v(wide, 0, 2), v(1, 0, 0)),
      [BACK]: plane(v(0, 30, 2), v(0, 1, 0)),
    },
  })
  const XY: PlaneFrame = { origin: v(0, 0, 0), normal: v(0, 0, 1), xDir: v(1, 0, 0) }
  const build = () => {
    const dag = new FeatureDag()
    dag.insertNode({ id: 'IMP1', kind: 'feature', payload: { opType: 'import', name: 'Plate-NEMA17' } })
    dag.insertNode({ id: 'datum:FLOOR', kind: 'datum', payload: { datumType: 'plane', planeKind: 'base-plane', basePlane: 'xy', lastGoodFrame: XY } })
    dag.insertNode(buildPickedPlaneDatumNodeInput({
      id: 'RP1', name: 'Over the corner', definition: { kind: 'point-parallel', flipNormal: false },
      faces: [{ role: 'pointA', faceId: TOP }, { role: 'pointA', faceId: RIGHT }, { role: 'pointA', faceId: BACK }],
      ownerIds: ['IMP1', 'datum:FLOOR'],
      seed: { kind: 'point-parallel', point: v(30, 30, 4), normal: v(0, 0, 1), xDir: v(1, 0, 0) },
    }).input)
    dag.insertNode(buildPickedPlaneDatumNodeInput({
      id: 'RP2', name: 'Across the front edge', definition: { kind: 'edge-normal', flipNormal: false, lineKind: 'edge' },
      faces: [{ role: 'lineA', faceId: TOP }, { role: 'lineA', faceId: FRONT }],
      ownerIds: ['IMP1'],
      seed: { kind: 'edge-normal', line: { origin: v(-30, -30, 4), dir: v(1, 0, 0), length: 60 }, point: v(0, -30, 4) },
    }).input)
    return dag
  }
  const run = async (dag: FeatureDag, map: ElementMap) => {
    const scheduler = new RegenScheduler(dag, map)
    scheduler.markDirty('IMP1')
    scheduler.markDirty('datum:FLOOR')
    await scheduler.run(makeDatumPlaneExecutor(dag, map))
    return scheduler
  }

  it('both build, follow the plate when it grows, and come back the same from a saved file', async () => {
    const dag = build()
    const s = await run(dag, new ElementMap().applyDelta(delta(0)))
    expect(s.statusOf('datum:RP1')).toBe('ok')
    expect(s.statusOf('datum:RP2')).toBe('ok')
    close(frameOf(dag, 'datum:RP1').origin, [30, 30, 4]); close(frameOf(dag, 'datum:RP1').normal, [0, 0, 1])
    close(frameOf(dag, 'datum:RP2').normal, [1, 0, 0])
    expect(offPlane(frameOf(dag, 'datum:RP2'), v(0, 5, -3))).toBeCloseTo(0, 9)
    await run(dag, new ElementMap().applyDelta(delta(6, 40)))
    close(frameOf(dag, 'datum:RP1').origin, [40, 30, 10])
    expect(frameOf(dag, 'datum:RP2').origin.z).toBeCloseTo(10, 9)
    const restored = loadDocumentArchive(createDocumentArchive({ dag, elementMapDeltas: [] })).dag
    for (const id of ['datum:RP1', 'datum:RP2']) expect(isOffsetPlaneDatumPayload(restored.getNode(id)!.payload)).toBe(true)
    await run(restored, new ElementMap().applyDelta(delta(6, 40)))
    for (const id of ['datum:RP1', 'datum:RP2']) {
      const a = frameOf(restored, id), b = frameOf(dag, id)
      close(a.origin, [b.origin.x, b.origin.y, b.origin.z]); close(a.normal, [b.normal.x, b.normal.y, b.normal.z])
    }
  })
})

describe('one Plane button holds every way to make a plane', () => {
  const construct = registration.ribbonGroups?.find((g) => g.id === 'model-construct')
  const planes = construct?.actions.filter((a) => a.stack === 'plane') ?? []

  it('eight ways, one stack, none left in the caption menu', () => {
    expect(planes.map((a) => a.commandId)).toEqual([
      'model.plane', 'model.midplane', 'model.anglePlane', 'model.planeThrough', 'model.planeTwoEdges',
      'model.tangentPlane', 'model.planePointParallel', 'model.planeEdgeNormal',
    ])
    expect(construct?.actions.some((a) => a.form === 'menu')).toBe(false)
  })

  it('the button says Plane; its rows say which plane; every row is a registered command with its own icon', () => {
    expect(resolveMessage(planes[0].shortLabelKey!)).toBe('Plane')
    const rows = planes.map((a) => resolveMessage(a.labelKey))
    expect(rows[0]).toBe('Offset plane')
    expect(new Set(rows).size).toBe(rows.length)
    const registered = new Set(MODEL_TOOL_COMMANDS.map((c) => c.id))
    const icons = new Set<string>()
    for (const a of planes) {
      expect(registered.has(a.commandId!), a.commandId).toBe(true)
      const look = ribbonLook(a, undefined)
      expect(UI2_ICON_IDS, a.id).toContain(look.icon)
      icons.add(look.icon!)
    }
    expect(icons.size).toBe(planes.length)
  })
})
