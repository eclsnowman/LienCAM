// WO-3247: the Hole source adapter of a Feature Pattern (./featurePattern.ts).
//
// P1 replays ONE kind of seed: a single-point Hole on a planar face. Each
// member slot i is the seed's current recipe - its face, style and depth -
// cut again through the existing makeHole at the seed's point moved
// i * spacing along the pattern direction, under the virtual feature id
// patternInstanceId(patternId, i, seedFeatureId). makeHole's own trimmed-face
// and zero-cut protection stand: a member point outside the face, or one that
// removes nothing, refuses that member by number and the pattern publishes
// nothing. Nothing here skips a member or guesses a face.
//
// The support face: the seed names the face it was drilled on, as it was then.
// For every member that face is resolved again on the target as the earlier
// members left it - through a candidate RecordingElementMap seeded with that
// face's current binding in the live map and fed each member's delta through
// the existing applyFeatureDelta. Only a unique exact binding is used; a lost,
// split-ambiguous or geometric-fallback binding refuses ('lostSupportFace').
// The pattern direction must lie in that face's plane.
//
// Pure module: no React, no i18n.

import type { BodyHandle, ElementMapDelta, GeometrySnapshot, HoleRequest, HoleStyle, Vec3 } from '../../geom/geom-service'
import { RecordingElementMap } from '../documentHolder'
import type { ElementMap } from '../element-map'
import { applyFeatureDelta } from '../replay'
import { rotateAboutAxis } from '../../geom/worker/sweep-lineage'
import { patternInstanceId } from '../stable-id'
// Function declarations are hoisted, so this two-way import between the
// dispatcher and its adapter is safe whichever module loads first.
import { composeElementMapDeltas, type FeaturePatternDistribution, type CircularPatternDistribution, type FeaturePatternRefusalKind, type FeaturePatternSourceArgs, type FeaturePatternSourceResult } from './featurePattern'

/** The parts of a Hole a pattern replays. */
export interface HolePatternSeed {
  faceId: string
  point: Vec3
  style: HoleStyle
  depth: HoleRequest['depth']
  /** the seed's stored drill-face normal, used only when the map holds no
   *  snapshot of the support face */
  normal?: Vec3
}

/** |dot(direction, face normal)| above this means the row leaves the face's plane. */
export const HOLE_PATTERN_PLANE_TOLERANCE = 1e-9

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function readVec3(v: unknown): Vec3 | undefined {
  if (!isRecord(v)) return undefined
  const { x, y, z } = v
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' &&
    Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
    ? { x, y, z }
    : undefined
}

/** The seed as a pattern reads it, or why it cannot be one: a Hole placed at
 *  ONE point (a hole made as a linear/circular placement already is a
 *  pattern of its own) with a face, a style and a depth. */
export function readHolePatternSeed(payload: Record<string, unknown>): { ok: true; seed: HolePatternSeed } | { ok: false; detail: string } {
  if (payload.opType !== 'hole') return { ok: false, detail: `a ${String(payload.opType)} feature` }
  const placement = payload.placement
  if (placement !== undefined && (!isRecord(placement) || placement.kind !== 'single')) {
    return { ok: false, detail: 'a hole placed as a row or circle' }
  }
  const points = payload.points
  if (!Array.isArray(points) || points.length !== 1) return { ok: false, detail: 'a hole with more than one point' }
  const point = readVec3(points[0])
  if (point === undefined || typeof payload.faceId !== 'string' || payload.faceId.length === 0) {
    return { ok: false, detail: 'a hole without a face or point' }
  }
  const style = payload.style
  const depth = payload.depth
  if (!isRecord(style) || typeof style.kind !== 'string' || typeof style.diameter !== 'number') {
    return { ok: false, detail: 'a hole without a style' }
  }
  if (!isRecord(depth) || (depth.kind !== 'throughAll' && !(depth.kind === 'blind' && typeof depth.distance === 'number'))) {
    return { ok: false, detail: 'a hole without a depth' }
  }
  const normal = readVec3(payload.normal)
  return {
    ok: true,
    seed: {
      faceId: payload.faceId,
      point,
      style: style as unknown as HoleStyle,
      depth: depth as unknown as HoleRequest['depth'],
      ...(normal === undefined ? {} : { normal }),
    },
  }
}

/** Member `slot`'s point: the seed point moved slot * spacing along `unit`. */
export function holePatternMemberPoint(seedPoint: Vec3, unit: Vec3, spacingMm: number, slot: number): Vec3 {
  const d = slot * spacingMm
  return { x: seedPoint.x + unit.x * d, y: seedPoint.y + unit.y * d, z: seedPoint.z + unit.z * d }
}

/** Same Rodrigues transform as the body circular pattern. Only the feature
 * distribution converts total extent to a step; bodyPattern keeps stepDeg. */
export function circularHolePatternMemberPoint(seedPoint: Vec3, d: CircularPatternDistribution, slot: number): Vec3 {
  const step = d.extent === 'fullCircle' ? Math.sign(d.angleDeg) * 360 / d.count : d.angleDeg / (d.count - 1)
  const { origin: o, direction: v } = d.axis
  const [x, y, z] = rotateAboutAxis([seedPoint.x, seedPoint.y, seedPoint.z], [o.x, o.y, o.z], [v.x, v.y, v.z], step * slot * Math.PI / 180)
  return { x, y, z }
}

