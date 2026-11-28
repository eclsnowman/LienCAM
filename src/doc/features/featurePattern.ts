// WO-3247: the Feature Pattern feature (Model > Create > Feature pattern). ONE
// payload shape and ONE replay step, shared by the live Model screen executor
// (SolidsWorkbenchPage makeReplayExecutor) and the background replay
// (lib/cam/headlessFeatureReplay runHeadlessFeature), so a reopened project's
// Regen All rebuilds exactly the members the operator patterned.
//
// A pattern replays its seed feature's CURRENT recipe again at each member
// slot. Slot 0 is the seed itself and is never replayed; slots 1..count-1 are
// the members, each built through the seed kind's own kernel op under a
// virtual feature id `patternInstanceId(patternId, slot, seedFeatureId)` - so a
// member keeps its face ids through a spacing edit and a suppressed member
// keeps its slot (and the others theirs). Editing the seed (a Hole's diameter
// or depth) dirties the pattern, which consumes it, and every member follows.
//
// What the pattern consumes: its explicit target body (the live body that
// contains the seed - the seed itself or a body built from it), which it
// REPLACES, and the seed feature, whose recipe it reads (a dependency, never a
// replacement target - ./bodyDependencies.ts).
//
// Source adapters: a single-point Hole on a planar face (./holePattern.ts),
// or a blind planar Extrude Remove (./extrudePattern.ts). Other seeds refuse; nothing is
// substituted (no body copy, no mesh).
//
// The members are cut one after another on the evolving target. Each member's
// support face is resolved through the element map as it stands after the
// members before it (a candidate RecordingElementMap fed through the existing
// applyFeatureDelta); the kernel's per-member deltas are composed into ONE
// delta, and ONE final body is published. Every intermediate handle is
// disposed; a failure or cancellation at member k publishes nothing and names
// member k and the reason.
//
// No React. Refusal kinds keep the caller's diagnostics; the shared cut
// labels extend those words for both live and background replay.

import type { GeomClient } from '../../geom'
import type { BodyHandle, ElementMapDelta, GeometrySnapshot, OpResult, Vec3 } from '../../geom/geom-service'
import type { DagNodeSnapshot, FeatureDag } from '../dag'
import type { ElementMap } from '../element-map'
import { replayHolePattern } from './holePattern'
import { replayExtrudePattern, type ExtrudePatternRecipe } from './extrudePattern'
import { textFor } from '../../i18n'
const cutText = textFor('feature-pattern-cut.wo3248')
const circularText = textFor('feature-pattern-circular.wo3249')

export const FEATURE_PATTERN_OP_TYPE = 'featurePattern'

/** A straight row: `count` slots (the seed is slot 0) `spacingMm` apart along
 *  `direction`, a model-space vector (normalized at replay). */
export interface LinearPatternDistribution {
  kind: 'linear'
  direction: Vec3
  spacingMm: number
  count: number
}

/** Count includes the seed. Full circles use the sign of angleDeg only;
 * arcs include both endpoints. The axis is a fixed model-space vector. */
export interface CircularPatternDistribution {
  kind: 'circular'
  axis: { origin: Vec3; direction: Vec3 }
  count: number
  angleDeg: number
  extent: 'fullCircle' | 'arc'
}

export type FeaturePatternDistribution = LinearPatternDistribution | CircularPatternDistribution

export interface FeaturePatternPayloadV1<D extends FeaturePatternDistribution = FeaturePatternDistribution> {
  opType: 'featurePattern'
  version: 1
  seedFeatureId: string
  targetBodyId: string
  distribution: D
  /** Sorted, unique, positive slot numbers. Slots at or above `count` stay
   *  stored (dormant) so growing the count back brings them back suppressed. */
  suppressedSlots: number[]
  name: string
}

/** Why a pattern was not built. Validation kinds are about the payload; the
 *  structure kinds about the history; member kinds name the member slot. */
export type FeaturePatternRefusalKind =
  | 'malformed'
  | 'zeroDirection'
  | 'badCount'
  | 'badSpacing'
  | 'badSuppressedSlots'
  | 'noActiveMember'
  | 'badSourceKind'
  | 'suppressedSource'
  | 'nonDescendantTarget'
  | 'cycle'
  | 'targetNotLive'
  | 'outOfPlaneDirection'
  | 'lostSupportFace'
  | 'pointOutsideTrim'
  | 'noNewMaterial'
  | 'kernelFailure'
  | 'cancelled'

