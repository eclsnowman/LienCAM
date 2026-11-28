// P5-2: a variable-radius fillet on Plate-NEMA17 (an STL kept as an STL).
// The Fillet's Start and End radii become the boolean-body 'fillet' shape's
// radiusMm / radiusEndMm, recorded Start first; the journal entry then saves
// as JSON, reopens, and replays through the resolver the Model screen uses
// (buildStlModelBodyModel) and the one headless CAM uses
// (resolveEditedStlBytes), to the same part.
import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildStlModelBodyModel } from '../../components/model3d/workbench/stlModelBody'
import { findStlEdgeChain, planStlShapeEdit, stlCurvedSurfaceOf, stlFilletShape, type StlEdgeChain } from '../../components/model3d/workbench/stlFeatureEdits'
import * as edit from '../../mesh/edit'
import { resolveEditedStlBytes } from '../../mesh/edit/resolve'
import { importStl } from '../../mesh/stl'
import { filletSweep } from '../../mesh/edit/operations/booleanBody'
import { measureMesh } from '../../mesh/analysis'
import { weldMesh } from '../../mesh/recognition/topology'
import type { MeshBuffers } from '../../mesh/types'

const bytes = new Uint8Array(readFileSync(fixturePath(new URL('../fixtures/WO-2935/attempt3/Plate-NEMA17.stl', import.meta.url))))
const part = buildStlModelBodyModel({ geoId: 'plate', name: 'Plate-NEMA17', bytes, meshEdits: [] })
const surfaceOf = stlCurvedSurfaceOf(part)
// The plate: 60 x 60 x 4 mm, corners chamfered 6 mm, top face at Z 4. Its -Y
// top edge runs X -24 .. 24 at Y -30.
const chainAt = (x: number, y: number): StlEdgeChain => {
  const c = findStlEdgeChain(part.mesh, { x, y, z: 4 }, 0.25, surfaceOf)
  if (c === null) throw new Error('no edge there')
  return c
}
const reversed = (c: StlEdgeChain): StlEdgeChain => ({ ...c, points: [...c.points].reverse(), faceDirections: [...c.faceDirections].reverse() })
const volume = (mesh: MeshBuffers): number => {
  const w = weldMesh(mesh)
  return measureMesh({ positions: Float32Array.from(w.positions), indices: Uint32Array.from(w.facets) }).signedVolume
}
const K = 1 - Math.PI / 4
const lawOff = (r0: number, r1: number, L: number) => K * L * (r0 * r0 + r0 * r1 + r1 * r1) / 3
/** a vertex of `mesh` within 0.02 mm of p */
const hasVertex = (mesh: MeshBuffers, p: [number, number, number]) => {
  for (let i = 0; i < mesh.positions.length; i += 3) {
    if (Math.hypot(mesh.positions[i] - p[0], mesh.positions[i + 1] - p[1], mesh.positions[i + 2] - p[2]) < 0.02) return true
  }
  return false
}

