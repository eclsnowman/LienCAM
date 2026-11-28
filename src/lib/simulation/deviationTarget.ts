import { BufferGeometry, Float32BufferAttribute, DoubleSide, Ray, Vector3 } from 'three'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'
import { MeshBVH } from 'three-mesh-bvh'
import type { ImportedGeometry, Project } from '../../types'
import { LEGACY_MODEL_ITEM_ID } from '../../doc/documentHolder'
import { effectiveStockIdForCompute } from '../../store/stockAssignment'
import { partWorldTransform, partWorldTransformAsSetupHoldsIt } from '../../store/partTransform'
import type { SecondSideTurn } from '../cam/flipSetup'
import { resolveModelReferenceFrame } from '../cam/modelReferenceFrame'
import { frameRef, mapPoint, pointMm, rigidMapFromPose, type FrameRef } from '../geometry/coordinateFrames'
import { loadCachedSTL } from '../stlCache'
import { computeStepSha256, loadCachedStep, loadCachedStepDisplay, STEP_DISPLAY_CONTRACT_VERSION } from '../stepCache'
import { loadCachedModelBodyDisplay } from '../modelBodyDisplayCache'
import type { TargetSurface } from './deviationComparison'

/** Same centering convention as CNCViewport.addSTL. Import/cache coordinates
 * are already mm; STEP importer converts source units before caching display. */
export function centerStlForDeviation(mesh: BufferGeometry): void {
  mesh.computeBoundingBox()
  const box = mesh.boundingBox!
  mesh.translate(-(box.min.x + box.max.x) / 2, -(box.min.y + box.max.y) / 2, -box.min.z)
}
/** WO-3196: `turn` is the setup's - a second side compares against the part
 *  turned inside its block, the part its 3D toolpaths were computed on. */
export function placeDeviationMesh(mesh: BufferGeometry, geo: ImportedGeometry, project: Project, world: FrameRef<'world'>,
  turn: SecondSideTurn | null = null): void {
  const pose = partWorldTransformAsSetupHoldsIt(geo.format === 'model' && geo.modelBody
    ? resolveModelReferenceFrame(project.modelItemPlacements ?? [], geo.modelItemId ?? LEGACY_MODEL_ITEM_ID, geo.modelBody.ref.bodyId)
    : partWorldTransform(geo, project.stocks ?? []), turn)
  const native = frameRef({ kind: 'geometry-native', projectEpoch: world.projectEpoch,
    entityId: geo.id, revision: JSON.stringify([geo.modelBody?.ref, pose]) })
  const map = rigidMapFromPose(native, world, pose)
  const positions = mesh.getAttribute('position')
  for (let i = 0; i < positions.count; i++) {
    const p = mapPoint(map, pointMm(native, { x: positions.getX(i), y: positions.getY(i), z: positions.getZ(i) })).value
    positions.setXYZ(i, p.x, p.y, p.z)
  }
}
/** WO-3345: an edge is a chord of a curve only up to this turn; sharper is a
 * modelled edge (box rim, chamfer), whose faces are the part exactly. */
const SMOOTH_TURN_MAX_RAD = Math.PI / 6

/** WO-3345 (method after the SolidCraft ivisaf CAM fork, MIT, crates/cam/src/sim.rs
 * `deviations_within`: "fine columns no longer read a chord inside a curve as a
 * gouge"; adapted, not copied). How far each triangle may stand off the true
 * surface it approximates, estimated from the mesh alone. Across an edge where
 * the surface turns by a small angle, the curvature is the turn over the
 * centroid spacing and a face of height h across it is off by curvature*h^2/8.
 * Only the narrower side (within 2x) takes it: a floor beside a fillet's first
 * strip is flat, the strip is the chord. Planar regions and modelled edges
 * stay 0, so floors and walls compare as before. A chord lies inside a convex
 * curve and outside a concave one, so the allowance is one-sided: `out` is on
 * the side the face normal points, `in` behind it. A lone gentle crease between
 * two large faces would read as a coarse curve; capped at twice the median of
 * the curved faces so one crease cannot widen the whole part. */
