// The ONE body pipeline behind every `syncModelBodies` input (B-05 slice 3b, Architect condition:
// "the headless body maker must be the same body pipeline syncModelBodies uses, factored so both call
// it - not a second maker that can drift").
//
// Three makers feed `syncModelBodies`: the live workbench after a regen (useDefeatureDraftSessions'
// syncCamModelBodies), the headless multi-body import fan-out (store/headlessModelBodyReplay), and
// the headless configuration body maker (store/configurationBodies). Each one only supplies what it
// holds - which bodies have a live kernel handle, which failed, and the tessellation cache - and
// these two functions turn that into the live list and the derived rows, the same way for all three.
import type { FeatureDag } from '../../doc'
import type { DerivedModelBody, LiveModelBody } from '../cam/modelBodyAdapter'
import type { CachedBody } from '../../viewport3d/GeometryCache'
import { modelBodyDisplayFromCached } from '../../viewport3d/modelBodyDisplay'
import { bodyFeatureIds, featureLabel, liveBodyFeatureIds, projectBodyLineages } from './bodyLineage'

/** The bodies this document holds right now: every body leaf with a live kernel handle that did not
 *  fail this pass, carried on its lineage id and named after it. */
export function liveModelBodies(
  dag: FeatureDag,
  hasHandle: (id: string) => boolean,
  failed: (id: string) => boolean = () => false,
): Array<LiveModelBody & { lineageId: string }> {
  const liveIds = liveBodyFeatureIds(dag, hasHandle).filter(id => !failed(id))
  return projectBodyLineages(dag, bodyFeatureIds(dag), liveIds).map(({ bodyId, lineageId }) => ({
    bodyId,
    lineageId,
    name: featureLabel(dag, lineageId),
  }))
}

/** The rows to (re)derive for `live`, from the tessellation cache. `toDerive` limits it to the bodies
 *  that changed (the perf invariant); a body with no tessellation goes to `missing`, which skips it
 *  (live: the reconcile then marks it missing, loud) or throws (headless: fail loud). */
export function derivedModelBodies(
  live: ReadonlyArray<{ bodyId: string; lineageId: string }>,
  cached: (bodyId: string) => CachedBody | undefined,
  options: { toDerive?: ReadonlySet<string>; missing?: (bodyId: string) => void } = {},
): DerivedModelBody[] {
  const derived: DerivedModelBody[] = []
  for (const { bodyId, lineageId } of live) {
    if (options.toDerive !== undefined && !options.toDerive.has(bodyId)) continue
    const body = cached(bodyId)
    if (body === undefined) {
      options.missing?.(bodyId)
      continue
    }
    derived.push({
      bodyId,
      lineageId,
      version: body.version,
      stableIds: [...body.faceIds, ...body.edgeIds],
      display: modelBodyDisplayFromCached(body),
    })
  }
  return derived
}
