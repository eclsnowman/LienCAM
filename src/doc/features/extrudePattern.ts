// WO-3248: replay a blind planar Remove recipe, never a stored cutter or host.
// Request builders are supplied by the route: the live page uses its existing
// builders and headless replay uses its checked lib/cam counterparts.
import type { BodyHandle, Diag, ElementMapDelta, ExtrudeRequest, ProfileRegion } from '../../geom/geom-service'
import type { DagNodeSnapshot, FeatureDag } from '../dag'
import type { buildExtrudeRequest } from '../../components/model3d/workbench/extrudeParams'
import type { resolveDrivenField } from '../../components/model3d/workbench/featureDimension'
import type { resolveExtrudeSelection, ProfileSelector } from '../../components/model3d/workbench/regionSelector'
import { patternInstanceId } from '../stable-id'
import { composeElementMapDeltas, unitDirection, type FeaturePatternSourceArgs, type FeaturePatternSourceResult } from './featurePattern'

export function readExtrudePatternSeed(p: Record<string, unknown>): { ok: true; sketchId: string } | { ok: false; detail: string } {
  const no = (detail: string) => ({ ok: false as const, detail })
  if (p.opType !== 'extrude') return no(String(p.opType))
  if (p.boolMode !== 'remove') return no(`Extrude ${String(p.boolMode ?? 'newBody')}; only Remove is supported`)
  if ((p.endCondition ?? 'blind') !== 'blind') return no(`Extrude ${String(p.endCondition)}; only Blind is supported`)
  if ((p.direction ?? 'up') === 'midplane') return no('Extrude midplane; only a one-sided Blind cut is supported')
  if ((p.wallMode ?? 'solid') !== 'solid') return no('Thin Extrude')
  if ((p.output ?? 'solid') !== 'solid') return no('Surface Extrude')
  const targets = p.targetFeatureIds ?? [p.targetFeatureId]
  if (!Array.isArray(targets) || targets.length !== 1 || typeof targets[0] !== 'string' || !targets[0]) return no('Extrude requires exactly one explicit target')
  if (typeof p.sketchId !== 'string' || !p.sketchId) return no('Extrude has no profile sketch')
  return { ok: true, sketchId: p.sketchId }
}

export type ExtrudePatternRecipe = { ok: true; request: ExtrudeRequest; diagnostics: Diag[] } | { ok: false; detail: string }
export interface ExtrudePatternBuilders {
  buildExtrudeRequest: typeof buildExtrudeRequest
  resolveDrivenField: typeof resolveDrivenField
  resolveExtrudeSelection: typeof resolveExtrudeSelection
}

/** Re-resolve the current selector and expression on EVERY replay/preview. The
 * original target was consumed by the seed: its role here is the pattern's
 * current target, never a stale original handle or an unrelated live body. */
export function resolveExtrudePatternRecipe(dag: FeatureDag, node: DagNodeSnapshot, target: BodyHandle, builders: ExtrudePatternBuilders): ExtrudePatternRecipe {
  const p = node.payload
  const read = readExtrudePatternSeed(p)
  if (!read.ok) return read
  const selection = builders.resolveExtrudeSelection(read.sketchId, dag.getNode(read.sketchId)?.payload.regions as ProfileRegion[] | undefined, p.profileSelector as ProfileSelector | undefined, (id) => dag.getNode(id))
  if (!selection.ok) return { ok: false, detail: `Extrude profile selector ${selection.code}: ${selection.message}` }
  if (selection.openChain) return { ok: false, detail: 'Extrude open chain; a closed planar profile is required' }
  const driven = builders.resolveDrivenField(dag, node, 'distance')
  const built = builders.buildExtrudeRequest({ featureId: node.id, payload: p, profiles: selection.profiles, distance: driven.value, lookupTarget: () => target })
  if (!built.ok) return { ok: false, detail: built.reason }
  return { ok: true, request: built.req, diagnostics: driven.diag === undefined ? [] : [driven.diag] }
}

export async function replayExtrudePattern(args: FeaturePatternSourceArgs): Promise<FeaturePatternSourceResult> {
  const { patternId, seedFeatureId, target, distribution, slots, client, isCancelled, extrudeRecipe } = args
  if (extrudeRecipe === undefined || !extrudeRecipe.ok) return { ok: false, kind: 'badSourceKind', detail: extrudeRecipe?.detail ?? 'Extrude recipe resolver unavailable' }
  if (client.makeExtrude === undefined || client.measure === undefined) return { ok: false, kind: 'kernelFailure', detail: 'Extrude replay unavailable' }
  const req = extrudeRecipe.request
  const profiles = req.profiles ?? (req.profile === undefined ? [] : [req.profile])
  if (req.op !== 'cut' || req.end.kind !== 'blind' || profiles.length === 0 || req.thin !== undefined || req.output === 'surface') return { ok: false, kind: 'badSourceKind', detail: 'only a solid Blind Extrude Remove is supported' }
  const dir = unitDirection(distribution.direction)
  if (dir === undefined) return { ok: false, kind: 'zeroDirection' }
  const owned: BodyHandle[] = []
  const deltas: ElementMapDelta[] = []
  let current = target
  let published: BodyHandle | undefined
  try {
    for (const slot of slots) {
      if (isCancelled?.()) return { ok: false, kind: 'cancelled', member: slot }
      const distance = slot * distribution.spacingMm
      const moved = profiles.map((profile) => ({ ...profile, plane: { ...profile.plane, origin: {
        x: profile.plane.origin.x + dir.x * distance,
        y: profile.plane.origin.y + dir.y * distance,
        z: profile.plane.origin.z + dir.z * distance,
      } } })) as [ProfileRegion, ...ProfileRegion[]]
      const before = (await client.measure(current, 'volume')).value
      const r = await client.makeExtrude({ featureId: patternInstanceId(patternId, slot, seedFeatureId), end: req.end, op: 'cut', profiles: moved, target: current })
      if (r.body !== undefined) owned.push(r.body)
      if (!r.ok || r.body === undefined || r.elementMap === undefined) {
        return { ok: false, kind: 'kernelFailure', member: slot, detail: r.diagnostics.map((d) => d.params?.reason ?? d.params?.message ?? d.code).join(', ') }
      }
      const after = (await client.measure(r.body, 'volume')).value
      if (!Number.isFinite(before) || !Number.isFinite(after)) return { ok: false, kind: 'kernelFailure', member: slot, detail: 'Non-finite cut volume' }
      // Same all-or-nothing outcome as a Hole member that removes nothing.
      // Partial overlaps are accepted; only a measured zero cut is refused.
      if (before - after <= Math.max(1e-9, Math.abs(before) * 1e-12)) return { ok: false, kind: 'noNewMaterial', member: slot }
      deltas.push(r.elementMap)
      current = r.body
    }
    if (isCancelled?.()) return { ok: false, kind: 'cancelled', member: slots.at(-1) }
    published = current
    return { ok: true, body: current, elementMap: composeElementMapDeltas(patternId, deltas), diagnostics: extrudeRecipe.diagnostics }
  } finally {
    for (const body of owned) if (body !== published) await client.dispose(body).catch(() => undefined)
  }
}