export interface FeaturePatternRefusal {
  kind: FeaturePatternRefusalKind
  nodeId: string
  seedFeatureId?: string
  targetBodyId?: string
  /** the member slot (1..count-1) the refusal is about */
  member?: number
  /** the kernel's own reason, or what was wrong with the seed */
  detail?: string
}

/** The payload validation kinds, in the order they are checked. */
export type FeaturePatternPayloadProblem = Extract<
  FeaturePatternRefusalKind,
  'malformed' | 'zeroDirection' | 'badCount' | 'badSpacing' | 'badSuppressedSlots' | 'noActiveMember'
>

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v.length > 0
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function readVec3(v: unknown): Vec3 | undefined {
  if (!isRecord(v)) return undefined
  const { x, y, z } = v
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' &&
    Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)
    ? { x, y, z }
    : undefined
}

/** A direction's unit vector, or undefined when it has no length. */
export function unitDirection(direction: Vec3): Vec3 | undefined {
  const len = Math.hypot(direction.x, direction.y, direction.z)
  if (!(len > 1e-12) || !Number.isFinite(len)) return undefined
  return { x: direction.x / len, y: direction.y / len, z: direction.z / len }
}

/** Suppressed slots are sorted unique positive integers. Slot 0 (the seed),
 *  fractions, NaN and duplicates are refused, never repaired silently. */
export function suppressedSlotsProblem(slots: unknown): boolean {
  if (!Array.isArray(slots)) return true
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i]
    if (typeof s !== 'number' || !Number.isInteger(s) || s < 1) return true
    if (i > 0 && !(s > (slots[i - 1] as number))) return true
  }
  return false
}

/** The member slots that are cut: 1..count-1 minus the suppressed ones. */
export function activePatternSlots(count: number, suppressedSlots: readonly number[]): number[] {
  const off = new Set(suppressedSlots)
  const out: number[] = []
  for (let slot = 1; slot < count; slot++) if (!off.has(slot)) out.push(slot)
  return out
}

/** Check the payload. `problem` is the first thing wrong, in a fixed order. */
export function validateFeaturePatternPayload(
  payload: Record<string, unknown>,
): { ok: true; value: FeaturePatternPayloadV1 } | { ok: false; problem: FeaturePatternPayloadProblem } {
  if (payload.opType !== FEATURE_PATTERN_OP_TYPE || payload.version !== 1) return { ok: false, problem: 'malformed' }
  if (!nonEmpty(payload.seedFeatureId) || !nonEmpty(payload.targetBodyId) || typeof payload.name !== 'string') {
    return { ok: false, problem: 'malformed' }
  }
  const d = payload.distribution
  if (!isRecord(d) || (d.kind !== 'linear' && d.kind !== 'circular')) return { ok: false, problem: 'malformed' }
  let distribution: FeaturePatternDistribution
  if (d.kind === 'linear') {
    const direction = readVec3(d.direction)
    if (direction === undefined) return { ok: false, problem: 'malformed' }
    if (unitDirection(direction) === undefined) return { ok: false, problem: 'zeroDirection' }
    if (typeof d.spacingMm !== 'number' || !Number.isFinite(d.spacingMm) || !(d.spacingMm > 0)) return { ok: false, problem: 'badSpacing' }
    distribution = { kind: 'linear', direction, spacingMm: d.spacingMm, count: d.count as number }
  } else {
    if (!isRecord(d.axis)) return { ok: false, problem: 'malformed' }
    const origin = readVec3(d.axis.origin)
    const direction = readVec3(d.axis.direction)
    if (origin === undefined || direction === undefined) return { ok: false, problem: 'malformed' }
    if (unitDirection(direction) === undefined) return { ok: false, problem: 'zeroDirection' }
    if ((d.extent !== 'fullCircle' && d.extent !== 'arc') || typeof d.angleDeg !== 'number' ||
      !Number.isFinite(d.angleDeg) || d.angleDeg === 0) {
      return { ok: false, problem: 'malformed' }
    }
    distribution = { kind: 'circular', axis: { origin, direction }, angleDeg: d.angleDeg, extent: d.extent, count: d.count as number }
  }
  if (typeof d.count !== 'number' || !Number.isInteger(d.count) || d.count < 2) return { ok: false, problem: 'badCount' }
  if (suppressedSlotsProblem(payload.suppressedSlots)) return { ok: false, problem: 'badSuppressedSlots' }
  const suppressedSlots = [...(payload.suppressedSlots as number[])]
  if (activePatternSlots(d.count, suppressedSlots).length === 0) return { ok: false, problem: 'noActiveMember' }
  return {
    ok: true,
    value: {
      opType: FEATURE_PATTERN_OP_TYPE,
      version: 1,
      seedFeatureId: payload.seedFeatureId,
      targetBodyId: payload.targetBodyId,
      distribution,
      suppressedSlots,
      name: payload.name,
    },
  }
}

