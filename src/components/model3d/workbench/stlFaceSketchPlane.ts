// New sketch on a face of an imported mesh part (an STL kept as a mesh). A modelled body's face
// is a B-rep face with an id; a mesh part has none, so the plane comes from the recogniser's flat
// face under the cursor: its own plane, with the sketch origin at the face's centroid and X along
// the model X seen on the face (model Y when the face looks along X). A curved feature (a bore,
// a fillet) refuses, by name.
import { tangentSeed, pickedPlaneFrame, type PickedPlaneState } from '../../../sketch3d/datumConstruct'
import type { PlaneFrame } from '../../../sketch3d/planeMath'
import type { StlModelBodyModel, StlModelPick } from './stlModelBody'

export type StlFaceSketchPlane =
  | {
    ok: true
    /** the flat feature whose facets highlight as the face (-1: a lone facet the recogniser did not group) */
    featureIndex: number
    /** what the face is called in the hint bar and the console (null: the caller's own word) */
    label: string | null
    /** the picked-plane seed the construction plane keeps (a tangent pick: point, normal, X) */
    seed: Extract<PickedPlaneState, { kind: 'tangent' }>
    frame: PlaneFrame
    /** about how far the face reaches from its origin, mm: the sketch view frames this much */
    sizeHintMm: number
  }
  | { ok: false; reason: 'curved'; label: string }

const sub = (a: number[], b: number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

function facetCorners(model: StlModelBodyModel, facet: number): number[][] {
  const p = model.positions
  const o = facet * 9
  return [[p[o], p[o + 1], p[o + 2]], [p[o + 3], p[o + 4], p[o + 5]], [p[o + 6], p[o + 7], p[o + 8]]]
}

function planeFromSeed(seed: Extract<PickedPlaneState, { kind: 'tangent' }> | undefined): PlaneFrame | undefined {
  if (seed === undefined) return undefined
  const framed = pickedPlaneFrame(seed, false)
  return framed.ok ? framed.frame : undefined
}

/** The flat face a pick on the mesh part lands on, as a sketch plane; null when the pick has no
 *  facet (nothing to read a plane from). */
export function stlFaceSketchPlane(model: StlModelBodyModel, pick: StlModelPick): StlFaceSketchPlane | null {
  const facet = pick.facet
  if (facet === undefined || facet < 0 || facet >= model.facetCount) return null
  // A flat face keeps ALL its facets (a hole's rim facets on it too), so look it up by membership,
  // not by the facet's pick-priority owner.
  const flatIndex = model.features.findIndex((f) => f.target.family === 'flat' && f.facets.includes(facet))
  if (flatIndex >= 0) {
    const feature = model.features[flatIndex]
    if (feature.target.family !== 'flat') return null
    // The recogniser's plane is in ITS recentred frame; the part is drawn (and goes into the model)
    // in the mesh's own, so the origin is the area-weighted centroid of the face's own facets.
    const normal = feature.target.face.plane.normal
    let area = 0
    const sum = [0, 0, 0]
    for (const f of feature.facets) {
      const [a, b, c] = facetCorners(model, f)
      const n = cross(sub(b, a), sub(c, a))
      const w = Math.hypot(n[0], n[1], n[2]) / 2
      area += w
      for (let k = 0; k < 3; k++) sum[k] += w * (a[k] + b[k] + c[k]) / 3
    }
    if (!(area > 0)) return null
    const centroid = { x: sum[0] / area, y: sum[1] / area, z: sum[2] / area }
    const seed = tangentSeed({ surfaceType: 'plane', centroid, normal: { x: normal[0], y: normal[1], z: normal[2] } }, centroid)
    const frame = planeFromSeed(seed)
    if (seed === undefined || frame === undefined) return null
    let reach = 0
    for (const f of feature.facets) {
      for (const v of facetCorners(model, f)) reach = Math.max(reach, Math.hypot(v[0] - centroid.x, v[1] - centroid.y, v[2] - centroid.z))
    }
    return { ok: true, featureIndex: flatIndex, label: feature.label, seed, frame, sizeHintMm: reach > 0 ? reach : 10 }
  }
  const owner = pick.kind === 'feature' ? model.features[pick.featureIndex] : undefined
  if (owner !== undefined && (owner.target.family === 'round' || owner.target.family === 'blend')) {
    return { ok: false, reason: 'curved', label: owner.label }
  }
  // A facet the recogniser left ungrouped (a pocket floor, a small flat): its own plane, the
  // origin where the ray met it.
  const [a, b, c] = facetCorners(model, facet)
  const n = cross(sub(b, a), sub(c, a))
  const len = Math.hypot(n[0], n[1], n[2])
  if (!(len > 1e-12)) return null
  const normal = { x: n[0] / len, y: n[1] / len, z: n[2] / len }
  const centroid = { x: (a[0] + b[0] + c[0]) / 3, y: (a[1] + b[1] + c[1]) / 3, z: (a[2] + b[2] + c[2]) / 3 }
  const seed = tangentSeed({ surfaceType: 'plane', centroid, normal }, centroid)
  const frame = planeFromSeed(seed)
  if (seed === undefined || frame === undefined) return null
  const reach = Math.max(...[a, b, c].map((v) => Math.hypot(v[0] - centroid.x, v[1] - centroid.y, v[2] - centroid.z)))
  return { ok: true, featureIndex: -1, label: owner?.label ?? null, seed, frame, sizeHintMm: Math.max(reach, 10) }
}