export function chordAllowances(mesh: BufferGeometry): { readonly out: Float32Array; readonly in: Float32Array } {
  const position = mesh.getAttribute('position'), index = mesh.index
  const count = Math.floor((index ? index.count : position.count) / 3)
  const corner = (k: number) => index ? index.getX(k) : k
  const ids = new Int32Array(count * 3), weld = new Map<string, number>()
  for (let k = 0; k < count * 3; k++) {
    const v = corner(k)
    const key = `${Math.round(position.getX(v) * 1000)},${Math.round(position.getY(v) * 1000)},${Math.round(position.getZ(v) * 1000)}`
    let id = weld.get(key)
    if (id === undefined) { id = weld.size; weld.set(key, id) }
    ids[k] = id
  }
  const normals = new Float64Array(count * 3), heights = new Float64Array(count * 3), centroids = new Float64Array(count * 3)
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), ab = new Vector3(), ac = new Vector3()
  for (let t = 0; t < count; t++) {
    a.fromBufferAttribute(position, corner(3 * t)); b.fromBufferAttribute(position, corner(3 * t + 1)); c.fromBufferAttribute(position, corner(3 * t + 2))
    const n = ab.subVectors(b, a).cross(ac.subVectors(c, a)), twiceArea = n.length()
    if (!(twiceArea > 1e-12)) continue
    n.divideScalar(twiceArea)
    normals[3 * t] = n.x; normals[3 * t + 1] = n.y; normals[3 * t + 2] = n.z
    centroids[3 * t] = (a.x + b.x + c.x) / 3; centroids[3 * t + 1] = (a.y + b.y + c.y) / 3; centroids[3 * t + 2] = (a.z + b.z + c.z) / 3
    // Height of the face across edge e (from corner e to corner e+1).
    heights[3 * t] = twiceArea / a.distanceTo(b); heights[3 * t + 1] = twiceArea / b.distanceTo(c); heights[3 * t + 2] = twiceArea / c.distanceTo(a)
  }
  const edges = new Map<number, number>(), nIds = weld.size
  const out = new Float32Array(count), inside = new Float32Array(count)
  // Convex across t's edge when the neighbour falls behind t's plane: the true
  // surface then bulges out of both faces, on their normals' side.
  const convex = (t: number, u: number) => (centroids[3 * u] - centroids[3 * t]) * normals[3 * t] +
    (centroids[3 * u + 1] - centroids[3 * t + 1]) * normals[3 * t + 1] + (centroids[3 * u + 2] - centroids[3 * t + 2]) * normals[3 * t + 2] < 0
  for (let t = 0; t < count; t++) for (let e = 0; e < 3; e++) {
    if (!(heights[3 * t + e] > 0)) continue
    const p = ids[3 * t + e], q = ids[3 * t + (e + 1) % 3]
    if (p === q) continue
    const key = Math.min(p, q) * nIds + Math.max(p, q), other = edges.get(key)
    if (other === undefined) { edges.set(key, 3 * t + e); continue }
    edges.set(key, -1) // a third face makes the edge non-manifold: no estimate
    if (other < 0) continue
    const u = Math.floor(other / 3)
    const cos = normals[3 * t] * normals[3 * u] + normals[3 * t + 1] * normals[3 * u + 1] + normals[3 * t + 2] * normals[3 * u + 2]
    const turn = Math.acos(Math.max(-1, Math.min(1, cos)))
    if (!(turn > 1e-4 && turn <= SMOOTH_TURN_MAX_RAD)) continue
    const ht = heights[3 * t + e], hu = heights[other], narrow = Math.min(ht, hu)
    const curvature = turn / ((ht + hu) / 3)
    const side = convex(t, u) ? out : inside
    if (ht <= 2 * narrow) side[t] += curvature * ht * ht / 8
    if (hu <= 2 * narrow) side[u] += curvature * hu * hu / 8
  }
  const curved = [...out, ...inside].filter(v => v > 0).sort((x, y) => x - y)
  if (curved.length) {
    const cap = 2 * curved[Math.floor(curved.length / 2)]
    for (let t = 0; t < count; t++) { out[t] = Math.min(out[t], cap); inside[t] = Math.min(inside[t], cap) }
  }
  return { out, in: inside }
}

export function triangleTarget(meshes: readonly BufferGeometry[], frame: FrameRef<'world'>): TargetSurface & { dispose(): void; estimatedBytes: number } {
  const trees = meshes.map(mesh => {
    mesh.computeBoundingBox()
    return { tree: new MeshBVH(mesh, { indirect: true }), top: mesh.boundingBox!.max.z,
      bottom: mesh.boundingBox!.min.z, chord: chordAllowances(mesh) }
  })
  const normal = new Vector3()
  const ray = new Ray(new Vector3(), new Vector3(0, 0, -1))
  const sampleAt = (x: number, y: number) => {
    let top: number | null = null, aboveMm = 0, belowMm = 0
    for (const { tree, top: z, bottom, chord } of trees) {
      ray.origin.set(x, y, z + 1)
      const hit = tree.raycastFirst(ray, DoubleSide, 0, z - bottom + 2)
      if (!hit || (top !== null && hit.point.z <= top)) continue
      top = hit.point.z
      const face = hit.faceIndex ?? -1, out = chord.out[face] ?? 0, inside = chord.in[face] ?? 0
      // The face's own normal says which of its sides is up; a vertical one takes both.
      const up = hit.face ? normal.copy(hit.face.normal).z : 0
      aboveMm = up > 0 ? out : up < 0 ? inside : Math.max(out, inside)
      belowMm = up > 0 ? inside : up < 0 ? out : Math.max(out, inside)
    }
    return top === null ? null : { z: top, aboveMm, belowMm }
  }
  return {
    frame, estimatedBytes: meshes.reduce((sum, mesh) => sum + mesh.getAttribute('position').array.byteLength * 3, 0)
      + trees.reduce((sum, { chord }) => sum + chord.out.byteLength * 2, 0),
    chordToleranceMm: trees.reduce((max, { chord }) => [chord.out, chord.in].reduce((m, side) => side.reduce((k, v) => Math.max(k, v), m), max), 0),
    topAt(x, y) { return sampleAt(x, y)?.z ?? null },
    sampleAt,
    dispose() { for (const mesh of meshes) mesh.dispose() },
  }
}

