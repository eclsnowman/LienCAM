// WO-3245: ONE authority for what a body-producing feature does to the bodies
// it consumes. Three questions that used to share one answer (`consumes`):
//
//   - scheduling: which nodes must replay first, and whose suppression,
//     deletion or edit reaches this one. ALWAYS every `consumes` edge - this
//     module never narrows it (dag.ts owns dirty/suppression/delete closure).
//   - replacement: whether this feature's body takes the consumed body's place,
//     so the consumed body stops being a live row / pick / export candidate.
//     Every consumes edge, as before, EXCEPT a Mirror's "New body" copy: it
//     reads its source and replaces nothing, so the original stays live; and
//     (WO-3247) a Feature Pattern, which replaces only its explicit target -
//     the seed feature it reads is a recipe dependency, not a body it takes.
//   - material lineage: whether this feature's body still IS the consumed
//     body to the operator (same row identity, same CAM target, same hidden
//     flag and colour). The per-op classification below, unchanged; a
//     "New body" copy carries none - its own node id is its own lineage.
//
// The Model screen (components/model3d/bodyLineage.ts) and the background
// replay (lib/cam/modelWorkbenchHelpers.ts) both ask here, so the two routes
// can never disagree about which bodies are live or who owns a lineage.
//
// Pure module: doc types only, no React, no i18n.

import type { DagNodeSnapshot, FeatureDag } from '../dag'
import { parseBodyTransformPayload } from './bodyTransform'
import { isFeaturePatternPayload } from './featurePattern'

/** True when the payload is a Mirror kept as a new, independent body. */
export function isIndependentBodyCopy(payload: Record<string, unknown>): boolean {
  return parseBodyTransformPayload(payload)?.result === 'copy'
}

/** Whether a feature with this payload takes the place of the bodies it
 *  consumes (the long-standing rule for every op), or only reads them. */
export function replacesConsumedBodies(payload: Record<string, unknown>): boolean {
  return payload.opType !== 'bodyCopies' && !isIndependentBodyCopy(payload)
}

/** The consumes edges of `id` that replace what they point at: every edge,
 *  except none for an independent copy. Walks over the replacement graph
 *  (live leaves, the owner of a rendered history mesh) step through this. */
export function replacedProducerIds(dag: Pick<FeatureDag, 'getNode'>, id: string): readonly string[] {
  const node: DagNodeSnapshot | undefined = dag.getNode(id)
  if (node === undefined) return []
  // WO-3247: a pattern replaces its target alone; its seed edge is a recipe
  // read (the seed is the target, or already replaced by the target).
  if (isFeaturePatternPayload(node.payload)) return node.consumes.filter((c) => c === node.payload.targetBodyId)
  return replacesConsumedBodies(node.payload) ? node.consumes : []
}

/** The "has a body" test a New body copy reads its source through: the bodies
 *  as they stood at the copy's own position in history. Only producers
 *  upstream of the copy (its scheduling closure) count, so a later sibling
 *  that replaces the kept original - a fillet, hole or push/pull on it - never
 *  takes the source away from the copy. Feed it to the shared live census;
 *  Replace original keeps the plain live census (it consumes its source). */
export function hasBodyAtPositionOf(
  dag: Pick<FeatureDag, 'getNode'>,
  nodeId: string,
  hasBody: (id: string) => boolean,
): (id: string) => boolean {
  const upstream = new Set<string>()
  const pending = [...(dag.getNode(nodeId)?.consumes ?? [])]
  while (pending.length > 0) {
    const id = pending.pop()!
    if (upstream.has(id)) continue
    upstream.add(id)
    pending.push(...(dag.getNode(id)?.consumes ?? []))
  }
  return (id) => upstream.has(id) && hasBody(id)
}

/** Whether a body-producer dependency means the consumer still contains some
 * of the producer's material. Reference-only and unrecognized edges fail
 * closed: they must never silently re-aim a persisted machining reference.
 *
 * Boolean decisions are deliberate: fuse carries target=true/tool=true; cut
 * carries target=true/tool=false; intersect carries target=true/tool=true.
 * Extrude carries only its validated Add/Remove/Intersect boolean target set,
 * never an end-condition reference that merely helped measure the feature. */
export function bodyEdgeCarriesMaterial(dag: Pick<FeatureDag, 'getNode'>, consumerId: string, producerId: string): boolean {
  const node = dag.getNode(consumerId)
  if (node?.kind !== 'feature') return false

  const payload = node.payload
  switch (payload.opType) {
    case 'boolean': {
      const isTarget = payload.targetFeatureId === producerId
      const isTool = payload.toolFeatureId === producerId
      switch (payload.boolOp) {
        case 'fuse':
        case 'intersect':
          return isTarget || isTool
        case 'cut':
          return isTarget
        default:
          return false
      }
    }
    case 'extrude': {
      if (payload.boolMode !== 'add' && payload.boolMode !== 'remove' && payload.boolMode !== 'intersect') {
        return false
      }
      if (payload.targetFeatureIds !== undefined) {
        const targets = payload.targetFeatureIds
        if (
          !Array.isArray(targets) ||
          targets.length === 0 ||
          !targets.every((id): id is string => typeof id === 'string' && id.length > 0) ||
          new Set(targets).size !== targets.length ||
          targets.some((id) => !node.consumes.includes(id))
        ) {
          return false
        }
        return targets.includes(producerId)
      }
      return payload.targetFeatureId === producerId
    }
    case 'revolve':
    case 'fillet':
    case 'defeature':
    case 'chamfer':
    case 'shell':
    case 'draft':
    case 'sweep':
    case 'loft':
    case 'hole':
    case 'pushPull':
    case 'resizeHole':
    case 'form':
    case 'relief':
      return true
    // Replace: the source body is the material; the plane is only where it
    // reflects. New body: a separate solid with its own lineage, so a source
    // body reference never re-aims at the copy.
    case 'bodyTransform':
      return payload.sourceBodyId === producerId && !isIndependentBodyCopy(payload)
    // WO-3247: the target is the material the members are cut into; the seed
    // edge only supplies the recipe.
    case 'featurePattern':
      return payload.targetBodyId === producerId
    default:
      return false
  }
}
