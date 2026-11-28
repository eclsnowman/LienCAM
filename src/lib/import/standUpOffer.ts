// SPDX-License-Identifier: MIT OR Apache-2.0
/* WO-3348: offer to stand an imported part up - never automatic.
 *
 * Adapted from SolidCraft (upstream pin 29acaf8642e987f02679ead4c3bde7f57e4cb514,
 * MIT OR Apache-2.0; v0.21.0 #5655, v0.26.0 #7717): crates/engine/src/cmd/file.rs
 * `exporter_up` (which way up the exporting program draws, read from the STEP
 * header - see readStepExporterUp in stepAttributes.ts) and
 * crates/ui-egui/src/stand_up.rs `upright()` (downward flat area along -Z
 * versus +/-Y, thin box axis breaks a tie).
 *
 * The rule (WO-3348 outcomes 2 and 4): the part is never turned by itself.
 *  - exporter Y up and the shape lies on its side   -> offer (a button)
 *  - exporter Y up but the shape clearly stands on Z -> a note only
 *  - unknown exporter (and every STL) on its back    -> a note only
 *  - anything already up                             -> nothing
 * Pure: no store, no viewport. importGeometryFile.ts does the side effects.
 */

import * as THREE from 'three'
import type { StepExporterUp } from './stepAttributes'

type Vec3 = { x: number; y: number; z: number }

/** A face counts toward a bucket when its normal is within this of the axis. */
const NORMAL_TOLERANCE_DEG = 5
/** One axis "dominates" the other when its flat area beats it by this ratio;
 *  closer than that, the thinnest box axis says which way is up. */
const DOMINANCE_RATIO = 1.5
/** Triangle budget: a huge mesh is judged from its first this-many triangles
 *  (upstream caps the scan the same way) so import never stalls on it. */
const TRIANGLE_BUDGET = 400_000

/** Downward/sideways flat area of a part in its imported pose. */
export interface FlatAreaBuckets {
  /** Area of faces whose normal points down (-Z): what it rests on now. */
  downZ: number
  /** Area of faces facing -Y: the floor of a Y-up drawing. */
  downY: number
  /** Area of faces facing +Y. */
  upY: number
  /** World bounding box size. */
  size: Vec3
}

/** One flat-face cluster: triangles whose normals round to the same tenths. */
export interface FlatFaceCluster {
  /** Unit normal of the cluster's first triangle. */
  normal: Vec3
  area: number
}

/** The one flat-face scan: Settle's clusters and the stand-up buckets. */
export interface FlatFaceScan extends FlatAreaBuckets {
  /** The cluster with the largest area (what Settle rests the part on), or null. */
  largest: FlatFaceCluster | null
}

/**
 * WO-3348 outcome 5: the ONE flat-face scan behind Settle and the stand-up
 * offer. Walks a part's world triangles (the non-indexed flat array
 * CNCViewport.collectWorldPositions returns) once, clustering normals by
 * rounded tenths exactly as Settle always has (its largest cluster is the face
 * it rests on) while bucketing the downward flat area -Z / -Y / +Y the offer
 * reads. `maxTriangles` caps the walk (import passes the upstream budget so it
 * never stalls on a huge mesh; Settle reads every triangle, as before).
 */
export function scanFlatFaces(positions: ArrayLike<number>, maxTriangles = Infinity): FlatFaceScan {
  const cosTol = Math.cos((NORMAL_TOLERANCE_DEG * Math.PI) / 180)
  let downZ = 0, downY = 0, upY = 0
  const clusters = new Map<string, FlatFaceCluster>()
  const min = { x: Infinity, y: Infinity, z: Infinity }
  const max = { x: -Infinity, y: -Infinity, z: -Infinity }
  const triCount = Math.min(Math.floor(positions.length / 9), maxTriangles)
  for (let t = 0; t < triCount; t++) {
    const o = t * 9
    const ax = positions[o], ay = positions[o + 1], az = positions[o + 2]
    const bx = positions[o + 3], by = positions[o + 4], bz = positions[o + 5]
    const cx = positions[o + 6], cy = positions[o + 7], cz = positions[o + 8]
    min.x = Math.min(min.x, ax, bx, cx); max.x = Math.max(max.x, ax, bx, cx)
    min.y = Math.min(min.y, ay, by, cy); max.y = Math.max(max.y, ay, by, cy)
    min.z = Math.min(min.z, az, bz, cz); max.z = Math.max(max.z, az, bz, cz)
    const ux = bx - ax, uy = by - ay, uz = bz - az
    const vx = cx - ax, vy = cy - ay, vz = cz - az
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    // Vector3.length()/normalize() arithmetic, bit for bit, so a tie between
    // equal faces breaks the way Settle's old loop broke it.
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz)
    // A degenerate triangle adds no area to any face (Settle's old loop
    // summed its zero area into a "0,0,0" cluster, which could never win).
    if (len === 0) continue
    const area = len / 2
    const inv = 1 / len
    const n = { x: nx * inv, y: ny * inv, z: nz * inv }
    const key = `${Math.round(n.x * 10)},${Math.round(n.y * 10)},${Math.round(n.z * 10)}`
    const cluster = clusters.get(key)
    if (cluster) cluster.area += area
    else clusters.set(key, { normal: n, area })
    if (-n.z >= cosTol) downZ += area
    else if (-n.y >= cosTol) downY += area
    else if (n.y >= cosTol) upY += area
  }
  let largest: FlatFaceCluster | null = null
  clusters.forEach((c) => { if (c.area > (largest?.area ?? 0)) largest = c })
  const size = triCount > 0
    ? { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z }
    : { x: 0, y: 0, z: 0 }
  return { downZ, downY, upY, size, largest }
}