/** The payload, or undefined when it does not validate. */
export function parseFeaturePatternPayload(payload: Record<string, unknown>): FeaturePatternPayloadV1 | undefined {
  const v = validateFeaturePatternPayload(payload)
  return v.ok ? v.value : undefined
}

/** True for any payload that claims to be a feature pattern (valid or not). */
export function isFeaturePatternPayload(payload: Record<string, unknown>): boolean {
  return payload.opType === FEATURE_PATTERN_OP_TYPE
}

/** A new linear pattern payload. */
export function linearFeaturePatternPayload(args: {
  seedFeatureId: string
  targetBodyId: string
  direction: Vec3
  spacingMm: number
  count: number
  suppressedSlots?: readonly number[]
  name: string
}): FeaturePatternPayloadV1<LinearPatternDistribution> {
  return {
    opType: FEATURE_PATTERN_OP_TYPE,
    version: 1,
    seedFeatureId: args.seedFeatureId,
    targetBodyId: args.targetBodyId,
    distribution: { kind: 'linear', direction: { ...args.direction }, spacingMm: args.spacingMm, count: args.count },
    suppressedSlots: [...(args.suppressedSlots ?? [])],
    name: args.name,
  }
}

/** A circular pattern uses the same feature, member slots and history. */
export function circularFeaturePatternPayload(args: {
  seedFeatureId: string
  targetBodyId: string
  axis: CircularPatternDistribution['axis']
  count: number
  angleDeg: number
  extent: CircularPatternDistribution['extent']
  suppressedSlots?: readonly number[]
  name: string
}): FeaturePatternPayloadV1<CircularPatternDistribution> {
  return {
    opType: FEATURE_PATTERN_OP_TYPE, version: 1,
    seedFeatureId: args.seedFeatureId, targetBodyId: args.targetBodyId,
    distribution: { kind: 'circular', axis: { origin: { ...args.axis.origin }, direction: { ...args.axis.direction } }, count: args.count, angleDeg: args.angleDeg, extent: args.extent },
    suppressedSlots: [...(args.suppressedSlots ?? [])], name: args.name,
  }
}

/** The node's dependencies: the target body it replaces and the seed whose
 *  recipe it reads (once each - the seed may itself be the target). */
export function featurePatternConsumes(payload: Pick<FeaturePatternPayloadV1, 'seedFeatureId' | 'targetBodyId'>): string[] {
  return [...new Set([payload.targetBodyId, payload.seedFeatureId])]
}

/** The seed kinds a pattern can replay, by the seed's opType. */
export const FEATURE_PATTERN_SOURCE_KINDS: readonly string[] = Object.freeze(['hole', 'extrude'])

/** Every node `id` is built from (its consumes closure, itself excluded). */
function upstreamOf(dag: Pick<FeatureDag, 'getNode'>, id: string): Set<string> {
  const seen = new Set<string>()
  const pending = [...(dag.getNode(id)?.consumes ?? [])]
  while (pending.length > 0) {
    const next = pending.pop()!
    if (seen.has(next)) continue
    seen.add(next)
    pending.push(...(dag.getNode(next)?.consumes ?? []))
  }
  return seen
}

/** The history checks every route runs before any kernel work: the seed is a
 *  live feature of a kind a pattern can replay, the target contains it, and
 *  neither is the pattern itself or built from its result. */
