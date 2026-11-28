// WO-3300 runtime split: the replay of the two body-copy features, WO-3244 Mirror and WO-3247
// Feature pattern, moved out of useReplayExecutor to keep it under the runtime file budget.
// The caller finalizes the result (finalizeBody), as it does for every other feature.
import type { DagNodeSnapshot } from '../../../doc'
import { parseBodyTransformPayload, replayBodyTransform, resolveReferencesThroughMirrors } from '../../../doc/features/bodyTransform'
import { hasBodyAtPositionOf } from '../../../doc/features/bodyDependencies'
import { parseFeaturePatternPayload, replayFeaturePattern } from '../../../doc/features/featurePattern'
import { resolveExtrudePatternRecipe } from '../../../doc/features/extrudePattern'
import { buildExtrudeRequest } from '../workbench/extrudeParams'
import { resolveDrivenField } from '../workbench/featureDimension'
import { resolveExtrudeSelection } from '../workbench/regionSelector'
import type { GeomClient } from '../../../geom'
import type { BodyHandle, OpResult } from '../../../geom/geom-service'
import { bodyTransformRefusalText, featurePatternRefusalText } from '../../../lib/operatorLabels'
import { liveBodyFeatureIds } from '../bodyLineage'
import type { ReplayWorld } from './previewTypes'
import { extrudePlaneDef } from './workbenchBasics'

type LiveBodyLookup = (id: string) => BodyHandle | undefined

export async function replayMirrorNode(node: DagNodeSnapshot, world: ReplayWorld, client: GeomClient, lookupLiveBody: LiveBodyLookup): Promise<OpResult> {
  // WO-3244 Mirror: the shared adapter the background replay calls too.
  // The plane's CURRENT frame is read on every pass, and the source
  // keeps its handle (for undo, like fillet's owner). Replace original
  // hides the source; WO-3245 New body leaves it shown - it is a second
  // body, not the source's successor.
  const p = parseBodyTransformPayload(node.payload)
  const copy = p?.result === 'copy'
  // WO-3245 fix round 3: a New body copy keeps its last good body until
  // the new one exists - a refusal leaves the operator's body where it
  // was (out of the census while it replays, never disposed first).
  // Replace original disposes up front as before: its failure falls back
  // to showing the source.
  const prior = copy ? world.bodyHandles.get(node.id) : undefined
  if (prior !== undefined) world.bodyHandles.delete(node.id)
  if (!copy) await world.disposePriorReplayHandle(node.id)
  // Replace original: the source resolves through the same live-body
  // gate as every owner (sourceBodyId is a BODY_IDENTITY_PAYLOAD_CARRIERS
  // member). New body: the source as it stood at the copy's own position
  // in history, so a later fillet/hole/push-pull on the kept original
  // never takes it away from the copy.
  const sourceBody = p === undefined
    ? undefined
    : copy
      ? (liveBodyFeatureIds(world.dag, hasBodyAtPositionOf(world.dag, node.id, (bid) => world.bodyHandles.has(bid))).includes(p.sourceBodyId)
          ? world.bodyHandles.get(p.sourceBodyId)
          : undefined)
      : lookupLiveBody(p.sourceBodyId)
  const result = await replayBodyTransform(node, {
    dag: world.dag, client,
    lookupLiveBody: (id) => (id === p?.sourceBodyId ? sourceBody : undefined),
    resolvePlane: world.lookupExtrudePlaneTarget ?? ((id) => extrudePlaneDef(world.dag, id, world.scheduler.statusOf(id))),
    refusalText: bodyTransformRefusalText,
  })
  if (prior !== undefined) {
    world.bodyHandles.set(node.id, prior)
    if (result.ok && result.body !== undefined) await world.disposePriorReplayHandle(node.id)
  }
  if (result.ok && result.body !== undefined && p !== undefined && p.result === 'replace') world.setFeatureVisible(p.sourceBodyId, false)
  return result
}

export async function replayFeaturePatternNode(node: DagNodeSnapshot, world: ReplayWorld, client: GeomClient, lookupLiveBody: LiveBodyLookup): Promise<OpResult> {
  // WO-3247 Feature pattern: the shared adapter the background replay
  // calls too. The seed's CURRENT recipe (read through any Mirror, as
  // the seed itself replays) is cut at every member slot on the target,
  // which this node replaces like a Hole replaces its owner.
  await world.disposePriorReplayHandle(node.id)
  const pattern = parseFeaturePatternPayload(node.payload)
  const planeOf = world.lookupExtrudePlaneTarget ?? ((id: string) => extrudePlaneDef(world.dag, id, world.scheduler.statusOf(id)))
  const result = await replayFeaturePattern(node, {
    dag: world.dag,
    map: world.map,
    client,
    lookupLiveBody,
    seedNode: (id) => {
      const seed = world.dag.getNode(id)
      if (seed === undefined) return undefined
      const carried = resolveReferencesThroughMirrors(world.dag, seed, planeOf)
      return carried.ok ? carried.node : seed
    },
    // WO-3248 (main): a blind Extrude cut seed replays its current recipe at every slot
    resolveExtrudeRecipe: (seed, target) => resolveExtrudePatternRecipe(world.dag, seed, target, { buildExtrudeRequest, resolveDrivenField, resolveExtrudeSelection }),
    refusalText: featurePatternRefusalText,
  })
  if (result.ok && result.body !== undefined && pattern !== undefined) world.setFeatureVisible(pattern.targetBodyId, false)
  return result
}
