// 11-03 (Architect B): a Draft on a wall whose edge an earlier Chamfer feature bevelled. The kernel
// drafts a tangent wall (planes joined by corner rounds) only up to a few degrees through a chamfer
// ring, and it cannot strip and rebuild the ring itself (the stripped body loses the edge regularity
// its draft follows along the wall). The feature history has the body as it was before that
// Chamfer, so the replay drafts THAT body and re-runs the Chamfer's own stored edges on it:
// chamfer(draft(chamfer's input)). It is the WO-2085 collar result, built with the kernel's own
// tangent propagation.
//
// Fallback only: the direct draft always runs first, and every draft that works today returns
// unchanged. It applies only when the kernel refused the draft because the wall meets chamfer faces
// (`cause: 'chamfered-edge'`) and every one of those faces is the owner Chamfer's own. The live
// executor (useReplayExecutor) and the headless replay (src/lib/cam/headlessFeatureReplay.ts) both
// call this one function, so the Model tab and the background rebuild make the same body.
import type { FeatureDag } from '../../doc'
import type { BodyHandle, ChamferRequest, Diag, DraftRequest, ElementMapDelta, GeometrySnapshot, OpResult, SurfaceType, Vec3 } from '../../geom/geom-service'

interface DraftChamferClient {
  applyDraft(req: DraftRequest): Promise<OpResult>
  applyChamfer(req: ChamferRequest): Promise<OpResult>
  snapshotsFor(h: BodyHandle): Promise<Record<string, unknown>>
  serializeBody(h: BodyHandle): Promise<ArrayBuffer>
  restoreBody(bytes: ArrayBuffer, map: ElementMapDelta): Promise<BodyHandle>
  dispose(h: BodyHandle): Promise<void>
}

/** A face as the kernel reports it (its surface kind, box centre and area). */
interface FaceSnap { type: string; centroid: [number, number, number]; area: number }
type Snaps = Record<string, FaceSnap>

const SURFACES: ReadonlySet<string> = new Set(['plane', 'cylinder', 'cone', 'sphere', 'torus', 'bspline'])
function surfaceType(kind: string): SurfaceType {
  return kind === 'bezier' ? 'bspline' : SURFACES.has(kind) ? kind as SurfaceType : 'other'
}
const vec = (c: [number, number, number]): Vec3 => ({ x: c[0], y: c[1], z: c[2] })

/** How far apart two faces' centres are, when they are the same kind of surface. */
function apart(a: FaceSnap, b: FaceSnap): number {
  return a.type !== b.type ? Infinity : Math.hypot(a.centroid[0] - b.centroid[0], a.centroid[1] - b.centroid[1], a.centroid[2] - b.centroid[2])
}

/**
 * The re-run Chamfer's faces under the ids they had before the draft. Every face that is not the
 * Chamfer's own must keep its id; each of the Chamfer's faces takes the id of the nearest of its
 * faces before the draft (same kind of surface), nearest pairs first. A face with no plain match
 * (another one less than twice as far), or one left without a partner, is a mismatch: never a guess.
 */
export function chamferFaceNames(was: Snaps, now: Snaps, own: string):
  { kind: 'names'; renamed: Map<string, string> } | { kind: 'mismatch'; id: string } {
  const wasIds = Object.keys(was).sort(), nowIds = Object.keys(now).sort()
  const plainWas = wasIds.filter((id) => !id.startsWith(own)), plainNow = nowIds.filter((id) => !id.startsWith(own))
  const lost = plainWas.find((id) => now[id] === undefined) ?? plainNow.find((id) => was[id] === undefined)
  if (lost !== undefined) return { kind: 'mismatch', id: lost }
  const before = wasIds.filter((id) => id.startsWith(own)), after = nowIds.filter((id) => id.startsWith(own))
  if (before.length !== after.length) return { kind: 'mismatch', id: before.find((id) => now[id] === undefined) ?? after.find((id) => was[id] === undefined) ?? own }
  const pairs: { from: string; to: string; d: number }[] = []
  for (const from of after) for (const to of before) {
    const d = apart(now[from], was[to])
    if (Number.isFinite(d)) pairs.push({ from, to, d })
  }
  pairs.sort((a, b) => a.d - b.d || (a.from < b.from ? -1 : a.from > b.from ? 1 : a.to < b.to ? -1 : 1))
  const taken = new Set<string>(), named = new Map<string, string>()
  for (const p of pairs) {
    if (named.has(p.from) || taken.has(p.to)) continue
    // the match must be plain: every other face before the draft at least twice as far away
    const rival = pairs.find((q) => q.from === p.from && q.to !== p.to && q.d < 2 * p.d + 1e-9)
    if (rival !== undefined) return { kind: 'mismatch', id: p.to }
    named.set(p.from, p.to); taken.add(p.to)
  }
  const orphan = after.find((id) => !named.has(id))
  if (orphan !== undefined) return { kind: 'mismatch', id: orphan }
  const renamed = new Map<string, string>()
  for (const [from, to] of named) if (from !== to) renamed.set(from, to)
  return { kind: 'names', renamed }
}

/** Why the Chamfer could not be rebuilt on the drafted wall; the caller words it (rule 11). */
export type DraftUnderChamferRefusal =
  | { kind: 'edge-not-found'; chamferId: string; chamferName: string; edge: string; angleDeg: number }
  | { kind: 'chamfer-failed'; chamferId: string; chamferName: string; reason: string; angleDeg: number }

export type DraftUnderChamferResult =
  | { kind: 'result'; result: OpResult }
  | { kind: 'refused'; refusal: DraftUnderChamferRefusal; diagnostics: Diag[] }