describe('P5-2 variable fillet on an STL edge', () => {
  it('records the run Start first, the same end whichever way it was found; Swap ends reverses it', () => {
    const side = chainAt(0, -29.95)
    const a = stlFilletShape([side], 1, { radiusEnd: 3 })
    const b = stlFilletShape([reversed(side)], 1, { radiusEnd: 3 })
    expect(a).toEqual(b)
    expect(a.radiusMm).toBe(1)
    expect(a.radiusEndMm).toBe(3)
    expect(a.chains![0].points[0]).toEqual([-24, -30, 4])
    const flipped = stlFilletShape([side], 1, { radiusEnd: 3, flip: true })
    expect(flipped.chains![0].points[0]).toEqual([24, -30, 4])
    // a constant fillet records exactly what it always did
    expect(stlFilletShape([side], 2)).toEqual(stlFilletShape([side], 2, {}))
    expect('radiusEndMm' in stlFilletShape([side], 2)).toBe(false)
  })

  it('rounds 1 -> 3 mm along the edge: the law volume, 1 mm at Start and 3 mm at End', () => {
    const plan = planStlShapeEdit(part.mesh, stlFilletShape([chainAt(0, -29.95)], 1, { radiusEnd: 3 }))
    if (!plan.ok) throw new Error(plan.reason)
    const off = volume(part.mesh) - volume(plan.mesh)
    // 48 mm of edge plus the bit the cutter's overrun takes past each end,
    // where the chamfer's top edge meets the top face (r0 one end, r1 the other)
    const expected = lawOff(1, 3, 48)
    expect(off).toBeGreaterThan(expected * 0.97)
    expect(off).toBeLessThan(expected * 1.1)
    // the round leaves the top face r from the side: 1 mm in at x -24, 3 mm at x 24
    expect(hasVertex(plan.mesh, [-24, -29, 4])).toBe(true)
    expect(hasVertex(plan.mesh, [24, -27, 4])).toBe(true)
    expect(hasVertex(plan.mesh, [-24, -27, 4])).toBe(false)
    const flipped = planStlShapeEdit(part.mesh, stlFilletShape([chainAt(0, -29.95)], 1, { radiusEnd: 3, flip: true }))
    if (!flipped.ok) throw new Error(flipped.reason)
    expect(hasVertex(flipped.mesh, [-24, -27, 4])).toBe(true)
    expect(hasVertex(flipped.mesh, [24, -29, 4])).toBe(true)
  }, 60_000)

  it('four edges 0.5 -> 3 mm save as JSON, reopen, and replay the same in Model and headless CAM', () => {
    const chains = [chainAt(0, -29.95), chainAt(29.95, 0), chainAt(0, 29.95), chainAt(-29.95, 0)]
    const plan = planStlShapeEdit(part.mesh, stlFilletShape(chains, 0.5, { radiusEnd: 3 }))
    if (!plan.ok) throw new Error(plan.reason)
    const record = edit.createMeshEditRecord(part.mesh, { ...plan.edits[0].edit, id: 'p5-2-variable', sourceFacetIds: part.sourceFacetIds })
    expect(edit.describeMeshEdit(record)).toMatch(/^Filleted 4 edges 0\.50 -> 3\.00 mm/)
    const saved = JSON.parse(JSON.stringify([record])) as typeof record[]
    expect(saved[0].parameters).toMatchObject({ shape: 'fillet', radiusMm: 0.5, radiusEndMm: 3 })
    const model = buildStlModelBodyModel({ geoId: 'plate', name: 'Plate-NEMA17', bytes, meshEdits: saved })
    const headless = importStl(new Uint8Array(resolveEditedStlBytes(bytes.slice().buffer, saved))).mesh
    expect(volume(model.mesh)).toBeCloseTo(volume(plan.mesh), 6)
    expect(volume(headless)).toBeCloseTo(volume(model.mesh), 3)
    const off = volume(part.mesh) - volume(model.mesh)
    expect(off).toBeGreaterThan(4 * lawOff(0.5, 3, 48) * 0.97)
    expect(off).toBeLessThan(4 * lawOff(0.5, 3, 48) * 1.1)
  }, 120_000)

  it('refuses a variable radius on a run that closes on itself, in plain words', () => {
    const square = {
      points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]] as [number, number, number][],
      closed: true,
      faceDirections: Array.from({ length: 4 }, () => [[0, 0, 1], [1, 0, 0]] as [[number, number, number], [number, number, number]]),
      operation: 'subtract' as const,
    }
    expect(() => filletSweep(square, 1, 3)).toThrow('A variable radius needs an edge with two ends')
    expect(() => edit.booleanBodyOperation.validate({ operation: 'subtract', shape: 'fillet', center: [0, 0, 0], chains: [square], radiusMm: 1, radiusEndMm: 3 }))
      .toThrow('A variable radius needs an edge with two ends')
  })
})
