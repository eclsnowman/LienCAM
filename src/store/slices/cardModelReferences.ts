import { stateInSetupMachiningFrame } from '../../lib/cam/setupMachiningFrame'
// WO-3388 follow-up slice 3 (Architect YES on the shape, 2026-11-04): the Operation card's durable
// model references. A pick on a modelled part (a floor face, the found holes) is stored on the
// operation as the existing `Operation.modelReferences`, with the exact values the New Operation
// window's Save writes for the same pick (authorModelReference, src/lib/cam/modelReferenceAuthoring),
// so a later model edit re-binds the operation the same way whichever surface made it. The card
// draft carries them as a top-level `modelReferences` field; buildOperationFromDraft keeps them only
// for the source they were picked on (the window's modelReferenceMatchesSource guard) and drops
// them on a stock boundary.
import { LEGACY_MODEL_ITEM_ID, ensureDocumentArchiveHydrated } from '../../doc/documentHolder'
import { textFor } from '../../i18n'
import { deriveModelBodyBoreCandidates, deriveModelBodyDrillTargets, deriveModelBodyFace } from '../../lib/cam/modelBodyDerive'
import { readModelBodyBoreFeatureResult, readModelBodyFaceThread, recognizeModelBodyHoles, type TappedHoleSpec } from '../../lib/cam/modelBodyHoleRecognition'
import { isModelOpSourceEligible, MODEL_BODY_BINDING_CAPABILITIES, resolveOwningModelItemId } from '../../lib/cam/modelOrigin'
import { authorModelReference } from '../../lib/cam/modelReferenceAuthoring'
import type { ModelReference } from '../../lib/cam/types'
import type { ImportedGeometry, OperationType } from '../../types'
import {
  deriveModelBodyEdges, MODEL_EDGE_CHAIN_ROLE, modelBodyEdgeChainBindingSupported, modelEdgeChainDeriveOptions, modelEdgeChainSourceGeometry,
  modelReferenceMatchesSource, modelReferenceSourceIdentity,
} from '../modelEdgeChainBinding'
import { modelItemHistoricalLineageLookup, useCamStore } from '../index'
import {
  boreTargetModelReferences, modelBoreAuthoringGeometry, modelBoreBindingForOp, unresolvedModelBoreLoops, type ModelBoreBinding,
} from '../modelBoreAuthoring'

// The store seam the window and the Operation card read engine names through (uiDebt engineImport).
export { authorModelReference }
export type { ModelReference }

const state = () => {
  const current = useCamStore.getState()
  return current.project.activeSetupId ? stateInSetupMachiningFrame(current, current.project.activeSetupId) : current
}
const tx = textFor('cam-operations-new-operation')

/** The types whose card picks a floor face on a modelled part, as the window's boundary face pick. */
const FACE_REFERENCE_TYPES: ReadonlySet<string> = new Set(['contour_2d', 'pocket_2d', 'adaptive_clearing_2d'])
export const picksModelFace = (opType: string): boolean => FACE_REFERENCE_TYPES.has(opType)

/** The references a draft's operation keeps: the ones picked on its source, none on a stock
 *  boundary (the window's Save, which also clears a stale reference when the boundary turns to
 *  Stock). Undefined when none is kept, the operation's own optional spelling. */
export function draftModelReferences(type: string, draft: Readonly<Record<string, unknown>>, source: ImportedGeometry | undefined): ModelReference[] | undefined {
  const refs = Array.isArray(draft.modelReferences) ? draft.modelReferences as ModelReference[] : []
  const params = (draft.params ?? {}) as Readonly<Record<string, unknown>>
  if ((type === 'pocket_2d' || type === 'adaptive_clearing_2d') && params.boundarySource === 'stock') return undefined
  // the lineage-aware identity the store's compute guards use: a fresh pick's exact body id matches,
  // and so does a stored reference on an earlier leaf of the same part after a model edit
  const identity = source?.type === 'model' ? modelReferenceSourceIdentity(source, resolveOwningModelItemId(source), state().project.geometry) : undefined
  const kept = refs.filter(ref => modelReferenceMatchesSource(ref, identity))
  return kept.length > 0 ? kept : undefined
}