export interface DraftUnderChamferInput {
  client: DraftChamferClient
  dag: FeatureDag
  /** The resolved draft request on the owner's live body. */
  req: DraftRequest
  ownerId: string
  /** The body a node built, consumed ones included (the Chamfer's input is consumed by it). */
  bodyOf: (id: string) => BodyHandle | undefined
  /** The Chamfer's own request on `body`, built exactly as its branch builds it. */
  chamferRequest: (chamferId: string, payload: Record<string, unknown>, body: BodyHandle) => ChamferRequest
}

export async function draftUnderChamfer(input: DraftUnderChamferInput): Promise<DraftUnderChamferResult> {
  const { client, dag, req, ownerId } = input
  const direct = await client.applyDraft(req)
  if (direct.ok) return { kind: 'result', result: direct }
  const params = direct.diagnostics.find((d) => d.params?.cause === 'chamfered-edge')?.params
  if (params === undefined) return { kind: 'result', result: direct }

  const owner = dag.getNode(ownerId)
  const payload = owner?.payload as Record<string, unknown> | undefined
  if (owner === undefined || owner.kind !== 'feature' || payload?.opType !== 'chamfer' || typeof payload.ownerId !== 'string') {
    return { kind: 'result', result: direct }
  }
  const ring = String(params.chamferFaces ?? '').split('\n').filter((id) => id.length > 0)
  const own = `${ownerId}:CHM:`
  if (ring.length === 0 || !ring.every((id) => id.startsWith(own))) return { kind: 'result', result: direct }
  // a drafted face the Chamfer made has no place on the body before it
  if (req.faces.some((id) => id.startsWith(own))) return { kind: 'result', result: direct }
  const before = input.bodyOf(payload.ownerId)
  if (before === undefined) return { kind: 'result', result: direct }

  const drafted = await client.applyDraft({ ...req, body: before })
  if (!drafted.ok || drafted.body === undefined) return { kind: 'result', result: direct }
  const chamferName = typeof payload.name === 'string' && payload.name.length > 0 ? payload.name : ownerId
  let rebuilt: OpResult
  try {
    rebuilt = await client.applyChamfer(input.chamferRequest(ownerId, payload, drafted.body))
  } finally {
    await client.dispose(drafted.body).catch(() => undefined)
  }
  if (!rebuilt.ok || rebuilt.body === undefined) {
    const unresolved = rebuilt.diagnostics.find((d) => d.code === 'REFERENCE_UNRESOLVED')
    const refusal: DraftUnderChamferRefusal = unresolved !== undefined
      ? { kind: 'edge-not-found', chamferId: ownerId, chamferName, angleDeg: req.angleDeg, edge: String(unresolved.params?.id ?? unresolved.params?.ids ?? unresolved.params?.edges ?? '') }
      : { kind: 'chamfer-failed', chamferId: ownerId, chamferName, angleDeg: req.angleDeg, reason: String(rebuilt.diagnostics[0]?.params?.reason ?? rebuilt.diagnostics[0]?.code ?? '') }
    return { kind: 'refused', refusal, diagnostics: rebuilt.diagnostics }
  }

  // the same faces as the owner's body, every id kept: anything else is not this draft. The re-run
  // Chamfer names its faces from its own stored edges, but on a drafted wall two of its faces can be
  // read off near the same edge; each of its faces is matched to the face it was before the draft
  // (nearest, same kind of surface) and keeps that face's id.
  const [was, now] = await Promise.all([client.snapshotsFor(req.body), client.snapshotsFor(rebuilt.body)]) as [Snaps, Snaps]
  const names = chamferFaceNames(was, now, own)
  if (names.kind === 'mismatch') {
    await client.dispose(rebuilt.body).catch(() => undefined)
    return {
      kind: 'refused',
      refusal: { kind: 'edge-not-found', chamferId: ownerId, chamferName, angleDeg: req.angleDeg, edge: names.id },
      diagnostics: [],
    }
  }
  let body = rebuilt.body
  if (names.renamed.size > 0) {
    // the same shape, its chamfer faces under the ids they had before the draft
    const geometry: Record<string, GeometrySnapshot> = {}
    for (const [id, snap] of Object.entries(now)) {
      geometry[names.renamed.get(id) ?? id] = { surfaceType: surfaceType(snap.type), centroid: vec(snap.centroid), area: snap.area }
    }
    const bytes = await client.serializeBody(rebuilt.body)
    body = await client.restoreBody(bytes, { featureId: req.featureId, modified: {}, generated: Object.keys(geometry), deleted: [], geometry })
    await client.dispose(rebuilt.body).catch(() => undefined)
  }
  // a draft is a bijection on faces: the delta is the draft's own (nothing generated or deleted)
  return {
    kind: 'result',
    result: {
      ok: true,
      body,
      elementMap: { featureId: req.featureId, modified: {}, generated: [], deleted: [] },
      diagnostics: rebuilt.diagnostics,
    },
  }
}

/** The refusal in one line: what blocks it and what to do now (rule 11). English for the
 *  background rebuild; the Model tab words the same facts from its locale. */
export function draftUnderChamferReason(r: DraftUnderChamferRefusal): string {
  return r.kind === 'edge-not-found'
    ? `Draft of ${r.angleDeg}° drafts the wall before "${r.chamferName}", but that chamfer's edge ${r.edge} is not on the drafted wall: re-pick the chamfer's edges, or use a smaller angle.`
    : `Draft of ${r.angleDeg}° drafts the wall before "${r.chamferName}", but the chamfer could not be rebuilt on it (${r.reason}): use a smaller angle, or draft before the chamfer.`
}