export function featurePatternMemberPoint(seedPoint: Vec3, d: FeaturePatternDistribution, slot: number): Vec3 {
  return d.kind === 'circular' ? circularHolePatternMemberPoint(seedPoint, d, slot)
    : holePatternMemberPoint(seedPoint, unit(d.direction)!, d.spacingMm, slot)
}

/** makeHole's own refusal, sorted into the pattern's reasons by what the
 *  kernel said; anything else is a kernel failure, its words kept. */
function holeFailureKind(reason: string): FeaturePatternRefusalKind {
  if (/OUTSIDE its trimmed boundary|does not lie on face/.test(reason)) return 'pointOutsideTrim'
  if (/removed no material/.test(reason)) return 'noNewMaterial'
  if (/does not exist on this body/.test(reason)) return 'lostSupportFace'
  return 'kernelFailure'
}

function unit(v: Vec3): Vec3 | undefined {
  const len = Math.hypot(v.x, v.y, v.z)
  return len > 1e-12 && Number.isFinite(len) ? { x: v.x / len, y: v.y / len, z: v.z / len } : undefined
}

/** The support face's ONE current id in `map`, or undefined. */
function uniqueBinding(map: ElementMap, faceId: string): string | undefined {
  const r = map.resolve(faceId, 'single-face')
  return r.status === 'exact' && r.boundTo.length === 1 ? r.boundTo[0] : undefined
}

/** Cut every member slot on the target, one after another. */
export async function replayHolePattern(args: FeaturePatternSourceArgs<FeaturePatternDistribution>): Promise<FeaturePatternSourceResult> {
  const { patternId, seedFeatureId, seedPayload, target, distribution, slots, map, client, isCancelled } = args
  const read = readHolePatternSeed(seedPayload)
  if (!read.ok) return { ok: false, kind: 'badSourceKind', detail: read.detail }
  const seed = read.seed
  const dir = unit(distribution.kind === 'linear' ? distribution.direction : distribution.axis.direction)
  if (dir === undefined) return { ok: false, kind: 'zeroDirection' }
  if (slots.length === 0) return { ok: false, kind: 'noActiveMember' }

  // The support face where the pattern finds it: the seed's face as the live
  // map binds it now, on the target that contains the seed.
  const startFace = uniqueBinding(map, seed.faceId)
  if (startFace === undefined) return { ok: false, kind: 'lostSupportFace', member: slots[0] }
  const candidate = new RecordingElementMap()
  const startSnap = map.snapshotOf(startFace)
  applyFeatureDelta(candidate, {
    featureId: patternId,
    modified: {},
    generated: [startFace],
    deleted: [],
    ...(startSnap === undefined ? {} : { geometry: { [startFace]: startSnap } }),
  })
  const seedHistory = candidate.deltaHistory().length

  const owned: BodyHandle[] = []
  let current = target
  let published: BodyHandle | undefined
  try {
    for (const slot of slots) {
      if (isCancelled?.() === true) return { ok: false, kind: 'cancelled', member: slot }
      const face = uniqueBinding(candidate, startFace)
      if (face === undefined) return { ok: false, kind: 'lostSupportFace', member: slot }
      const snap: GeometrySnapshot | undefined = candidate.snapshotOf(face)
      if (snap !== undefined && snap.surfaceType !== 'plane') {
        return { ok: false, kind: 'badSourceKind', member: slot, detail: 'a hole on a curved face' }
      }
      const normal = unit(snap?.normal ?? seed.normal ?? { x: 0, y: 0, z: 0 })
      if (normal === undefined) return { ok: false, kind: 'lostSupportFace', member: slot }
      if (distribution.kind === 'linear') {
        if (Math.abs(dir.x * normal.x + dir.y * normal.y + dir.z * normal.z) > HOLE_PATTERN_PLANE_TOLERANCE) {
          return { ok: false, kind: 'outOfPlaneDirection', member: slot }
        }
      } else {
        // Parallel or antiparallel axes preserve the host plane, even when
        // the axis origin is above it. Oblique axes never cut a partial run.
        const cross = Math.hypot(dir.y * normal.z - dir.z * normal.y, dir.z * normal.x - dir.x * normal.z, dir.x * normal.y - dir.y * normal.x)
        if (cross > HOLE_PATTERN_PLANE_TOLERANCE) return { ok: false, kind: 'badSourceKind', member: slot, detail: 'circularAxis' }
      }
      const r = await client.makeHole({
        featureId: patternInstanceId(patternId, slot, seedFeatureId),
        body: current,
        face,
        points: [featurePatternMemberPoint(seed.point, distribution, slot)],
        style: seed.style,
        depth: seed.depth,
      })
      if (r.body !== undefined) owned.push(r.body)
      if (!r.ok || r.body === undefined || r.elementMap === undefined) {
        const reason = r.diagnostics.find((d) => typeof d.params?.reason === 'string')?.params?.reason
        const detail = typeof reason === 'string' ? reason : r.diagnostics.map((d) => d.code).join(', ')
        return { ok: false, kind: holeFailureKind(detail), member: slot, detail }
      }
      applyFeatureDelta(candidate, r.elementMap)
      current = r.body
    }
    if (isCancelled?.() === true) return { ok: false, kind: 'cancelled', member: slots[slots.length - 1] }
    const memberDeltas: ElementMapDelta[] = candidate.deltaHistory().slice(seedHistory)
    published = current
    return { ok: true, body: current, elementMap: composeElementMapDeltas(patternId, memberDeltas) }
  } finally {
    for (const handle of owned) {
      if (handle !== published) await client.dispose(handle).catch(() => undefined)
    }
  }
}
