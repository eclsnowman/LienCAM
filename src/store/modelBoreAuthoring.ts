// WO-3388 slice 4 (pure move, Architect YES 2026-11-04): the New Operation window's model bore and
// cylinder binding, moved unchanged out of NewOperationModalBody so the Operation card's Bore builds
// the same authoring geometry and the same 'bore-target' reference from the same binding. The
// window calls these with its own state; the logic is the window's, line for line.
import { authorModelReference } from '../lib/cam/modelReferenceAuthoring'
import type { ModelBoreFeatureBinding, ModelReference } from '../lib/cam/types'
import type { CylinderFeature, ImportedGeometry, Layer2D, Loop2D } from '../types'
import { LEGACY_MODEL_ITEM_ID } from '../doc/documentHolder'
import { modelReferenceMatchesSource, type ModelEdgeChainSource } from './modelEdgeChainBinding'

/** A picked model bore wall, or the bores found on a modelled part (the window's modelBoreBinding). */
export interface ModelBoreBinding {
  modelItemId?: string
  bodyId: string
  faceStableId: string
  derived?: { loop: Loop2D; cylinder: CylinderFeature }
  boreFeatures?: ModelBoreFeatureBinding[]
  targets?: Array<{ loop: Loop2D; cylinder: CylinderFeature }>
}

/** The binding this operation type uses: found bores belong to a Bore, a picked cylinder to the
 *  type it was picked for (a thread cylinder to a Thread Mill). */
export function modelBoreBindingForOp(binding: ModelBoreBinding | null | undefined, isBore: boolean, isThreadMill: boolean): ModelBoreBinding | null {
  return binding && (binding.boreFeatures ? isBore :
      !binding.derived || binding.derived.loop.id.startsWith('mthread:') === isThreadMill)
    ? binding
    : null
}

/** The derived targets (loop and cylinder) of the binding. */
export function modelBoreTargets(binding: ModelBoreBinding | null): Array<{ loop: Loop2D; cylinder: CylinderFeature }> {
  return binding?.targets ??
    (binding?.derived ? [binding.derived] : [])
}

/** Partial STEP conversion keeps unresolved selected discovery rows visible. The operator can
 *  untick one without losing the valid wall bindings; merely opening Edit must never silently
 *  remove a selected target. */
export function unresolvedModelBoreLoops(
  binding: ModelBoreBinding | null, isBore: boolean, selectedGeo: ImportedGeometry | null | undefined,
  selectedLoopIds: readonly string[], editingLoopIds: readonly string[] | undefined,
): Loop2D[] {
  const targets = modelBoreTargets(binding)
  return isBore && binding?.boreFeatures
    ? (selectedGeo?.loops ?? []).filter(loop =>
        (selectedLoopIds.includes(loop.id) || editingLoopIds?.includes(loop.id)) &&
        !targets.some(target => target.loop.id === loop.id) &&
        selectedGeo?.layers2d?.some(layer => layer.id === loop.layerId && layer.id.startsWith('bore_detect:')))
    : []
}

/** The source as the height authority reads it: the part with the derived target loops and their
 *  cylinders as one layer, built only when the binding is on the source (`identity`). */
export function modelBoreAuthoringGeometry(
  binding: ModelBoreBinding | null, isBore: boolean, isThreadMill: boolean, selectedGeo: ImportedGeometry | null | undefined,
  identity: ModelEdgeChainSource | null | undefined, unresolvedBoreLoops: readonly Loop2D[], layerName: string,
): ImportedGeometry | undefined {
  const targets = modelBoreTargets(binding)
  const unresolvedBoreIds = new Set(unresolvedBoreLoops.map(loop => loop.id))
  return (isBore || isThreadMill) && selectedGeo && targets.length > 0 &&
      modelReferenceMatchesSource(binding!, identity)
    ? {
        ...selectedGeo,
        loops: [...targets.map(target => target.loop), ...unresolvedBoreLoops],
        layers2d: [{
          id: targets[0].loop.layerId,
          name: layerName,
          color: '#4ea1ff', visible: true, derived: true,
          cylinders: targets.map(target => target.cylinder),
        } as Layer2D, ...(selectedGeo.layers2d ?? []).filter(layer => unresolvedBoreLoops.some(loop => loop.layerId === layer.id))
          .map(layer => ({ ...layer, cylinders: layer.cylinders?.filter(c => unresolvedBoreIds.has(c.loopId ?? '')) }))],
      }
    : undefined
}

/** The durable 'bore-target' reference the binding saves: on the source only, with only the bores
 *  the operation keeps (its loop ids). */
export function boreTargetModelReferences(
  binding: ModelBoreBinding | null, identity: ModelEdgeChainSource | null | undefined, loopIds: readonly string[],
): ModelReference[] | undefined {
  return binding
      && modelReferenceMatchesSource(binding, identity)
    ? [authorModelReference(
        binding.modelItemId ?? LEGACY_MODEL_ITEM_ID,
        binding.bodyId,
        binding.boreFeatures
          ? binding.boreFeatures.filter(feature => loopIds.includes(feature.loopId)).map(feature => feature.faceStableId)
          : [binding.faceStableId],
        'bore-target',
      )].map(ref => binding.boreFeatures ? {
        ...ref,
        boreFeatures: binding.boreFeatures.filter(feature => loopIds.includes(feature.loopId)),
      } : ref)
    : undefined
}