const TWO_D_FORMATS: ReadonlySet<ImportedGeometry['format']> = new Set(['svg', 'dxf', 'sketch'])

/** Load actual intended geometry, never bounding-box substitute solids. A
 * missing member prevents comparison: ignoring it would invent empty space.
 * Nest placements / planar-only geometry need another representation. */
export async function loadDeviationTarget(project: Project, stockId: string, world: FrameRef<'world'>, signal: AbortSignal,
  partTurn: (geo: ImportedGeometry) => SecondSideTurn | null = () => null) {
  const all = project.geometry.filter(geo => !geo.workholding &&
    effectiveStockIdForCompute(geo, project.nests ?? [], project.stocks ?? []) === stockId)
  if (!all.length) throw new Error('No intended solid geometry belongs to this stock.')
  // WO-3096: a drawing (SVG/DXF/sketch) beside the part's solid is the 2D
  // source of its toolpaths, not a missing surface: compare against the
  // solids. The fixture plate (example 01) has its SVG and its STL on one
  // stock and failed on the SVG. With no solid at all, nothing is skipped.
  const solids = all.filter(geo => !TWO_D_FORMATS.has(geo.format))
  // Simulate audit (rule 11): a stock with only a drawing on it has no 3D shape to compare with.
  // It refused with "Intended solid 'toe-clamps' has no current triangle surface"; it now says so
  // in plain words and what would work.
  if (!solids.length && !all.some(geo => geo.ownerNestId)) throw new Error(`'${all[0].name}' is a flat drawing, so there is no 3D shape to compare with. Deviation needs a STEP, STL or Design part on this stock.`)
  const members = solids.length ? solids : all
  const meshes: BufferGeometry[] = []
  let triangles = 0
  try {
    for (const geo of members) {
      signal.throwIfAborted()
      if (geo.ownerNestId) throw new Error('Nested intended geometry comparison is not available yet.')
      let mesh: BufferGeometry
      if (geo.format === 'stl') {
        const buffer = await loadCachedSTL(geo.id)
        signal.throwIfAborted()
        if (!buffer || buffer.byteLength > 32 * 1024 * 1024) throw new Error(`Intended mesh '${geo.name}' is missing or exceeds 32 MiB.`)
        mesh = new STLLoader().parse(buffer)
        centerStlForDeviation(mesh)
      } else {
        let display: { positions: ArrayLike<number>; indices: ArrayLike<number> } | undefined
        if (geo.format === 'model' && geo.modelBody) {
          display = geo.modelBody.display ?? (await loadCachedModelBodyDisplay({ projectId: project.id,
            geometryId: geo.id, bodyId: geo.modelBody.ref.bodyId, version: geo.modelBody.ref.version })) ?? undefined
        } else if (geo.format === 'step') {
          const [raw, cached] = await Promise.all([loadCachedStep(geo.id), loadCachedStepDisplay(geo.id)])
          if (raw && cached?.displayContractVersion === STEP_DISPLAY_CONTRACT_VERSION &&
              cached.sourceSha256 === await computeStepSha256(raw)) display = cached.payload.mesh
        }
        signal.throwIfAborted()
        if (!display) throw new Error(`Intended solid '${geo.name}' has no current triangle surface.`)
        if (display.positions.length > 900_000 || display.indices.length > 300_000) throw new Error('Intended surface exceeds 100,000 triangles.')
        mesh = new BufferGeometry()
        mesh.setAttribute('position', new Float32BufferAttribute(Array.from(display.positions), 3))
        mesh.setIndex(Array.from(display.indices))
      }
      meshes.push(mesh)
      triangles += (mesh.index?.count ?? mesh.getAttribute('position').count) / 3
      if (triangles > 100_000) throw new Error('Intended surface exceeds 100,000 triangles.')
      placeDeviationMesh(mesh, geo, project, world, partTurn(geo))
      await new Promise<void>(resolve => setTimeout(resolve, 0))
    }
    signal.throwIfAborted()
    return triangleTarget(meshes, world)
  } catch (error) { for (const mesh of meshes) mesh.dispose(); throw error }
}