/** The stand-up buckets of a part's world triangles (the import-time read of
 *  scanFlatFaces, capped at the upstream triangle budget). */
export function flatAreaBuckets(positions: ArrayLike<number>): FlatAreaBuckets {
  const { downZ, downY, upY, size } = scanFlatFaces(positions, TRIANGLE_BUDGET)
  return { downZ, downY, upY, size }
}

/** Which way the SHAPE says is up: 'y' = it lies on its side/back. */
export function shapeUp(b: FlatAreaBuckets): 'y' | 'z' {
  const yArea = Math.max(b.downY, b.upY)
  if (yArea > b.downZ * DOMINANCE_RATIO) return 'y'
  if (b.downZ > yArea * DOMINANCE_RATIO) return 'z'
  // Close: the thin box axis is up.
  return b.size.y < b.size.z ? 'y' : 'z'
}

export type StandUpDecision =
  | { kind: 'none' }
  | { kind: 'note'; message: string }
  | {
      kind: 'offer'
      message: string
      /** The button's label. */
      buttonLabel: string
      /** Rotation about world X that puts the floor face down: +90 sends -Y to -Z. */
      rotateXDeg: 90 | -90
    }

/** Rotation about X that puts the larger Y-facing flat area down. */
function floorRotation(b: FlatAreaBuckets, exporterUp: StepExporterUp['up']): 90 | -90 {
  // A Y-up program's floor is -Y. Without a header, the bigger flat side is it.
  if (exporterUp === 'y') return 90
  return b.upY > b.downY ? -90 : 90
}

/**
 * Decide what (if anything) to say at import. `buckets` is null when the
 * shape could not be read (no mesh yet) - then nothing is said: the offer
 * needs the header and the shape to agree.
 */
export function decideStandUp(
  name: string,
  exporter: StepExporterUp,
  buckets: FlatAreaBuckets | null,
): StandUpDecision {
  if (!buckets) return { kind: 'none' }
  const shape = shapeUp(buckets)
  if (exporter.up === 'y') {
    if (shape === 'y') {
      return {
        kind: 'offer',
        message: `"${name}" came from a program that draws Y up (its file header says so), and it is lying on its side.`,
        buttonLabel: 'Stand it up (Y up -> Z up)',
        rotateXDeg: floorRotation(buckets, exporter.up),
      }
    }
    return {
      kind: 'note',
      message: `"${name}" came from a program that draws Y up (its file header says so), but it already stands on Z - left as imported.`,
    }
  }
  if (shape === 'y') {
    const deg = floorRotation(buckets, exporter.up)
    return {
      kind: 'note',
      message: `"${name}" looks like it lies on its back (Y up) - rotate it ${deg > 0 ? '+' : ''}${deg}° about X if it should stand.`,
    }
  }
  return { kind: 'none' }
}

/**
 * The pose that stands the part up: its current rotation turned `rotateXDeg`
 * about world X (around the part's own origin, as the rotate gizmo turns it),
 * then dropped so its lowest point rests on Z 0 - the same rest Settle and
 * drop-to-floor give. `positions` are the part's world triangles in its
 * CURRENT pose. Rotation is Euler XYZ degrees, the stored convention.
 */
export function standUpPose(
  positions: ArrayLike<number>,
  position: Vec3,
  rotation: Vec3,
  rotateXDeg: number,
): { position: Vec3; rotation: Vec3 } {
  const turn = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(rotateXDeg),
  )
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    THREE.MathUtils.degToRad(rotation.x),
    THREE.MathUtils.degToRad(rotation.y),
    THREE.MathUtils.degToRad(rotation.z),
  )).premultiply(turn).normalize()
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ')

  // world' = p + turn * (world - p): only Z matters for the drop.
  const v = new THREE.Vector3()
  let minZ = Infinity
  for (let i = 0; i + 2 < positions.length; i += 3) {
    v.set(positions[i] - position.x, positions[i + 1] - position.y, positions[i + 2] - position.z)
      .applyQuaternion(turn)
    if (v.z < minZ) minZ = v.z
  }
  const round = (n: number) => {
    const r = Math.round(n * 1e9) / 1e9
    return Object.is(r, -0) ? 0 : r
  }
  return {
    position: { x: position.x, y: position.y, z: Number.isFinite(minZ) ? round(-minZ) : position.z },
    rotation: {
      x: round(THREE.MathUtils.radToDeg(e.x)),
      y: round(THREE.MathUtils.radToDeg(e.y)),
      z: round(THREE.MathUtils.radToDeg(e.z)),
    },
  }
}
