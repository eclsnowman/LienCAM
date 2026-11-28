import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// The owner 11-03: New sketch on a face of an imported mesh part (the fixture plate only offered the
// base planes). The plane comes from the recogniser's flat face under the click: the coplanar
// triangles, their own plane, the origin at their centroid. A curved feature refuses by name.
// Fixture: the app's own STL export of a 100 x 60 x 10 mm plate with six through holes.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { stlFaceSketchPlane } from '../../components/model3d/workbench/stlFaceSketchPlane'
import { buildStlModelBodyModel, type StlModelBodyModel, type StlModelPick } from '../../components/model3d/workbench/stlModelBody'
import { buildPickedPlaneDatumNodeInput, computePickedPlane } from '../../sketch3d/datumConstruct'

const bytes = readFileSync(fixturePath(new URL('../fixtures/WO-2090/export-fix-plate-holes.stl', import.meta.url)))
const model: StlModelBodyModel = buildStlModelBodyModel({ geoId: 'plate', name: 'Plate', bytes: new Uint8Array(bytes), meshEdits: undefined })

function bounds(): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < model.positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], model.positions[i + a])
      max[a] = Math.max(max[a], model.positions[i + a])
    }
  }
  return { min, max }
}

function facetNormal(f: number): number[] {
  const p = model.positions.subarray(f * 9, f * 9 + 9)
  const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]]
  const v = [p[6] - p[0], p[7] - p[1], p[8] - p[2]]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const l = Math.hypot(n[0], n[1], n[2])
  return n.map((c) => c / l)
}

/** The pick a click on facet `f` makes, as the presentation reports it. */
function pickOn(f: number): StlModelPick {
  const featureIndex = model.featureOfFacet[f]
  return featureIndex >= 0 ? { kind: 'feature', featureIndex, distance: 1, facet: f } : { kind: 'body', distance: 1, facet: f }
}

function facetFacing(normal: number[], where: (centroid: number[]) => boolean): number {
  for (let f = 0; f < model.facetCount; f++) {
    const n = facetNormal(f)
    if (Math.abs(n[0] - normal[0]) + Math.abs(n[1] - normal[1]) + Math.abs(n[2] - normal[2]) > 1e-6) continue
    const p = model.positions.subarray(f * 9, f * 9 + 9)
    if (where([(p[0] + p[3] + p[6]) / 3, (p[1] + p[4] + p[7]) / 3, (p[2] + p[5] + p[8]) / 3])) return f
  }
  throw new Error(`no facet facing ${normal.join(',')}`)
}

function expectFaceOnPlane(featureIndex: number, frame: { origin: { x: number; y: number; z: number }; normal: { x: number; y: number; z: number } }): void {
  const feature = model.features[featureIndex]
  expect(feature.target.family).toBe('flat')
  for (const f of feature.facets) {
    for (let k = 0; k < 3; k++) {
      const o = f * 9 + k * 3
      const d = (model.positions[o] - frame.origin.x) * frame.normal.x +
        (model.positions[o + 1] - frame.origin.y) * frame.normal.y +
        (model.positions[o + 2] - frame.origin.z) * frame.normal.z
      expect(Math.abs(d)).toBeLessThan(1e-3)
    }
  }
}

describe('New sketch on a face of an imported mesh part', () => {
  const { min, max } = bounds()

  it('the top face: its plane, origin at the face centre, X along model X', () => {
    const facet = facetFacing([0, 0, 1], () => true)
    const plane = stlFaceSketchPlane(model, pickOn(facet))
    expect(plane?.ok).toBe(true)
    if (plane === null || !plane.ok) return
    expect(plane.frame.normal.z).toBeCloseTo(1, 6)
    expect(plane.frame.origin.z).toBeCloseTo(max[2], 3)
    expect(plane.frame.origin.x).toBeCloseTo((min[0] + max[0]) / 2, 0)
    expect(plane.frame.origin.y).toBeCloseTo((min[1] + max[1]) / 2, 0)
    expect(plane.frame.xDir.x).toBeCloseTo(1, 6)
    expectFaceOnPlane(plane.featureIndex, plane.frame)
    expect(plane.sizeHintMm).toBeGreaterThan(25)
  })

  it('a side face: its plane, facing out of the part', () => {
    const facet = facetFacing([0, -1, 0], (c) => Math.abs(c[1] - min[1]) < 1e-3)
    const plane = stlFaceSketchPlane(model, pickOn(facet))
    expect(plane?.ok).toBe(true)
    if (plane === null || !plane.ok) return
    expect(plane.frame.normal.y).toBeCloseTo(-1, 6)
    expect(plane.frame.origin.y).toBeCloseTo(min[1], 3)
    expect(plane.frame.origin.z).toBeCloseTo((min[2] + max[2]) / 2, 1)
    expect(Math.abs(plane.frame.xDir.y)).toBeLessThan(1e-9)
    expectFaceOnPlane(plane.featureIndex, plane.frame)
  })

  it('a hole wall is curved and refuses, by name', () => {
    const facet = Array.from({ length: model.facetCount }, (_, f) => f).find((f) => {
      const i = model.featureOfFacet[f]
      return i >= 0 && model.features[i].target.family === 'round'
    })
    expect(facet).toBeDefined()
    const plane = stlFaceSketchPlane(model, pickOn(facet!))
    expect(plane).toEqual({ ok: false, reason: 'curved', label: model.features[model.featureOfFacet[facet!]].label })
  })

  it('the construction plane it makes keeps that frame through a rebuild', () => {
    const facet = facetFacing([0, 0, 1], () => true)
    const plane = stlFaceSketchPlane(model, pickOn(facet))
    if (plane === null || !plane.ok) throw new Error('no plane')
    const built = buildPickedPlaneDatumNodeInput({ id: 'SK1', name: 'Plate face', definition: { kind: 'tangent', flipNormal: false }, faces: [], ownerIds: [], seed: plane.seed })
    expect(built.input.payload?.lastGoodFrame).toEqual(plane.frame)
    const rebuilt = computePickedPlane({ kind: 'tangent', flipNormal: false }, [], plane.seed)
    expect(rebuilt.ok && rebuilt.frame).toEqual(plane.frame)
  })
})