export function featurePatternStructureRefusal(
  dag: Pick<FeatureDag, 'getNode' | 'has' | 'isEffectivelySuppressed' | 'transitiveConsumersOf'>,
  nodeId: string,
  payload: Pick<FeaturePatternPayloadV1, 'seedFeatureId' | 'targetBodyId'>,
): FeaturePatternRefusal | undefined {
  const { seedFeatureId, targetBodyId } = payload
  const base = { nodeId, seedFeatureId, targetBodyId }
  const downstream = dag.has(nodeId) ? new Set(dag.transitiveConsumersOf(nodeId)) : new Set<string>()
  if (seedFeatureId === nodeId || targetBodyId === nodeId || downstream.has(seedFeatureId) || downstream.has(targetBodyId)) {
    return { kind: 'cycle', ...base }
  }
  const seed = dag.getNode(seedFeatureId)
  if (seed === undefined || seed.kind !== 'feature' || !FEATURE_PATTERN_SOURCE_KINDS.includes(String(seed.payload.opType))) {
    return { kind: 'badSourceKind', ...base, detail: seed === undefined ? 'missing' : String(seed.payload.opType ?? seed.kind) }
  }
  if (dag.isEffectivelySuppressed(seedFeatureId)) return { kind: 'suppressedSource', ...base }
  if (targetBodyId !== seedFeatureId && !upstreamOf(dag, targetBodyId).has(seedFeatureId)) {
    return { kind: 'nonDescendantTarget', ...base }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Composing the members' deltas into the ONE delta the pattern publishes.
// ---------------------------------------------------------------------------

/**
 * Fold an ordered run of deltas (member 1's, then member 2's...) into one
 * delta from the target body as the pattern found it to the final body:
 * an input face that evolved through several members maps straight to its
 * final survivors, a face born in one member and changed by a later one is
 * reported once as generated, and an input with no survivor is deleted.
 * Intermediate ids that never reached the final body are not published.
 */
export function composeElementMapDeltas(featureId: string, deltas: readonly ElementMapDelta[]): ElementMapDelta {
  const current = new Map<string, Set<string>>() // input id -> its live ids now
  const touched: string[] = []
  const generated = new Set<string>()
  const originsOf = (id: string): string[] => {
    const owners = [...current.entries()].filter(([, ids]) => ids.has(id)).map(([origin]) => origin)
    if (owners.length > 0) return owners
    if (!current.has(id)) {
      current.set(id, new Set([id]))
      touched.push(id)
      return [id]
    }
    return []
  }
  for (const delta of deltas) {
    for (const parent of Object.keys(delta.modified)) {
      const children = delta.modified[parent]
      if (generated.has(parent)) {
        if (!children.includes(parent)) generated.delete(parent)
        for (const child of children) generated.add(child)
        continue
      }
      for (const origin of originsOf(parent)) {
        const ids = current.get(origin)!
        if (!children.includes(parent)) ids.delete(parent)
        for (const child of children) ids.add(child)
      }
    }
    for (const id of delta.generated) generated.add(id)
    for (const id of delta.deleted) {
      if (generated.delete(id)) continue
      for (const origin of originsOf(id)) current.get(origin)!.delete(id)
    }
  }
  const modified: Record<string, string[]> = {}
  const deleted: string[] = []
  for (const origin of touched) {
    const ids = [...current.get(origin)!]
    if (ids.length === 0) deleted.push(origin)
    else modified[origin] = ids
  }
  const liveIds = new Set<string>([...generated, ...Object.values(modified).flat()])
  let geometry: Record<string, GeometrySnapshot> | undefined
  for (const delta of deltas) {
    if (delta.geometry === undefined) continue
    for (const [id, snap] of Object.entries(delta.geometry)) {
      if (!liveIds.has(id)) continue
      geometry ??= {}
      geometry[id] = snap
    }
  }
  return {
    featureId,
    modified,
    generated: [...generated],
    deleted: deleted.sort(),
    ...(geometry === undefined ? {} : { geometry }),
  }
}

// ---------------------------------------------------------------------------
// Replay: validation, structure, then the seed kind's adapter.
// ---------------------------------------------------------------------------

/** What one source adapter needs to cut the members on the target. */
export interface FeaturePatternSourceArgs<D extends FeaturePatternDistribution = LinearPatternDistribution> {
  patternId: string
  seedFeatureId: string
  /** the seed's payload as this replay reads it (after any Mirror carry) */
  seedPayload: Record<string, unknown>
  target: BodyHandle
  distribution: D
  /** the member slots to cut, ascending */
  slots: readonly number[]
  /** the live element map as it stands at the pattern's position */
  map: ElementMap
  client: Pick<GeomClient, 'makeHole' | 'dispose'> & Partial<Pick<GeomClient, 'makeExtrude' | 'measure'>>
  isCancelled?: () => boolean
  extrudeRecipe?: ExtrudePatternRecipe
}

export type FeaturePatternSourceResult =
  | { ok: true; body: BodyHandle; elementMap: ElementMapDelta; diagnostics?: import('../../geom/geom-service').Diag[] }
  | { ok: false; kind: FeaturePatternRefusalKind; member?: number; detail?: string }

export interface FeaturePatternReplayContext {
  dag: Pick<FeatureDag, 'getNode' | 'has' | 'isEffectivelySuppressed' | 'transitiveConsumersOf'>
  map: ElementMap
  client: Pick<GeomClient, 'makeHole' | 'dispose'> & Partial<Pick<GeomClient, 'makeExtrude' | 'measure'>>
  /** the route's own live-body gate for the target */
  lookupLiveBody(id: string): BodyHandle | undefined
  /** the seed node as this route replays it (e.g. through a Mirror); default
   *  is the stored node */
  seedNode?(id: string): DagNodeSnapshot | undefined
  resolveExtrudeRecipe?(seed: DagNodeSnapshot, target: BodyHandle): ExtrudePatternRecipe
  refusalText(refusal: FeaturePatternRefusal): string
  isCancelled?: () => boolean
}

function refused(refusal: FeaturePatternRefusal, text: (r: FeaturePatternRefusal) => string): OpResult {
  return {
    ok: false,
    diagnostics: [{
      code: 'KERNEL_OP_FAILED',
      severity: 'error',
      params: {
        id: refusal.nodeId,
        refusal: refusal.kind,
        ...(refusal.member === undefined ? {} : { member: refusal.member }),
        reason: text(refusal),
      },
    }],
  }
}

/** Rebuild one Feature Pattern node on the route's kernel. */
export async function replayFeaturePattern(node: Pick<DagNodeSnapshot, 'id' | 'payload'>, ctx: FeaturePatternReplayContext): Promise<OpResult> {
  const valid = validateFeaturePatternPayload(node.payload)
  if (!valid.ok) return refused({ kind: valid.problem, nodeId: node.id }, ctx.refusalText)
  const p = valid.value
  const sourceKind = ctx.dag.getNode(p.seedFeatureId)?.payload.opType
  const refusalText = (r: FeaturePatternRefusal): string => {
    const fallback = ctx.refusalText(r)
    if (p.distribution.kind === 'circular' && r.detail === 'circularAxis') return circularText('axisUnsupported')
    if (p.distribution.kind === 'circular' && r.kind === 'badSourceKind') return circularText('holeOnly')
    if (r.kind === 'badSourceKind') return cutText('unsupported', { detail: r.detail ?? String(sourceKind) })
    if (sourceKind === 'extrude' && r.kind === 'kernelFailure') return cutText('failed', { member: String(r.member ?? ''), detail: r.detail ?? '' })
    return fallback
  }
  const base = { nodeId: node.id, seedFeatureId: p.seedFeatureId, targetBodyId: p.targetBodyId }
  const structure = featurePatternStructureRefusal(ctx.dag, node.id, p)
  if (structure !== undefined) return refused(structure, refusalText)
  const seed = ctx.seedNode?.(p.seedFeatureId) ?? ctx.dag.getNode(p.seedFeatureId)!
  if (seed.payload.opType !== 'hole' && seed.payload.opType !== 'extrude') return refused({ kind: 'badSourceKind', ...base, detail: String(seed.payload.opType) }, refusalText)
  const target = ctx.lookupLiveBody(p.targetBodyId)
  if (target === undefined) return refused({ kind: 'targetNotLive', ...base }, refusalText)
  // Keep the existing Extrude adapter's contract linear. A circular cut must
  // never fall through to a translated row on either replay route.
  if (p.distribution.kind === 'circular' && seed.payload.opType !== 'hole') {
    return refused({ kind: 'badSourceKind', ...base }, refusalText)
  }
  const args = {
    patternId: node.id,
    seedFeatureId: p.seedFeatureId,
    seedPayload: seed.payload,
    target,
    distribution: p.distribution,
    slots: activePatternSlots(p.distribution.count, p.suppressedSlots),
    map: ctx.map,
    client: ctx.client,
    isCancelled: ctx.isCancelled,
    extrudeRecipe: sourceKind === 'extrude' ? ctx.resolveExtrudeRecipe?.(seed, target) : undefined,
  }
  const result = seed.payload.opType === 'hole'
    ? await replayHolePattern(args)
    : await replayExtrudePattern({ ...args, distribution: p.distribution as LinearPatternDistribution })
  if (!result.ok) return refused({ kind: result.kind, ...base, member: result.member, detail: result.detail }, refusalText)
  return { ok: true, body: result.body, elementMap: result.elementMap, diagnostics: result.diagnostics ?? [] }
}