/** Tap-drill recommendations from the same model references the Drill card saves.
 *  Read the authored pilot (including overrides), never infer a thread from a diameter. */
export function drillTappedThreads(draft: Readonly<Record<string, unknown>>, source: ImportedGeometry | undefined): TappedHoleSpec[] {
  const unique = new Map<string, TappedHoleSpec>()
  for (const ref of draftModelReferences('drill', draft, source) ?? []) {
    if (ref.role !== 'drill-targets') continue
    for (const face of ref.stableIds) {
      const thread = readModelBodyFaceThread(face, ref.modelItemId)
      if (thread !== undefined) unique.set(thread.holeFeatureId, thread)
    }
  }
  return [...unique.values()]
}

export type ModelFacePick = { readonly geoId: string; readonly reference: ModelReference } | { readonly error: string }

/** A face clicked on a modelled part, as the window's boundary face pick reads it (its
 *  resolveModelFaceOwner, 'profile' mode, then deriveModelBodyFace to fail at pick time): the
 *  part, and the machining-boundary reference its Save would write; or why the click gives none. */
export function pickModelFace(opType: string, sel: { geoId: string; index: number; isModelFace?: boolean }): ModelFacePick {
  const what = tx('NewOperationModalBody.a_face_on_a_modeled_body')
  if (!sel.isModelFace) return { error: tx('NewOperationModalBody.That_was_not_a_modeled_body_face_pick', { p1: what }) }
  if (!sel.geoId) return { error: tx('NewOperationModalBody.The_picked_face_reported_no_owning_body_re_sync') }
  const project = state().project
  const owner = project.geometry.find(g => g.id === sel.geoId)
  if (!owner) return { error: tx('NewOperationModalBody.The_picked_face_belongs_to_a_body_that_is_2', { p1: sel.geoId }) }
  if (!isModelOpSourceEligible(owner)) return { error: tx('NewOperationModalBody.cannot_be_the_source_of_this_operation_pick_a', { p1: owner.name }) }
  const capability = MODEL_BODY_BINDING_CAPABILITIES[opType as OperationType]
  if (!capability?.computeSupported || capability.mode !== 'profile') {
    return { error: tx('NewOperationModalBody.does_not_support_for_this_operation_type', { p1: owner.name, p2: what }) }
  }
  const modelItemId = resolveOwningModelItemId(owner)
  if (modelItemId === undefined) return { error: tx('NewOperationModalBody.Could_not_determine_which_Model_Item_owns_re_sync', { p1: owner.name }) }
  const faceStableId = owner.modelBody?.display?.faceIds?.[sel.index]
  const bodyId = owner.modelBody?.ref.bodyId
  if (!faceStableId || !bodyId) return { error: tx('NewOperationModalBody.Could_not_resolve_the_picked_face_identity_re_sync') }
  try {
    deriveModelBodyFace(owner, faceStableId, project.modelItemPlacements ?? [])
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  return { geoId: owner.id, reference: authorModelReference(modelItemId, bodyId, [faceStableId], 'machining-boundary') }
}

/** The drill-targets reference for a modelled part's found holes, as the window binds them after
 *  its Detect holes (recognizeModelBodyHoles, deriveModelBodyDrillTargets): the holes' face ids,
 *  so a model edit re-derives them. Undefined when the recognizer gives no face ids (the found
 *  holes still drill, without re-binding, as in the window). */
export async function modelDrillTargetsReference(geoId: string): Promise<ModelReference | undefined> {
  const project = state().project
  const geo = project.geometry.find(g => g.id === geoId)
  const bodyId = geo?.type === 'model' ? geo.modelBody?.ref.bodyId : undefined
  if (!geo || !bodyId) return undefined
  try {
    const modelItemId = resolveOwningModelItemId(geo) ?? LEGACY_MODEL_ITEM_ID
    await ensureDocumentArchiveHydrated(project.id, modelItemId, project.modelItems?.find(m => m.id === modelItemId))
    const verdicts = await recognizeModelBodyHoles(bodyId, modelItemId)
    const derived = deriveModelBodyDrillTargets(geo, project.modelItemPlacements ?? [], verdicts)
    const stableIds = Array.from(new Set(derived.targets.flatMap(t => t.faceIds)))
    return stableIds.length > 0 ? authorModelReference(modelItemId, bodyId, stableIds, 'drill-targets') : undefined
  } catch {
    return undefined
  }
}

// ---- WO-3388 slice 4 (Architect YES, 2026-11-04): a Bore on the bores found on a modelled part ----

/** The draft field that carries the bores found on a modelled part (the window's modelBoreBinding).
 *  It lives on the card's draft only: buildOperationFromDraft reads it and never stores it. */
export const MODEL_BORE_BINDING = 'modelBoreBinding'

export type FoundModelBores = { readonly binding: ModelBoreBinding; readonly unsupported: string } | { readonly error: string }

/** The bores on a modelled part, as the window's Detect holes finds them for a Bore
 *  (readModelBodyBoreFeatureResult, deriveModelBodyBoreCandidates): every bore it can cut, with its
 *  wall's identity; or why none. */
export async function findModelBores(geoId: string): Promise<FoundModelBores> {
  const project = state().project
  const source = project.geometry.find(g => g.id === geoId)
  if (!source?.modelBody) return { error: tx('NewOperationModalBody.The_picked_face_belongs_to_a_body_that_is_2', { p1: geoId }) }
  try {
    const bodyId = source.modelBody.ref.bodyId
    const modelItemId = resolveOwningModelItemId(source) ?? LEGACY_MODEL_ITEM_ID
    await ensureDocumentArchiveHydrated(project.id, modelItemId, project.modelItems?.find(m => m.id === modelItemId))
    const result = await readModelBodyBoreFeatureResult(bodyId, modelItemId)
    const unsupported: string[] = []
    const candidates = deriveModelBodyBoreCandidates(source, project.modelItemPlacements ?? [], result, unsupported)
    return {
      binding: { modelItemId, bodyId, faceStableId: candidates[0].binding.faceStableId,
        boreFeatures: candidates.map(candidate => candidate.binding), targets: candidates.map(candidate => candidate.derived) },
      unsupported: unsupported.join(' '),
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
}

/** A Bore draft on found bores, as the window saves it: the authoring geometry its height plan
 *  reads, and the bore-target reference with only the bores it keeps. Both only when the bores were
 *  found on this source (the lineage-aware identity the window's Bore checks); none otherwise. */
export function draftModelBoreAuthoring(draft: Readonly<Record<string, unknown>>, source: ImportedGeometry | undefined): { geometry?: ImportedGeometry; references?: ModelReference[] } {
  const binding = modelBoreBindingForOp(draft[MODEL_BORE_BINDING] as ModelBoreBinding | undefined, true, false)
  if (!binding || source?.type !== 'model') return {}
  const params = (draft.params ?? {}) as Readonly<Record<string, unknown>>
  const loopIds = Array.isArray(params.loopIds) ? params.loopIds as string[] : []
  const modelItemId = resolveOwningModelItemId(source)
  const identity = modelReferenceSourceIdentity(source, modelItemId, state().project.geometry, modelItemHistoricalLineageLookup(modelItemId))
  const unresolved = unresolvedModelBoreLoops(binding, true, source, loopIds, undefined)
  const geometry = modelBoreAuthoringGeometry(binding, true, false, source, identity, unresolved, tx('NewOperationModalBody.Census_Selected_model_bore'))
  if (!geometry) return {}
  // the window's Save: the reference keeps the bores ticked in the bore's own loop list
  return { geometry, references: boreTargetModelReferences(binding, identity, loopIds) }
}

// ---- P2-41: a Chamfer, Engrave or V-carve on edges picked on a modelled part ----

/** The types whose card picks an edge chain on a modelled part, as the window's Pick edges
 *  (WO-1939 Engrave, WO-1940 V-carve, WO-1941 Chamfer). */
const EDGE_CHAIN_TYPES: ReadonlySet<string> = new Set(['chamfer', 'engrave', 'vcarve'])
export const picksModelEdges = (opType: string): boolean =>
  EDGE_CHAIN_TYPES.has(opType) && modelBodyEdgeChainBindingSupported(opType as OperationType)

/** The modelled parts an edge chain can be picked on: the ones whose body carries its edge table. */
export const edgeChainSolids = (geometry: readonly ImportedGeometry[]): ImportedGeometry[] =>
  geometry.filter(g => g.type === 'model' && (g.modelBody?.display?.edgeIds?.length ?? 0) > 0)

export type ModelEdgePick = { readonly geoId: string; readonly edgeStableId: string } | { readonly error: string }

/** An edge clicked in the view, as the window's Pick edges reads it: the part and the edge's
 *  stable id; or why the click gives none. `bodyGeoId` is the part the earlier clicks were on. */
export function pickModelEdge(sel: { geoId: string; index: number; isModelEdge?: boolean }, bodyGeoId: string | null): ModelEdgePick {
  if (sel.isModelEdge !== true) return { error: tx('NewOperationModalBody.That_was_not_a_modeled_body_edge_pick_an') }
  const owner = state().project.geometry.find(g => g.id === sel.geoId)
  if (bodyGeoId !== null && sel.geoId !== bodyGeoId) {
    return { error: tx('NewOperationModalBody.That_edge_belongs_to_a_different_body_than_this_2', { p1: owner?.name ?? sel.geoId }).trim() }
  }
  const edgeStableId = owner?.modelBody?.display?.edgeIds?.[sel.index]
  if (!owner || !edgeStableId) return { error: tx('NewOperationModalBody.Could_not_resolve_the_picked_edge_identity_re_sync') }
  return { geoId: owner.id, edgeStableId }
}

export type ModelEdgeChainPick = { readonly geoId: string; readonly reference: ModelReference } | { readonly error: string }

/** The picked edges bound as the window's Done binds them (deriveModelBodyEdges with the type's
 *  closed-chain rule, refused by name at the pick): the edge-chain reference its Save writes. */
export function bindModelEdgeChain(opType: string, geoId: string, edgeStableIds: readonly string[]): ModelEdgeChainPick {
  const project = state().project
  const geo = project.geometry.find(g => g.id === geoId)
  const bodyId = geo?.modelBody?.ref.bodyId
  if (!geo || !bodyId) return { error: tx('NewOperationModalBody.This_body_has_no_identity_yet_re_sync_open') }
  try {
    deriveModelBodyEdges(geo, edgeStableIds, project.modelItemPlacements ?? [], modelEdgeChainDeriveOptions(opType as OperationType))
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
  // the window's reference (modelEdgeChainModelReferences): the part's own Model Item id, as held
  const reference: ModelReference = {
    bodyId, ...(geo.modelItemId !== undefined ? { modelItemId: geo.modelItemId } : {}),
    stableIds: [...edgeStableIds], role: MODEL_EDGE_CHAIN_ROLE,
  }
  return { geoId, reference }
}

/** The stand-in geometry a draft's picked edge chain is cut from (the window's
 *  chamferModelChainGeometry and its Engrave and V-carve twins): the part with the chain's loops
 *  in place of its own. Undefined when the draft holds no chain kept on this source, or the chain
 *  no longer derives. */
export function draftEdgeChainGeometry(type: string, draft: Readonly<Record<string, unknown>>, source: ImportedGeometry | undefined): ImportedGeometry | undefined {
  if (!EDGE_CHAIN_TYPES.has(type) || source?.type !== 'model') return undefined
  const chain = (draftModelReferences(type, draft, source) ?? []).find(r => r.role === MODEL_EDGE_CHAIN_ROLE)
  if (!chain) return undefined
  try {
    const derived = deriveModelBodyEdges(source, chain.stableIds, state().project.modelItemPlacements ?? [], modelEdgeChainDeriveOptions(type as OperationType))
    return modelEdgeChainSourceGeometry(type as OperationType, source, derived.loops)
  } catch {
    return undefined
  }
}
