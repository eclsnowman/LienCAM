import { isCircularBoreLoop } from '../../lib/cam/boreSelection'
// WO-3295 (UI M2 W2-2a): the store side of the Operation card. The card draws every operation
// from its parameter schema (src/lib/opschema); this file turns its edits into the same stored
// results today's editors make, through today's store actions (no change to src/store/index.ts):
//
// - a new operation starts as a draft with the New Operation dialog's starting values
//   (useNewOperationModalState) and is stored by buildOperationFromDraft, which authors the same
//   height plan the dialog's default path authors (its starting height policy, then the For-Save
//   builders of NewOperationModalBody);
// - an edit of a stored operation is the schema's applyEdit patch, marked outdated, one undo step
//   (the Properties panel's STALE patch and pushHistory);
// - a feed edit is the quick-edit card's patchFeedOverride; a machine action edit is
//   updateMachineAction.
//
// Height authoring past the dialog's starting policy (bottom modes, per-hole depths, datum
// planes) stays in today's editor, which the card opens (openEditOperation).
import { chamferTargetLoops } from '../../lib/cam/chamferSide'
// The owner 11-27: the Chamfer card's Auto side, read the way the toolpath reads it
export { chamferAutoClosedSide, chamferAutoOpenSide } from '../../lib/cam/chamferSide'
import { textFor } from '../../i18n'
import { normalizePocketEntryForFillStrategy } from '../../lib/cam/pocketEntryPolicy'
import { DEFAULT_ADAPTIVE3D_PARAMS } from '../../cam3d/integration/adaptive3dOperation'
import { DEFAULT_PARALLEL3D_PARAMS } from '../../cam3d/integration/parallel3dOperation'
import { DEFAULT_PENCIL3D_PARAMS } from '../../cam3d/integration/pencil3dOperation'
import { DEFAULT_SCALLOP3D_PARAMS } from '../../cam3d/integration/scallop3dOperation'
import { DEFAULT_STEEP_SHALLOW3D_PARAMS } from '../../cam3d/integration/steepShallow3dOperation'
import { DEFAULT_WATERLINE_PARAMS } from '../../cam3d/integration/waterline3dOperation'
import { CLEARANCE_TRIM_OP_TYPES } from '../../lib/cam/holderClearanceGate'
import { heightIntentAfterReferenceEdit, operationSafetyHeightIntent, setupDefaultHeightIntent } from '../../lib/cam/heightIntent'
import {
  deriveHeightPlaneOffsetUpdate, deriveHeightRefUpdate, intentReferenceForUiReference, uiReferenceForIntentReference,
  type HeightRefOpType,
} from '../../lib/cam/heightReference'
import { deriveOperationHeightDraft, selectStartingHeightPolicy } from '../../lib/cam/newOperationHeightDefaults'
import {
  FLAT_PART_HEIGHT_TYPES, flatPartHeightDefaults, flatPartHeightsFromOverrides, flatPartPlaneOverrides, isFlatPartGeometry,
  type FlatPartHeights, type FlatHeightPick,
} from '../../lib/project/flatPartHeights'
import { flatDrillHoles, type FlatDrillHole } from '../../lib/project/flatDrillHoles'
import {
  buildChamferSmartHeightIntent, buildContourSmartHeightIntent, buildEngraveSmartHeightIntent, buildFaceSmartHeightIntent,
  buildPlanarRoughSmartHeightIntent, buildThreadMillSmartHeightIntent, buildVCarveSmartHeightIntent,
  chamferSmartHeightDraftFromIntent, deriveChamferEdgeBindings, deriveContourFeatureBindings, deriveDrillBoreFeatureBindings,
  deriveThreadMillFeatureBindings, engraveSmartHeightDraftFromIntent, vcarveSmartHeightDraftFromIntent,
} from '../../lib/cam/smartHeights'
import { buildDrillBoreAuthoringIntent, type DrillBoreSmartHeightDraft } from '../../lib/cam/smartHeights/drillBoreAuthoring'
import { SMART_HEIGHT_V2_REPAIR_MESSAGE } from '../../lib/cam/smartHeights/authority'
import { drillBreakThroughDefault, drillPickedHolesThrough, type DrillBreakThroughDefault } from '../../lib/cam/smartHeights/drillBore'
import { buildPatternSmartHeightIntent, patternScriptDepthMm } from '../../lib/cam/smartHeights/pattern'
import {
  buildAdaptive3dSmartIntent, buildParallel3dSmartIntent, buildPencil3dSmartIntent, buildScallop3dSmartIntent, buildSteepShallow3dSmartIntent,
  buildWaterline3dSmartIntent, operatorPlaneOverridesFromState, withOperatorPlaneOverrides, type Adaptive3dHeightDraft,
  type ContourSmartHeightDraft, type FaceSmartHeightDraft,
} from '../../lib/cam/smartHeights'
import { contourPassParamsForMode, deriveContourMode, type ChamferParams, type ContourCuttingStrategy, type EngraveParams, type PocketParams, type ThreadMillParams, type VCarveParams } from '../../lib/cam/types'
import { operationAuthoringDecision, type AuthoringHeightPreview, type OperationAuthoringFacts } from '../../kernel/authoring'
import {
  defaultACParams, defaultBoreParams, newChamferParams, defaultContourParams, defaultDrillParams, defaultEngraveParams,
  defaultFaceParams, defaultHeights, defaultLinking, defaultPasses, defaultPocketParams,
  defaultPatternParams, defaultThreadMillParams, defaultVCarveParams,
} from '../../kernel/parameterDefaults'
import { applyEdit, heightAuthoringKeys, readValues, seedValues, type OpSchema, type ParamValue, type ParamValues, type StoredOperation } from '../../lib/opschema'
import { schemaFor } from '../../lib/opschema/schemas'
import { isTiltedOffZ } from '../dispatchGeo'
import { LEGACY_MODEL_ITEM_ID } from '../../doc/documentHolder'
import { resolveModelReferenceFrame } from '../../lib/cam/modelReferenceFrame'
import { draftEdgeChainGeometry, draftModelBoreAuthoring, draftModelReferences } from './cardModelReferences'
import { isModelOriginGeometry } from '../../lib/cam/modelOrigin'
import { modelBodyWorldZRange } from '../../lib/cam/modelBodyDerive'
import { AUTO_MODE, HEIGHT_PLAN, currentHeightPlan, isHeightPlanKey, storedHeightIntent } from '../../lib/opschema/schemas/2d/heightPlan'
import { ADAPTIVE_3D_DRAFT, ADAPTIVE_3D_MATERIAL_MODES } from '../../lib/opschema/schemas/3d/adaptive'
import { toolLibraryStepoverMm, type Edit3dContext, type Op3dContext } from '../../lib/opschema/schemas/3d/common'
import { DATUM_KEY, DEFAULT_CLEARANCE_ALLOWANCE_MM } from '../../lib/opschema/schemas/2d/shared'
import { rpmInMachineRange } from '../../lib/machine/spindleRange'
import type {
  FeedrateOverride, HeightParams, HeightPlaneName, HeightReference, ImportedGeometry, LinkingParams, PassParams, MachineAction, MachineActionKind, MachineConfig, Operation, Project, Setup, Tool,
} from '../../types'
import { resolveMessage } from '../../notices'
import { faceSkimEndWcs, geometryForOperation, meshFeatureTargetAdmission, operationAcceptsMeshEdgeChains, resolveOpGeometrySources, setupProvenStockId, smartHeightModelTop, smartHeightStockBounds, useCamStore } from '../index'
import { hasStockCut, stockMiss, type OperationMiss as StockMissKind } from '../../lib/cam/stockContact'
import { setupStock, stockBox } from '../../lib/workholding/stockSeat'

const tx = textFor('cam-operations-new-operation')

/** The 2D operation types the card creates: the New Operation dialog's 2D types. A Pattern has no
 *  create path today (no editor makes one), so the card edits a stored Pattern only. */
export const CARD_2D_TYPES = [
  'face', 'contour_2d', 'pocket_2d', 'adaptive_clearing_2d', 'drill', 'bore', 'thread_mill', 'engrave', 'vcarve', 'chamfer',
] as const
export const MACHINE_ACTION_KINDS: readonly MachineActionKind[] = ['operator_stop', 'run_macro']
export const isMachineActionKind = (type: string): type is MachineActionKind => (MACHINE_ACTION_KINDS as readonly string[]).includes(type)

type State = ReturnType<typeof useCamStore.getState>
type Params = Record<string, unknown>
const state = (): State => useCamStore.getState()
const setupById = (setupId: string): Setup | undefined => state().project.setups.find(s => s.id === setupId)
const recordOf = (v: unknown): Params => (v !== null && typeof v === 'object' ? { ...(v as Params) } : {})

/** What marks an operation outdated after an edit (the Properties panel's STALE patch). */
export const STALE: Partial<Operation> = {
  status: 'pending', toolpathMoves: undefined, computeTimeMs: undefined, estimatedCutTimeMs: undefined,
  estimatedCutTimeMsError: undefined, errorMessage: undefined, diagnostics: undefined, resolvedHeights: undefined,
  resolvedHeightPlan: undefined, generationFingerprint: undefined, linkingNotes: undefined,
} as Partial<Operation>

// ─────────────────────────────────────────────────────────────── drafts

const FAMILY_DEFAULTS: Record<string, Params> = {
  face: defaultFaceParams as unknown as Params,
  contour_2d: defaultContourParams as unknown as Params,
  pocket_2d: defaultPocketParams as unknown as Params,
  adaptive_clearing_2d: defaultACParams as unknown as Params,
  drill: defaultDrillParams as unknown as Params,
  bore: defaultBoreParams as unknown as Params,
  thread_mill: defaultThreadMillParams as unknown as Params,
  engrave: defaultEngraveParams as unknown as Params,
  vcarve: defaultVCarveParams as unknown as Params,
  chamfer: newChamferParams as unknown as Params,
  parallel_3d: DEFAULT_PARALLEL3D_PARAMS as unknown as Params,
  waterline_3d: DEFAULT_WATERLINE_PARAMS as unknown as Params,
  steep_shallow_3d: DEFAULT_STEEP_SHALLOW3D_PARAMS as unknown as Params,
  scallop_3d: DEFAULT_SCALLOP3D_PARAMS as unknown as Params,
  pencil_3d: DEFAULT_PENCIL3D_PARAMS as unknown as Params,
  adaptive_3d: DEFAULT_ADAPTIVE3D_PARAMS as unknown as Params,
}

/** The name a new operation of this type gets when none is typed. M3 B11: numbered among the
 *  setup's operations of its own type (the first Pocket is Pocket 1 whatever ran before it), past
 *  any name already taken in the setup. */
export function defaultOperationName(opType: string, setup: Setup): string {
  const taken = new Set(setup.operations.map(o => o.name))
  let index = setup.operations.filter(o => o.type === opType).length + 1
  let name = numberedOperationName(opType, index)
  while (name !== '' && taken.has(name)) name = numberedOperationName(opType, ++index)
  return name
}

const ribbonName = (key: string, index: number) => `${resolveMessage(`ui2-toolpath-post.wo3296:${key}` as never)} ${index}`

export function numberedOperationName(opType: string, index: number): string {
  const n = { p1: index }
  switch (opType) {
    case 'face': return tx('NewOperationModalBody.Face', n)
    case 'chamfer': return tx('NewOperationModalBody.Chamfer', n)
    case 'drill': return tx('NewOperationModalBody.Drill_2', n)
    case 'bore': return tx('NewOperationModalBody.Bore_2', n)
    case 'thread_mill': return tx('NewOperationModalBody.Thread_Mill_2', n)
    case 'vcarve': return tx('NewOperationModalBody.Census_V_carve', n)
    case 'engrave': return tx('NewOperationModalBody.Engrave', n)
    case 'pocket_2d': return tx('NewOperationModalBody.Pocket', n)
    case 'adaptive_clearing_2d': return tx('NewOperationModalBody.Census_Adaptive_Clearing_2', n)
    case 'contour_2d': return tx('NewOperationModalBody.Contour', n)
    // review C-05: the card creates a Pattern; it is named as the ribbon names the type
    case 'pattern': return `${resolveMessage('ui2-toolpath-post.wo3296:typePattern')} ${index}`
    // review C-24: a 3D operation is named as the ribbon names its type ("Parallel 1", not
    // "3D Finish 1"), so the button pressed, the card and the tree say the same word
    case 'parallel_3d': return ribbonName('typeParallel', index)
    case 'waterline_3d': return ribbonName('typeWaterline', index)
    case 'steep_shallow_3d': return ribbonName('typeSteepShallow', index)
    case 'scallop_3d': return ribbonName('typeScallop', index)
    case 'pencil_3d': return ribbonName('typePencil', index)
    case 'adaptive_3d': return ribbonName('typeAdaptive3d', index)
    default: return ''
  }
}

/** A new operation as the dialog starts it (useNewOperationModalState's open effect): the
 *  family's defaults with the setup's height draft, the contour family's heights, the shared
 *  passes and linking, a feed seed with no tool. A machine action starts with its kind only. */
export function newOperationDraft(setupId: string, opType: string): StoredOperation {
  const setup = setupById(setupId)
  if (!setup) return { type: opType }
  if (isMachineActionKind(opType)) {
    return opType === 'operator_stop' ? { kind: opType, name: '', message: '' } : { kind: opType, name: '', macroId: '' }
  }
  const setupIntent = setupDefaultHeightIntent(setup)
  const family = (type: string, params: Params) => {
    const draft = deriveOperationHeightDraft({ operationType: type as never, setupIntent, currentParams: params })
    return { heights: draft.heights, params: { ...params, ...draft.paramsPatch } }
  }
  const contour = family('contour_2d', FAMILY_DEFAULTS.contour_2d)
  const own = family(opType, FAMILY_DEFAULTS[opType] ?? {})
  const params: Params = { ...structuredClone(own.params) }
  if (CLEARANCE_TRIM_OP_TYPES.has(opType)) params.clearanceAllowanceMm = DEFAULT_CLEARANCE_ALLOWANCE_MM
  return withTypeSeeds({
    name: defaultOperationName(opType, setup),
    type: opType,
    enabled: true,
    status: 'pending',
    toolId: '',
    // the dialog's single-solid default: a 3D type starts on the one solid when there is one
    geometrySelections: is3dType(opType) && solidChoices().length === 1 ? [solidChoices()[0].id] : [],
    heights: { ...defaultHeights, ...contour.heights },
    passes: { ...defaultPasses, ...(opType === 'contour_2d' ? { overlapMm: 1 } : {}) },
    linking: { ...defaultLinking },
    feedrateOverride: defaultFeedrateOverride(undefined, state().project.machine),
    params,
  })
}

// ─────────────────────────────────────────────────────────────── new-operation seeds
// What a new operation takes when its type or tool is chosen. The New Operation dialog's effects
// (useNewOperationModalState) and the card both call these, so the two cannot disagree.

type SeedPasses = Pick<PassParams, 'stepover' | 'stockToLeave' | 'finishPasses' | 'springPasses' | 'overlapMm'>

/** A Pocket's stepover: 35% of the tool. */
export const pocketToolStepover = (tool: Pick<Tool, 'diameter'>): number => Math.round(tool.diameter * 0.35 * 10) / 10

/** A Face's stepover (70% of the tool) and pass extension (50%). */
export const faceToolSeeds = (tool: Pick<Tool, 'diameter'>) => ({
  stepover: Math.round(tool.diameter * 0.7 * 10) / 10,
  passExtension: Math.round(tool.diameter * 0.5 * 10) / 10,
})

/** An Adaptive clearing's optimal load: 25% of the tool. */
export const adaptiveToolStepover = (tool: Pick<Tool, 'diameter'>): number => Math.round(tool.diameter * 0.25 * 100) / 100

/** An Adaptive clearing roughs: a radial stock to leave of 0.3 mm unless one is set. */
export const adaptiveTypePasses = <P extends Pick<PassParams, 'stockToLeave'>>(p: P): P => (p.stockToLeave > 0 ? p : { ...p, stockToLeave: 0.3 })

/** A Bore's passes (35% stepover of the tool, 0.1 mm stock to leave unless set, one finish pass)
 *  and its helical entry. */
export function boreSeeds<P extends Pick<PassParams, 'stepover' | 'stockToLeave' | 'finishPasses'>>(tool: Pick<Tool, 'diameter'> | undefined, p: P) {
  return {
    passes: {
      ...p,
      stepover: tool ? Math.round(tool.diameter * 0.35 * 100) / 100 : defaultPasses.stepover,
      stockToLeave: p.stockToLeave > 0 ? p.stockToLeave : 0.1,
      finishPasses: Math.max(1, p.finishPasses),
    },
    entryType: BORE_ENTRY,
  }
}

/** A new Bore enters on a helix. */
export const BORE_ENTRY = 'ramp_helical' as const

/** A Contour's tool-relative passes: R/8 stock to leave, overlap R, one finish pass, no spring. */
export function contourToolPasses<P extends Partial<SeedPasses>>(tool: Pick<Tool, 'diameter'>, p: P): P {
  const r = tool.diameter / 2
  return { ...p, stockToLeave: Math.round((r / 8) * 100) / 100, overlapMm: Math.round(r * 100) / 100, finishPasses: 1, springPasses: 0 }
}

/** A Pocket's entry follows its fill: inside-out enters on a helix, outside-in ramps. */
export const pocketFillEntry = (fill: PocketParams['fillStrategy'], entryType: LinkingParams['entryType']): LinkingParams['entryType'] =>
  normalizePocketEntryForFillStrategy(fill === 'outside_in' ? 'outside_in' : 'inside_out', entryType)

/** A Pocket's stay-down follows its fill: outside-in stays down (1 mm lift), inside-out does not. */
export const pocketFillStayDown = (fill: PocketParams['fillStrategy'], pocket: Pick<PocketParams, 'stayDownLift'>) =>
  fill === 'outside_in' ? { stayDown: true, stayDownLift: pocket.stayDownLift ?? 1.0 } : { stayDown: false }

/** The draft with the seeds its type takes on opening (before any tool). */
function withTypeSeeds(draft: StoredOperation): StoredOperation {
  const passes = recordOf(draft.passes) as unknown as PassParams
  const linking = recordOf(draft.linking) as unknown as LinkingParams
  if (draft.type === 'adaptive_clearing_2d') return { ...draft, passes: adaptiveTypePasses(passes) }
  if (draft.type === 'bore') {
    const seeds = boreSeeds(undefined, passes)
    return { ...draft, passes: seeds.passes, linking: { ...linking, entryType: seeds.entryType } }
  }
  if (draft.type === 'pocket_2d') return withPocketFill(draft)
  return draft
}

function withPocketFill(draft: StoredOperation): StoredOperation {
  const params = recordOf(draft.params) as unknown as PocketParams
  const linking = recordOf(draft.linking) as unknown as LinkingParams
  return { ...draft, linking: { ...linking, entryType: pocketFillEntry(params.fillStrategy, linking.entryType) },
    params: { ...params, ...pocketFillStayDown(params.fillStrategy, params) } }
}

/** The draft with the seeds its tool gives. */
function withToolSeeds(draft: StoredOperation, tool: Tool | undefined): StoredOperation {
  if (!tool) return draft.type === 'bore' ? withTypeSeeds(draft) : draft
  const passes = recordOf(draft.passes) as unknown as PassParams
  switch (draft.type) {
    case 'pocket_2d': return { ...draft, passes: { ...passes, stepover: pocketToolStepover(tool) } }
    case 'face': {
      const seeds = faceToolSeeds(tool)
      return { ...draft, passes: { ...passes, stepover: seeds.stepover }, params: { ...recordOf(draft.params), passExtension: seeds.passExtension } }
    }
    case 'adaptive_clearing_2d': return { ...draft, passes: { ...passes, stepover: adaptiveToolStepover(tool) } }
    case 'bore': {
      const seeds = boreSeeds(tool, passes)
      return { ...draft, passes: seeds.passes, linking: { ...recordOf(draft.linking), entryType: seeds.entryType } }
    }
    case 'contour_2d': {
      const seeded = contourToolPasses(tool, passes)
      return withContourStrategy({ ...draft, passes: seeded }, contourStrategyOf(draft),
        { stockToLeave: seeded.stockToLeave, finishPasses: seeded.finishPasses })
    }
    default: return draft
  }
}

/** The stock to leave and finish passes a Contour draft was last given (by its tool or by hand).
 *  The dialog keeps them beside its strategy and emits through contourPassParamsForMode at save;
 *  the draft keeps them here and its passes are always what the strategy emits. */
interface ContourPassMemory { readonly stockToLeave: number; readonly finishPasses: number }
const contourMemoryOf = (draft: StoredOperation): ContourPassMemory => {
  const memory = draft.contourPassMemory as ContourPassMemory | undefined
  const passes = recordOf(draft.passes)
  return memory ?? { stockToLeave: Number(passes.stockToLeave ?? 0), finishPasses: Number(passes.finishPasses ?? 0) }
}
const contourStrategyOf = (draft: StoredOperation): ContourCuttingStrategy =>
  deriveContourMode(recordOf(draft.passes) as { stockToLeave?: number; finishPasses?: number },
    recordOf(draft.params).contourFinishMode as 'final' | 'each_stepdown' | undefined)

function withContourStrategy(draft: StoredOperation, strategy: ContourCuttingStrategy, memory: ContourPassMemory): StoredOperation {
  const emitted = contourPassParamsForMode(strategy, memory)
  const params = { ...recordOf(draft.params) }
  if (emitted.contourFinishMode) params.contourFinishMode = emitted.contourFinishMode
  else delete params.contourFinishMode
  return { ...draft, params, contourPassMemory: memory,
    passes: { ...recordOf(draft.passes), stockToLeave: emitted.stockToLeave, finishPasses: emitted.finishPasses } }
}

const schemaOfDraft = (draft: StoredOperation): OpSchema | undefined =>
  schemaFor(String(draft.type ?? draft.kind ?? ''))

/** One edit of a draft: the schema's stored change with the dialog's own linked edits (a new
 *  operation), plus what choosing a tool re-seeds (the feed seed and the stepover the schema
 *  takes from the tool) and what choosing a source clears (the picked loops). */
export function editDraftValue(draft: StoredOperation, key: string, value: ParamValue): StoredOperation {
  const schema = schemaOfDraft(draft)
  if (key === 'name') return { ...draft, name: value }
  if (!schema) return draft
  if (draft.type === 'contour_2d' && key === 'contour.strategy') {
    // the dialog's strategy select: a roughing strategy seeds 0.3 mm on the wall when none is set
    const memory = contourMemoryOf(draft)
    const rough = value !== 'cut_at_geometry' && !(memory.stockToLeave > 0)
    return withContourStrategy(draft, value as ContourCuttingStrategy, rough ? { ...memory, stockToLeave: 0.3 } : memory)
  }
  let next: StoredOperation = { ...draft, ...applyEdit(schema, draft, key, value, { creating: true }) }
  if (draft.type === 'contour_2d' && (key === 'passes.stockToLeave' || key === 'passes.finishPasses')) {
    const field = key === 'passes.stockToLeave' ? 'stockToLeave' : 'finishPasses'
    next = withContourStrategy(next, contourStrategyOf(draft), { ...contourMemoryOf(draft), [field]: Number(value) })
  }
  if (key === 'toolId') {
    const tool = state().toolLibrary.find(t => t.id === value)
    next = { ...next, feedrateOverride: defaultFeedrateOverride(tool, state().project.machine) }
    for (const [seeded, seedValue] of Object.entries(seedFor(schema, tool))) {
      next = { ...next, ...applyEdit(schema, next, seeded, seedValue, { creating: true }) }
    }
    next = withToolSeeds(next, tool)
  }
  if (key === 'params.fillStrategy' && next.type === 'pocket_2d') next = withPocketFill(next)
  // WO-3388: the person's own Break through is kept from here on (the window's setByUser)
  if (key === 'params.breakthroughMm' && next.type === 'drill') next = { ...next, [BREAKTHROUGH_BY_USER]: true }
  // WO-3388 slice 5: a Chamfer datum the person sets is theirs (the window's chamferDatumChosen)
  if ((key === 'params.heightReference' || key === 'params.planeOffset') && next.type === 'chamfer') {
    next = { ...next, [HEIGHT_PLAN]: { ...recordOf(next[HEIGHT_PLAN]), datumOwner: 'user' } }
  }
  // WO-3388 slice 6: the card's Reference plane and Z offset move the stored heights as the
  // window's do (its setOpHeightReference / setOpPlaneOffset), read against the params before the edit
  if ((key === 'params.heightReference' || key === 'params.planeOffset') && CARD_REFERENCE_TYPES.has(String(next.type))) {
    const type = next.type as HeightRefOpType
    const before = recordOf(draft.params) as Parameters<typeof deriveHeightRefUpdate>[2]
    const heights = recordOf(draft.heights) as unknown as Parameters<typeof deriveHeightRefUpdate>[1]
    const patch = key === 'params.heightReference'
      ? deriveHeightRefUpdate(type, heights, before, value as never).heights
      : deriveHeightPlaneOffsetUpdate(type, heights, before, (before.heightReference ?? 'geometry_face') as never, Number(value))
    next = { ...next, heights: { ...recordOf(next.heights), ...patch } }
  }
  // WO-3388 slice 7: a surface picked on the card is the window's datum pick: the reference becomes
  // the picked surface (its setOpHeightReferenceAny('picked_plane')), and a Chamfer's datum is the person's
  if (key === DATUM_KEY && CARD_REFERENCE_TYPES.has(String(next.type)) && Array.isArray(value) && value.length > 0) {
    const before = recordOf(draft.params) as Parameters<typeof deriveHeightRefUpdate>[2]
    const heights = recordOf(draft.heights) as unknown as Parameters<typeof deriveHeightRefUpdate>[1]
    next = { ...next, heights: { ...recordOf(next.heights), ...deriveHeightRefUpdate(next.type as HeightRefOpType, heights, before, 'picked_plane').heights } }
    if (next.type === 'chamfer') next = { ...next, [HEIGHT_PLAN]: { ...recordOf(next[HEIGHT_PLAN]), datumOwner: 'user' } }
  }
  if (key === 'params.geometryId') {
    const id = String(value ?? '')
    const loops = initialLoops(next, id)
    next = withDraftLoops(next, loops)
    // M3 B11 (audit round 3, P2): a source with none picked machines every eligible loop, as the
    // card's chip counts them ("1 of 1 loops"), so Create does not then ask for a loop. A Drill on a
    // solid is the exception: the solid's loops are faces picked for other operations, not holes;
    // the card's Find holes picks those.
    const solid = state().project.geometry.find(g => g.id === id)?.type === 'brep'
    if (id !== '' && loops.length === 0 && next.type !== 'bore' && !(next.type === 'drill' && solid)) next = { ...next, userClearedLoops: false }
    next = withDraftFlatHeights(next)
  }
  return next
}

// ─────────────────────────────────────────────────────────────── heights for a 2D part
// Design parts D4: an outline, pocket or 2D adaptive on a 2D part (flat curves, or a Design part
// with no body) has no part height to start from. Picking one starts the cut at the stock top and
// takes it through the stock bottom; the card's Top and Bottom picks change either edge. The picks
// ride on the draft (`flatHeights`) and become the operation's Top/Bottom Height rows when it is
// built. A draft on anything else carries none, so nothing changes for it.

export { flatPickValue, type FlatHeightAt, type FlatPartHeights } from '../../lib/project/flatPartHeights'

/** The draft's 2D-part heights, if it has them. */
export function draftFlatHeights(draft: StoredOperation, bottomWcsMm?: number): FlatPartHeights | undefined {
  const flat = (draft as { flatHeights?: FlatPartHeights }).flatHeights
  if (!flat) return undefined
  const plan = currentHeightPlan(draft)
  return plan.mode && plan.mode !== AUTO_MODE
    ? { ...flat, bottom: flatBottomFromPlan(draft) ?? { at: 'height', valueMm: bottomWcsMm ?? Number(recordOf(draft.heights).bottomHeight ?? 0) } }
    : flat
}

/** B1: the end condition and the flat-part Bottom row describe the same cut. Never let a
 *  default (or an earlier manual Bottom) replace the end the person just authored. */
function flatBottomFromPlan(op: StoredOperation): FlatHeightPick | undefined {
  const plan = currentHeightPlan(op)
  if (plan.mode === 'explicit_depth' && typeof plan.explicitTargetWcsMm === 'number') {
    return { at: 'height', valueMm: plan.explicitTargetWcsMm }
  }
  if (plan.mode === 'stock_bottom') return { at: 'stock_bottom', valueMm: 0 }
  if (plan.mode === 'through_stock') return { at: 'stock_bottom', valueMm: -Number(plan.throughAllowanceMm ?? 0.5) }
  return undefined
}

/** A Bottom-row edit takes authority back from the previous end condition. */
function planForFlatBottom(opType: string, bottom: FlatHeightPick): Record<string, ParamValue> {
  if (bottom.at === 'height') return { mode: 'explicit_depth', explicitTargetWcsMm: bottom.valueMm }
  if (bottom.at === 'stock_bottom' && bottom.valueMm <= 0) {
    return opType === 'contour_2d' && bottom.valueMm === 0
      ? { mode: 'stock_bottom' }
      : { mode: 'through_stock', throughAllowanceMm: -bottom.valueMm }
  }
  return { mode: AUTO_MODE }
}

/** Whether this operation's picked geometry is a 2D part it takes heights for. */
export function cutsFlatPart(opType: string, geometryId: unknown): boolean {
  if (!FLAT_PART_HEIGHT_TYPES.has(opType) || typeof geometryId !== 'string' || geometryId === '') return false
  return isFlatPartGeometry(state().project.geometry.find(g => g.id === geometryId))
}

/** The draft after its geometry changed: a 2D part starts on the 2D defaults (the person's own
 *  picks stay); anything else drops them. */
function withDraftFlatHeights(draft: StoredOperation): StoredOperation {
  const { flatHeights, ...rest } = draft as StoredOperation & { flatHeights?: FlatPartHeights }
  if (!cutsFlatPart(String(draft.type), recordOf(draft.params).geometryId)) return rest as StoredOperation
  return { ...rest, flatHeights: flatHeights?.byUser ? flatHeights : flatPartHeightDefaults() }
}

/** The draft with the person's Top/Bottom picks. */
export function withDraftFlatPicks(draft: StoredOperation, heights: Omit<FlatPartHeights, 'byUser'>, edge?: 'top' | 'bottom'): StoredOperation {
  if (!draftFlatHeights(draft)) return draft
  return { ...draft, flatHeights: { top: { ...heights.top }, bottom: { ...heights.bottom }, byUser: true },
    ...(edge === 'top' ? {} : { [HEIGHT_PLAN]: planForFlatBottom(String(draft.type), heights.bottom) }) }
}

/** A stored operation's 2D-part picks, read from its Top/Bottom Height rows. */
export function storedFlatHeights(op: StoredOperation, bottomWcsMm?: number): FlatPartHeights | undefined {
  if (!cutsFlatPart(String(op.type), recordOf(op.params).geometryId)) return undefined
  const overrides = operatorPlaneOverridesFromState(op.smartHeight)
  const paired = flatPartHeightsFromOverrides(overrides)
  if (paired) return paired
  // Re-authoring a stored end removes its Bottom override. Keep the Top row editable and
  // show the formula's end in Bottom; a Top edit must not recreate the discarded override.
  if (!overrides.top || overrides.bottom) return undefined
  const top = flatPartHeightsFromOverrides({ ...overrides, bottom: { reference: 'wcs_plane', offsetMm: 0, owner: { kind: 'operation_policy' } } })
  if (!top) return undefined
  return { ...top, bottom: flatBottomFromPlan(op) ?? { at: 'height', valueMm: bottomWcsMm ?? Number(recordOf(op.heights).bottomHeight ?? 0) } }
}

/** The person's Top/Bottom picks on a stored operation on a 2D part: its Top/Bottom Height rows,
 *  marked outdated, one undo step. */
export function editStoredFlatHeights(setupId: string, opId: string, heights: Omit<FlatPartHeights, 'byUser'>, edge?: 'top' | 'bottom'): void {
  const op = setupById(setupId)?.operations.find(o => o.id === opId)
  if (!op || !cutsFlatPart(op.type, recordOf(op.params).geometryId)) return
  const picks = flatPartPlaneOverrides({ ...heights, byUser: true })
  let patch: Partial<Operation> = {}
  let smartHeight = op.smartHeight
  if (edge !== 'top') {
    const rebuilt = reauthoredOperation(setupId, op, draft => ({ ...draft, [HEIGHT_PLAN]: planForFlatBottom(op.type, heights.bottom) }), true)
    if ('refused' in rebuilt) return
    patch = rebuilt.patch
    smartHeight = patch.smartHeight
  }
  const overrides = edge === 'top' ? { ...operatorPlaneOverridesFromState(smartHeight), top: picks.top } : picks
  state().pushHistory()
  state().updateOperation(setupId, opId, { ...patch, smartHeight: withOperatorPlaneOverrides(smartHeight, overrides), ...STALE })
}

/** The values a new operation takes from its tool (the schema's seed: a Pocket's 35% stepover). */
// WO-2211: a 3D schema seeds its stepover from the tool's library stepover, as the window does
const seedFor = (schema: OpSchema, tool: Tool | undefined): ParamValues => (tool
  ? seedValues(schema, { toolDiameter: tool.diameter, libraryStepoverMm: toolLibraryStepoverMm(tool) } as Op3dContext)
  : {})

/** The dialog's setGeoId: a new Pocket on a sketch starts with every closed loop picked; every
 *  other type starts with none picked (and machines every eligible loop). */
function initialLoops(draft: StoredOperation, geometryId: string): string[] {
  const geometry = state().project.geometry.find(g => g.id === geometryId)
  // C-03 (workflow review): a Drill on a flat drawing starts on its round holes, one per centre
  if (draft.type === 'drill') return isFlatPartGeometry(geometry) ? flatDrillHoleIds(geometry!) : []
  if (draft.type === 'bore') return (geometry?.loops ?? []).filter(isCircularBoreLoop).map(loop => loop.id)
  if (draft.type !== 'pocket_2d') return []
  if (geometry?.type !== 'curves_2d') return []
  return (geometryForOperation(geometry, 'pocket_2d').loops ?? []).filter(loop => loop.closed).map(loop => loop.id)
}

/** The draft with these loops picked (the dialog's loop list). */
/** WO-3388: a new Drill's draft field saying the person set Break through (never stored). */
export const BREAKTHROUGH_BY_USER = 'breakthroughByUser'

/** WO-3388 (WO-2516 on the card): the Break through a new Drill starts with, from the holes it
 *  drills, as the window's useDrillBreakThroughDefault sets it: the picked holes when the plan
 *  ends on them (0.5 mm when every hole runs through), else the end compared with the stock
 *  bottom. A default, never an override: the person's own value stays (BREAKTHROUGH_BY_USER), and
 *  a draft whose end is a flat part's Bottom pick, or that cannot be built yet, is left as it is. */
export function withDrillBreakThroughStart(setupId: string, draft: StoredOperation): StoredOperation {
  if (draft.type !== 'drill' || draft[BREAKTHROUGH_BY_USER] === true || draftFlatHeights(draft)) return draft
  const setup = setupById(setupId)
  if (!setup) return draft
  let built: Built
  try { built = buildOperationFromDraft(setupId, draft, 'breakthrough-start') } catch { return draft }
  const intent = storedHeightIntent(built.op as unknown as StoredOperation)
  if (!intent) return draft
  const project = state().project
  const loopIds = Array.isArray((built.op.params as { loopIds?: unknown }).loopIds) ? (built.op.params as { loopIds: string[] }).loopIds : []
  let start: DrillBreakThroughDefault | undefined
  if (intent.policy.variant === 'detected_features') {
    start = drillBreakThroughDefault({ mode: 'detected_features', holesThrough: drillPickedHolesThrough(drillAuthoringSources(draft), loopIds) })
  } else {
    const plan = recordOf(draft[HEIGHT_PLAN])
    const end = typeof plan.explicitEndWcsMm === 'number' ? plan.explicitEndWcsMm : recordOf(draft.heights).bottomHeight
    const stockId = setupProvenStockId(setup, project)
    const bounds = stockId ? smartHeightStockBounds(project, stockId) : null
    start = drillBreakThroughDefault({ mode: 'explicit_depth', bottomWcsMm: typeof end === 'number' ? end : undefined,
      stockBottomWcsMm: bounds ? bounds.min.z - setup.wcs.origin.z : undefined })
  }
  const params = recordOf(draft.params)
  if (start === undefined || params.breakthroughMm === start.breakthroughMm) return draft
  return { ...draft, params: { ...params, breakthroughMm: start.breakthroughMm } }
}

/** The sources a Drill's height authority reads (buildOperationFromDraft's `authoring`). */
function drillAuthoringSources(draft: StoredOperation): ImportedGeometry[] {
  const project = state().project
  const geometryId = String(recordOf(draft.params).geometryId ?? '')
  if (!geometryId) return []
  const sources = resolveOpGeometrySources(project.geometry, geometryId, 'drill')
  const row = project.geometry.find(g => g.id === geometryId)
  return sources.length === 0 && row && isModelOriginGeometry(row) ? [row] : sources
}

export function withDraftLoops(draft: StoredOperation, loopIds: readonly string[]): StoredOperation {
  const params = recordOf(draft.params)
  return { ...draft, params: { ...params, loopIds: [...loopIds] }, userClearedLoops: loopIds.length === 0 }
}

/** M3 B11: the draft with a face picked on the part as its bottom of cut, as the dialog's face pick
 *  sets it (setSelectedBottom): the selected face's height, with the bottom's intent following it. */
export function withDraftFloor(draft: StoredOperation, setupId: string, faceZ: number): StoredOperation {
  const setup = state().project.setups.find(s => s.id === setupId)
  const heights = draft.heights as HeightParams | undefined
  if (!setup || !heights) return draft
  const next: HeightParams = { ...heights, bottomHeightMode: 'selected_face', selectedFaceZ: faceZ, bottomHeight: faceZ - setup.wcs.origin.z }
  return { ...draft, heights: { ...next, heightIntent: heightIntentAfterReferenceEdit(next, 'bottom', 'selected_feature_bottom', 0) } }
}

/** Review C-15: the draft's bottom of cut at the part bottom (an outside profile of a part's top face
 *  goes down the part's walls; the face is where it starts, not its floor). */
export function withDraftModelBottom(draft: StoredOperation): StoredOperation {
  const heights = draft.heights as HeightParams | undefined
  if (!heights) return draft
  const next: HeightParams = { ...heights, bottomHeightMode: 'model_bottom' }
  delete (next as { selectedFaceZ?: number }).selectedFaceZ
  return { ...draft, [HEIGHT_PLAN]: { ...recordOf(draft[HEIGHT_PLAN]), mode: 'model_bottom' },
    heights: { ...next, heightIntent: heightIntentAfterReferenceEdit(next, 'bottom', 'model_bottom', 0) } }
}

// ─────────────────────────────────────────────────────────────── geometry

/** The solids a 3D operation's Part field offers: mesh, B-rep and model rows, by id and name. */
export function solidChoices(): readonly { readonly id: string; readonly name: string }[] {
  return state().project.geometry
    .filter(g => g.type === 'mesh' || g.type === 'brep' || g.type === 'model')
    .map(g => ({ id: g.id, name: g.name }))
}

const is3dType = (type: string): boolean => isFinish3dType(type) || type === 'adaptive_3d'

export interface GeometryChoice {
  readonly id: string
  readonly name: string
  /** The loops this operation type can pick on the source, in the dialog's list. */
  readonly loops: readonly { readonly id: string; readonly closed: boolean; readonly name?: string }[]
}

/** The 2D sources the dialog's geometry list offers for this type (sketches and imported curves
 *  with loops). Model bodies, B-rep faces and mesh chains are picked in the full editor. */
export function geometryChoices(opType: string, values: ParamValues = {}): readonly GeometryChoice[] {
  const pickable = loopFilter(opType, values)
  return state().project.geometry
    // WO-3388 step 3: an STL is a source for the types that cut its edge chains (the window's own
    // admission), before its chains are loaded too: choosing it loads them (loadSourceChains); slice
    // 2: a modelled part is a Drill source once its holes are found (the window's Detect holes)
    // slice 4: a Bore's bores found on a modelled part bind on the draft, not as the part's loops, so
    // the part stays the chosen source while its draft names it
    .filter(g => g.type === 'curves_2d' || ((g.loops ?? []).length > 0 && (g.type !== 'model' || opType === 'drill' || SECTION_PROFILE_TYPES.has(opType))) || isChainStl(g, opType)
      || (g.type === 'model' && opType === 'bore' && values['params.geometryId'] === g.id))
    .map(g => ({ id: g.id, name: g.name, loops: (geometryForOperation(g, opType as never).loops ?? []).filter(pickable).map(l => ({ id: l.id, closed: l.closed, ...(opType === 'bore' && l.name?.trim() ? { name: l.name } : {}) })) }))
}

/** Slice 4: the profile types a modelled part's section feeds (the window's model Section at Z). */
const SECTION_PROFILE_TYPES: ReadonlySet<string> = new Set(['face', 'contour_2d', 'pocket_2d', 'adaptive_clearing_2d'])
const isHoleStl = (g: ImportedGeometry, opType: string): boolean =>
  g.type === 'mesh' && g.format === 'stl' && meshFeatureTargetAdmission(opType as Operation['type']) === 'holes'
const isChainStl = (g: ImportedGeometry, opType: string): boolean =>
  (g.type === 'mesh' && g.format === 'stl' && operationAcceptsMeshEdgeChains(opType as Operation['type'])) || isHoleStl(g, opType)

/** WO-3388 step 3: an STL chosen for a Contour, Pocket or 2D Adaptive clearing has its edge chains
 *  loaded, as the window loads them on choosing it (loadMeshEdgeChains); follow-up slice 1: one
 *  chosen for a Drill or Bore has its holes detected (loadMeshFeatureTargets, WO-2859). True when
 *  it loaded them; a load that fails throws its own message. */
export async function loadSourceChains(geoId: string, opType: string): Promise<boolean> {
  const g = state().project.geometry.find(x => x.id === geoId)
  if (!g || !isChainStl(g, opType) || (geometryForOperation(g, opType as never).loops ?? []).length > 0) return false
  if (isHoleStl(g, opType)) await state().loadMeshFeatureTargets(geoId)
  else await state().loadMeshEdgeChains(geoId)
  return true
}

function loopFilter(opType: string, values: ParamValues) {
  // The owner 11-27: a Chamfer can run along an open path, on the side the operator picks
  if (opType === 'engrave' || opType === 'chamfer') return () => true
  if (opType === 'contour_2d') return (l: { closed: boolean }) => (values['params.pathType'] === 'open' ? !l.closed : l.closed)
  return (l: { closed: boolean }) => l.closed
}

// ─────────────────────────────────────────────────────────────── create-time height authority
// The Smart Height a new operation is stored with. The New Operation dialog (NewOperationModalBody)
// and the Operation card both call these: one builder per type, so the two cannot disagree. The
// bodies are the dialog's own *HeightAuthorityForDraft builders, with their inputs passed in.

type SmartHeight = Operation['smartHeight']
type SafetyIntent = Parameters<typeof buildFaceSmartHeightIntent>[0]['safetyIntent']
interface AuthorityBase { readonly setupId: string; readonly safetyIntent: SafetyIntent }
type UiDatum = Parameters<typeof intentReferenceForUiReference>[0]
const intentDatum = (reference: UiDatum, plane: HeightPlaneName) =>
  intentReferenceForUiReference(reference, plane) as Exclude<HeightReference, HeightPlaneName>
const refusalText = (refusals: readonly { message: string }[]) => refusals.map(refusal => refusal.message).join(' ')

/** C-02 (workflow review): how far below the stock top a Face with no model to stop at cuts. */
export const FACE_SKIM_MM = 0.5

/** Where a new Face ends (WCS mm). Over a model: the model top (WO-2694). Over a stock holding a
 *  flat drawing (DXF, SVG, sketch) and no model: a skim, the stock top less FACE_SKIM_MM, never the
 *  setup's default end, which on a flat import's 5 mm blank faced the whole blank away (C-02). Over
 *  a stock holding no part, or with no provable stock, the setup's default end (`fallback`) stays:
 *  WO-3380 narrowed the skim to flat drawings, and the full editor's faceSkimEndWcs is that rule. */
export function newFaceEndWcs(project: Project, setup: Setup, fallback: number): number {
  const stockId = setupProvenStockId(setup, project)
  if (!stockId) return fallback
  const modelTop = smartHeightModelTop(project, stockId)
  if (modelTop) return modelTop.modelTopMachineMm - setup.wcs.origin.z
  return faceSkimEndWcs(project, setup) ?? fallback
}

export function faceCreateAuthority(i: AuthorityBase & {
  readonly draft: FaceSmartHeightDraft; readonly targetGeometryIds: string[]; readonly stockId: string | undefined
}): SmartHeight {
  return {
    kind: 'smart_v2' as const,
    intent: buildFaceSmartHeightIntent({
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      mode: i.draft.mode,
      geometryIds: i.draft.mode === 'target_face' ? i.targetGeometryIds : undefined,
      stockId: i.draft.mode !== 'target_face' ? i.stockId : undefined,
      explicitTargetWcsMm: i.draft.mode === 'explicit_depth' ? i.draft.explicitTargetWcsMm : undefined,
    }),
  }
}

type PlanarInput = Parameters<typeof buildPlanarRoughSmartHeightIntent>[0]

export function planarStockCreateAuthority(i: AuthorityBase & {
  readonly operationType: PlanarInput['operationType']; readonly stockId: string | undefined
}) {
  if (!i.stockId) {
    throw new Error(tx('NewOperationModalBody.Smart_stock_roughing_requires_one_proven_stock_assigned_to'))
  }
  return {
    kind: 'smart_v2' as const,
    intent: buildPlanarRoughSmartHeightIntent({
      setupId: i.setupId, operationType: i.operationType, safetyIntent: i.safetyIntent, mode: 'stock_rough', stockId: i.stockId,
    }),
  }
}

export function planarGeometryCreateAuthority(i: AuthorityBase & {
  readonly operationType: PlanarInput['operationType']
  readonly mode: PlanarInput['mode']
  /** The one boundary geometry, or none. */
  readonly scopeGeometryId: string | undefined
  /** The pick is All parts (its own refusal). */
  readonly allParts: boolean
  readonly planeOffset: number | undefined
  /** The explicit target, asked only for an explicit depth. */
  explicitTargetWcsMm(): number | undefined
}) {
  if (!i.scopeGeometryId) {
    throw new Error(i.allParts
      ? tx('NewOperationModalBody.Smart_geometry_bound_roughing_under_All_Parts_needs_a')
      : tx('NewOperationModalBody.Smart_geometry_bound_roughing_requires_one_selected_boundary_geometry'))
  }
  return {
    kind: 'smart_v2' as const,
    intent: buildPlanarRoughSmartHeightIntent({
      setupId: i.setupId,
      operationType: i.operationType,
      safetyIntent: i.safetyIntent,
      mode: i.mode,
      geometryIds: [i.scopeGeometryId],
      throughAllowanceMm: i.mode === 'through_stock' ? Math.max(0, -(i.planeOffset ?? 0)) : undefined,
      explicitTargetWcsMm: i.mode === 'explicit_depth' ? i.explicitTargetWcsMm() : undefined,
    }),
  }
}

export function drillBoreCreateAuthority(i: AuthorityBase & {
  readonly operationType: 'drill' | 'bore'
  readonly geometries: ImportedGeometry[]
  readonly selectedLoopIds: string[]
  readonly draft: DrillBoreSmartHeightDraft
  readonly perFeatureEndOverridesWcsMm: Parameters<typeof buildDrillBoreAuthoringIntent>[0]['perFeatureEndOverridesWcsMm']
}): SmartHeight {
  return {
    kind: 'smart_v2',
    intent: buildDrillBoreAuthoringIntent({
      operationType: i.operationType,
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      geometries: i.geometries,
      selectedLoopIds: i.selectedLoopIds,
      draft: i.draft,
      perFeatureEndOverridesWcsMm: i.perFeatureEndOverridesWcsMm,
    }),
  }
}

export function contourCreateAuthority(i: AuthorityBase & {
  readonly sourceGeometries: ImportedGeometry[]; readonly selectedIds: string[]; readonly draft: ContourSmartHeightDraft
}): SmartHeight {
  const geometryIds = i.sourceGeometries
    .filter(geometry => (geometry.loops ?? []).some(loop => i.selectedIds.includes(loop.id)))
    .map(geometry => geometry.id)
  if (geometryIds.length === 0 && i.sourceGeometries.length === 1) {
    geometryIds.push(i.sourceGeometries[0].id)
  }
  if (geometryIds.length === 0) {
    throw new Error(tx('NewOperationModalBody.Contour_Smart_Height_requires_selected_machining_geometry'))
  }
  let features
  if (i.draft.mode === 'selected_feature') {
    const derived = deriveContourFeatureBindings(i.sourceGeometries, i.selectedIds)
    if (!derived.ok) throw new Error(refusalText(derived.refusals))
    features = derived.bindings.map(binding => binding.feature)
  }
  return {
    kind: 'smart_v2',
    intent: buildContourSmartHeightIntent({
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      mode: i.draft.mode,
      geometryIds: i.draft.mode === 'selected_feature' ? undefined : geometryIds,
      features,
      explicitTargetWcsMm: i.draft.mode === 'explicit_depth' ? i.draft.explicitTargetWcsMm : undefined,
      throughAllowanceMm: i.draft.mode === 'through_stock' ? i.draft.throughAllowanceMm : undefined,
    }),
  }
}

export function threadMillCreateAuthority(i: AuthorityBase & {
  readonly params: ThreadMillParams; readonly sourceGeometries: ImportedGeometry[]; readonly loopIds: string[]
}): SmartHeight {
  const threadMill = i.params
  const detected = threadMill.geometrySource === 'cylinder'
  let features
  let geometryIds: string[] | undefined
  if (detected) {
    const derived = deriveThreadMillFeatureBindings(i.sourceGeometries, i.loopIds)
    if (!derived.ok) throw new Error(refusalText(derived.refusals))
    features = derived.bindings.map(binding => ({
      loopId: binding.loopId,
      featureKind: binding.featureKind,
      feature: { ...binding.feature },
      // Physical values are validated during authoring. Runtime rebinds the
      // stable feature and performs the model-aware frame conversion again.
      topMachineMm: binding.topMm,
      floorMachineMm: binding.floorMm,
      fingerprint: binding.evidenceFingerprint,
    }))
  } else {
    geometryIds = i.sourceGeometries
      .filter(geometry => (geometry.loops ?? []).some(loop => i.loopIds.includes(loop.id)))
      .map(geometry => geometry.id)
    if (geometryIds.length === 0 && i.sourceGeometries.length === 1) {
      geometryIds.push(i.sourceGeometries[0].id)
    }
    if (geometryIds.length === 0) {
      throw new Error(tx('NewOperationModalBody.Thread_Mill_Smart_Height_requires_selected_machining_geometry'))
    }
  }
  const datumPlane: HeightPlaneName =
    threadMill.threadKind === 'external' && (threadMill.externalReference ?? 'top') === 'base' ? 'bottom' : 'top'
  return {
    kind: 'smart_v2',
    intent: buildThreadMillSmartHeightIntent({
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      source: detected ? 'detected_feature' : 'explicit_band',
      threadKind: threadMill.threadKind,
      externalReference: threadMill.externalReference,
      threadDepthMm: threadMill.threadDepth ?? 0,
      planeOffsetMm: threadMill.planeOffset ?? 0,
      datumReference: detected ? undefined : intentDatum(threadMill.heightReference ?? 'geometry_face', datumPlane),
      features,
      geometryIds,
    }),
  }
}

export function chamferCreateAuthority(i: AuthorityBase & {
  readonly params: ChamferParams; readonly sourceGeometries: ImportedGeometry[]; readonly loopIds: readonly string[]
  readonly datumOwner: 'policy' | 'user'
}): SmartHeight {
  const derived = deriveChamferEdgeBindings(i.sourceGeometries, [...i.loopIds])
  if (!derived.ok) throw new Error(refusalText(derived.refusals))
  return {
    kind: 'smart_v2',
    intent: buildChamferSmartHeightIntent({
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      datumReference: intentDatum(i.params.heightReference ?? 'geometry_face', 'top'),
      datumOffsetMm: i.params.planeOffset ?? 0,
      datumOwner: i.datumOwner,
      chamferWidthMm: i.params.chamferWidth,
      tipOffsetMm: i.params.tipOffset,
      features: derived.bindings.map(binding => ({
        loopId: binding.loopId,
        feature: { ...binding.feature },
        fingerprint: binding.evidenceFingerprint,
      })),
    }),
  }
}

export function engraveCreateAuthority(i: AuthorityBase & {
  readonly params: EngraveParams; readonly explicitDepthMm: number; readonly followSurface: boolean
  readonly sourceGeometries: ImportedGeometry[]; readonly loopIds: readonly string[]
}): SmartHeight {
  const engrave = i.params
  return {
    kind: 'smart_v2',
    intent: buildEngraveSmartHeightIntent({
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      datumReference: intentDatum(engrave.heightReference ?? 'geometry_face', 'top'),
      datumOffsetMm: engrave.planeOffset ?? 0,
      axialOffsetMm: engrave.axialOffset,
      depth: engrave.useWidthForDepth
        ? { kind: 'line_width', targetLineWidthMm: engrave.targetLineWidth }
        : { kind: 'explicit', depthMm: i.explicitDepthMm },
      ...(i.followSurface ? { followSurface: true } : {}),
      scope: {
        geometryIds: i.sourceGeometries.map(geometry => geometry.id),
        loopIds: [...i.loopIds],
        includeOpen: engrave.includeOpen,
        includeClosed: engrave.includeClosed,
      },
    }),
  }
}

export function vcarveCreateAuthority(i: AuthorityBase & {
  readonly params: VCarveParams; readonly sourceGeometries: ImportedGeometry[]; readonly loopIds: readonly string[]
  readonly flatDepth?: { kind: 'explicit'; depthMm: number } | { kind: 'tool_limit' }
}): SmartHeight {
  const vcarve = i.params
  return {
    kind: 'smart_v2',
    intent: buildVCarveSmartHeightIntent({
      setupId: i.setupId,
      safetyIntent: i.safetyIntent,
      datumReference: intentDatum(vcarve.heightReference ?? 'stock_top', 'top'),
      datumOffsetMm: vcarve.planeOffset ?? 0,
      startDepthMm: vcarve.startDepthMm,
      flatDepth: i.flatDepth ?? (vcarve.flatDepthMm !== undefined
        ? { kind: 'explicit', depthMm: vcarve.flatDepthMm }
        : { kind: 'tool_limit' }),
      scope: {
        geometryIds: i.sourceGeometries.map(geometry => geometry.id),
        loopIds: [...i.loopIds],
      },
    }),
  }
}


/** The 3D finishes whose height is the target surface with an optional finish depth. */
export type Finish3dType = 'parallel_3d' | 'steep_shallow_3d' | 'scallop_3d' | 'pencil_3d' | 'waterline_3d'
const FINISH_3D_BUILDERS: Record<Finish3dType, typeof buildParallel3dSmartIntent> = {
  parallel_3d: buildParallel3dSmartIntent,
  steep_shallow_3d: buildSteepShallow3dSmartIntent,
  scallop_3d: buildScallop3dSmartIntent,
  pencil_3d: buildPencil3dSmartIntent,
  waterline_3d: buildWaterline3dSmartIntent,
}
export const isFinish3dType = (type: string): type is Finish3dType => type in FINISH_3D_BUILDERS

export function finish3dCreateAuthority(i: AuthorityBase & {
  readonly type: Finish3dType; readonly partId: string | undefined; readonly finishDepthMm: number | undefined
}) {
  return {
    kind: 'smart_v2' as const,
    intent: FINISH_3D_BUILDERS[i.type]({
      setupId: i.setupId,
      geometryIds: i.partId ? [i.partId] : [],
      safetyIntent: i.safetyIntent,
      finishDepthMm: i.finishDepthMm,
    }),
  }
}

export function adaptive3dCreateAuthority(i: AuthorityBase & { readonly partId: string | undefined; readonly draft: Adaptive3dHeightDraft }) {
  return {
    kind: 'smart_v2' as const,
    intent: buildAdaptive3dSmartIntent({
      setupId: i.setupId,
      geometryIds: i.partId ? [i.partId] : [],
      safetyIntent: i.safetyIntent,
      mode: i.draft.mode,
      boundedBand: i.draft.mode === 'bounded_band' ? i.draft : undefined,
    }),
  }
}

// ─────────────────────────────────────────────────────────────── building

/** Thrown with the reason the dialog gives when a draft cannot be stored yet. */
export class DraftNotReady extends Error {}

interface Built { readonly op: Operation; readonly facts: Partial<OperationAuthoringFacts> }

/** The operation the dialog stores for a draft (its handleCreate, default height path). */
/** WO-3388: the Contour Target End choices the card offers (the window's own list). */
const CONTOUR_PLAN_MODES = ['selected_feature', 'stock_bottom', 'through_stock', 'model_bottom', 'explicit_depth'] as const

/** G10: the Adaptive 3D height draft a card plan names (the window's starting draft where the plan
 *  is silent). */
function adaptive3dDraftOf(planMode: string | undefined, planMm: (field: string) => number | undefined): Adaptive3dHeightDraft {
  const mode = (ADAPTIVE_3D_MATERIAL_MODES as readonly string[]).includes(planMode ?? '') ? planMode as Adaptive3dHeightDraft['mode'] : ADAPTIVE_3D_DRAFT.mode
  return { mode, topWcsMm: planMm('topWcsMm') ?? ADAPTIVE_3D_DRAFT.topWcsMm, bottomWcsMm: planMm('bottomWcsMm') ?? ADAPTIVE_3D_DRAFT.bottomWcsMm }
}

export function buildOperationFromDraft(setupId: string, draft: StoredOperation, id: string): Built {
  const setup = setupById(setupId)
  if (!setup) throw new DraftNotReady('')
  const project = state().project
  const type = String(draft.type)
  const params = recordOf(draft.params)
  const heights = recordOf(draft.heights) as unknown as Operation['heights']
  const toolId = String(draft.toolId ?? '')
  const safetyIntent = operationSafetyHeightIntent(heights.heightIntent ?? setupDefaultHeightIntent(setup), new Set())
  const geometryId = String(params.geometryId ?? '')
  // WO-3388 slice 3: a modelled part is the Contour's, Drill's and Bore's own source in the window's
  // height authority (its row, never a stage-1 read of it, which the sources below leave out)
  const row = project.geometry.find(g => g.id === geometryId)
  // P2-41: a Chamfer, Engrave or V-carve on an edge chain picked on a modelled part is cut from the
  // chain's stand-in, as the window's Save authors it (WO-1939/1940/1941)
  const chain = draftEdgeChainGeometry(type, draft, row)
  const sources: ImportedGeometry[] = chain ? [chain] : geometryId === '' ? [] : resolveOpGeometrySources(project.geometry, geometryId, type as never)
  // WO-3388 slice 4: a Bore on the bores found on a modelled part reads the window's authoring
  // geometry (the part with the found bores as one layer), built only on its own source
  const bores = type === 'bore' ? draftModelBoreAuthoring(draft, row) : undefined
  const authoring = bores?.geometry ? [bores.geometry] : sources.length === 0 && row && isModelOriginGeometry(row) ? [row] : sources
  const pickable = loopFilter(type, readValuesOf(draft))
  // C-03 (workflow review): on a flat drawing a Drill's loops are its round holes, never the outline
  const eligible = (bores?.geometry ? authoring : sources).flatMap(g => type === 'drill' && isFlatPartGeometry(g)
    ? flatDrillHoleIds(g)
    // The owner 11-27: a Chamfer's default is every closed loop (open paths only when there is none)
    : type === 'chamfer' ? chamferTargetLoops(geometryForOperation(g, type as never).loops ?? [], []).map(l => l.id)
      : (geometryForOperation(g, type as never).loops ?? []).filter(loop => pickable(loop) && (type !== 'bore' || isCircularBoreLoop(loop))).map(l => l.id))
  const picked = Array.isArray(params.loopIds) ? (params.loopIds as string[]) : []
  const effective = picked.length > 0 ? [...picked] : eligible
  const hasSetupStock = Boolean(setupProvenStockId(setup, project))
  // WO-3388: the height plan the person chose on the card (the window's height draft); none, or
  // auto, is the starting policy the window picks
  const plan = recordOf(draft[HEIGHT_PLAN])
  const planMode = typeof plan.mode === 'string' && plan.mode !== AUTO_MODE ? plan.mode : undefined
  const planMm = (field: string): number | undefined => (typeof plan[field] === 'number' && Number.isFinite(plan[field]) ? plan[field] as number : undefined)
  const base = {
    id, name: String(draft.name ?? '').trim() || defaultOperationName(type, setup), type, enabled: true, status: 'pending' as const,
    toolId, heights, passes: recordOf(draft.passes), linking: recordOf(draft.linking),
    feedrateOverride: draft.feedrateOverride as FeedrateOverride,
  }
  const selection = (variantContext: Parameters<typeof selectStartingHeightPolicy>[1]) => selectStartingHeightPolicy(type as never, variantContext)
  const facts: Partial<OperationAuthoringFacts> = {
    closedLoopCount: eligible.length, selectedLoopCount: picked.length, sourceSelected: sources.length > 0,
    userClearedLoops: draft.userClearedLoops === true, loopSelectorVisible: sources.length > 0,
  }
  let op: Params

  switch (type) {
    case 'face': {
      const stockId = setupProvenStockId(setup, project)
      const modelTop = stockId ? smartHeightModelTop(project, stockId) : null
      const pick = selection({ hasSetupStock, hasSelectedGeometry: false, hasSelectedFeature: false,
        hasTargetSurface: project.geometry.some(g => g.type === 'mesh' || g.type === 'brep' || g.type === 'model'),
        hasModelTop: modelTop !== null, explicitEndConfirmed: false })
      const picked0 = pick.variant === 'target_face' ? 'target_face' as const : pick.basis === 'geometry' ? 'model_top' as const : 'explicit_depth' as const
      const mode = planMode === 'model_top' || planMode === 'explicit_depth' ? planMode : picked0
      const explicit = planMode === 'explicit_depth' ? planMm('explicitTargetWcsMm') ?? heights.bottomHeight : newFaceEndWcs(project, setup, heights.bottomHeight)
      facts.faceHeightChosen = Boolean(stockId)
      op = { ...base, geometrySelections: params.boundarySource !== 'stock' ? picked : [], params,
        smartHeight: faceCreateAuthority({ setupId, safetyIntent, draft: { mode, explicitTargetWcsMm: explicit }, targetGeometryIds: [], stockId }) }
      break
    }
    case 'contour_2d': {
      const featureReady = picked.length > 0 && deriveContourFeatureBindings(sources, picked).ok
      const pick = selection({ hasSetupStock, hasSelectedGeometry: geometryId !== '', hasSelectedFeature: featureReady,
        hasTargetSurface: geometryId !== '' || project.geometry.some(g => g.type === 'mesh' || g.type === 'brep' || g.type === 'model'),
        explicitEndConfirmed: false })
      const started = pick.variant === 'selected_feature' ? 'selected_feature' as const : pick.variant === 'stock_bottom' ? 'stock_bottom' as const : 'explicit_depth' as const
      const mode = (CONTOUR_PLAN_MODES as readonly string[]).includes(planMode ?? '') ? planMode as typeof started | 'through_stock' | 'model_bottom' : started
      // the dialog's save: an open chain plunges, has no seam overlap and no tabs; a closed one
      // carries no open-path fields
      const open = params.pathType === 'open'
      const contourParams: Params = { ...params, tabs: open ? false : params.tabs }
      if (open) contourParams.openSide = params.openSide ?? 'right'
      else { delete contourParams.pathType; delete contourParams.openSide }
      op = { ...base, geometrySelections: picked, params: contourParams,
        passes: open ? { ...base.passes, overlapMm: 0 } : base.passes,
        linking: open ? { ...base.linking, entryType: 'plunge' } : base.linking,
        smartHeight: contourCreateAuthority({ setupId, safetyIntent, sourceGeometries: authoring, selectedIds: picked,
          draft: { mode, explicitTargetWcsMm: planMm('explicitTargetWcsMm') ?? heights.bottomHeight, throughAllowanceMm: planMm('throughAllowanceMm') ?? 0 } }) }
      break
    }
    case 'pocket_2d':
    case 'adaptive_clearing_2d': {
      const stock = params.boundarySource === 'stock'
      const operationType = type as 'pocket_2d' | 'adaptive_clearing_2d'
      let smartHeight
      if (stock) {
        smartHeight = planarStockCreateAuthority({ setupId, safetyIntent, operationType, stockId: setupProvenStockId(setup, project) })
      } else {
        const reference = String(params.heightReference ?? 'geometry_face')
        const offset = Number(params.planeOffset ?? 0)
        const started = heights.bottomHeightMode === 'selected_face' || reference === 'geometry_face'
          ? 'geometry_floor' as const
          : reference === 'stock_bottom' && offset < 0 ? 'through_stock' as const : 'explicit_depth' as const
        const mode = planMode === 'geometry_floor' || planMode === 'through_stock' || planMode === 'explicit_depth' ? planMode : started
        smartHeight = planarGeometryCreateAuthority({
          setupId, safetyIntent, operationType, mode,
          scopeGeometryId: geometryId && geometryId !== '__all__' ? geometryId : undefined, allParts: geometryId === '__all__',
          planeOffset: planMode === 'through_stock' ? -(planMm('throughAllowanceMm') ?? 0) : offset,
          explicitTargetWcsMm: () => (planMode === 'explicit_depth' ? planMm('explicitTargetWcsMm') : undefined) ?? planarExplicitTarget(setup, reference, offset, heights),
        })
      }
      facts.planarGeometrySmartActive = !stock && geometryId !== ''
      facts.planarStockSmartActive = stock
      const passes = type === 'pocket_2d' ? { ...base.passes, finishPasses: Math.max(1, Number(base.passes.finishPasses ?? 1)) } : base.passes
      op = { ...base, passes, geometrySelections: picked, params, smartHeight }
      break
    }
    case 'drill':
    case 'bore': {
      const featureReady = effective.length > 0 && deriveDrillBoreFeatureBindings(authoring, effective, type).ok
      const pick = selection({ hasSetupStock, hasSelectedGeometry: geometryId !== '', hasSelectedFeature: featureReady,
        hasTargetSurface: geometryId !== '' || project.geometry.some(g => g.type === 'mesh' || g.type === 'brep' || g.type === 'model'),
        explicitEndConfirmed: false })
      const started = pick.variant === 'detected_features' ? 'detected_features' as const : 'explicit_depth' as const
      const mode = planMode === 'detected_features' || planMode === 'explicit_depth' ? planMode : started
      const isBore = type === 'bore'
      op = { ...base, geometrySelections: effective,
        params: { ...params, loopIds: effective, ...(isBore ? { perBoreDepth: mode === 'detected_features' } : { perHoleDepth: mode === 'detected_features' }) },
        smartHeight: drillBoreCreateAuthority({
          operationType: type, setupId, safetyIntent, geometries: authoring, selectedLoopIds: effective,
          draft: { mode, explicitStartWcsMm: planMm('explicitStartWcsMm') ?? heights.topHeight, explicitEndWcsMm: planMm('explicitEndWcsMm') ?? heights.bottomHeight },
          perFeatureEndOverridesWcsMm: (isBore ? params.perBoreDepthOverrides : params.perHoleDepthOverrides) as never,
        }) }
      break
    }
    case 'thread_mill': {
      facts.threadMillHasMachiningGeometry = effective.length > 0
      op = { ...base, geometrySelections: effective, params: { ...params, loopIds: effective },
        smartHeight: threadMillCreateAuthority({ setupId, safetyIntent, params: params as unknown as ThreadMillParams, sourceGeometries: sources, loopIds: effective }) }
      break
    }
    case 'chamfer': {
      op = { ...base, geometrySelections: effective, params: { ...params, loopIds: effective },
        smartHeight: chamferCreateAuthority({ setupId, safetyIntent, params: params as unknown as ChamferParams, sourceGeometries: sources,
          loopIds: effective, datumOwner: plan.datumOwner === 'user' ? 'user' : 'policy' }) }
      break
    }
    case 'engrave': {
      const depth = recordOf(draft.draft).engraveDepth
      facts.engraveUseWidthForDepth = params.useWidthForDepth === true
      facts.engraveDepthEntered = typeof depth === 'number'
      const engraveEligible = sources.flatMap(g => (geometryForOperation(g, 'engrave').loops ?? [])
        .filter(l => (l.closed && params.includeClosed !== false) || (!l.closed && params.includeOpen !== false)).map(l => l.id))
      const loops = picked.length > 0 ? [...picked] : engraveEligible
      // P1 D10 (H3): Open paths / Closed paths filter the picked paths; the picks stay stored so a
      // filter turned back on brings its paths back, and the height scope covers what is cut.
      const eligible = new Set(engraveEligible)
      const cut = loops.filter(id => eligible.has(id))
      op = { ...base, geometrySelections: loops, params: { ...params, loopIds: loops },
        smartHeight: engraveCreateAuthority({ setupId, safetyIntent, params: params as unknown as EngraveParams,
          explicitDepthMm: typeof depth === 'number' ? depth : planMm('explicitDepthMm') ?? 1, followSurface: plan.followSurface === true,
          sourceGeometries: sources, loopIds: cut }) }
      break
    }
    case 'vcarve': {
      facts.vcarveHasMachiningGeometry = effective.length > 0
      const flatClearing = recordOf(params.flatClearing)
      op = { ...base, geometrySelections: effective,
        // the window keeps the separate clearing tool's diameter on the carve (slice 5: a re-author keeps it)
        params: { ...params, role: 'carve', loopIds: effective,
          flatClearing: { ...flatClearing, clearingToolDiameter: flatClearing.mode === 'tool' ? flatClearing.clearingToolDiameter : undefined } },
        smartHeight: vcarveCreateAuthority({ setupId, safetyIntent, params: params as unknown as VCarveParams, sourceGeometries: sources, loopIds: effective }) }
      break
    }
    case 'pattern': {
      // review C-05: the card creates a Pattern (its schema edits the spec's preset, depth, anchor and
      // clip). The spec starts as the kernel default (a rose spiral at the WCS origin, 0.15 mm deep,
      // so no region is needed); the height intent is the Pattern policy's own, at the spec's depth.
      const stockId = setupProvenStockId(setup, project)
      if (!stockId) throw new DraftNotReady(resolveMessage('ui2-operation-card.wo3295:reason.stock'))
      const spec = params.spec ?? defaultPatternParams.spec
      op = { ...base, geometrySelections: picked, params: { ...params, spec, geometryId, loopIds: picked },
        smartHeight: { kind: 'smart_v2', intent: buildPatternSmartHeightIntent({ setupId, safetyIntent, stockId,
          depthMm: patternScriptDepthMm(spec) ?? patternScriptDepthMm(defaultPatternParams.spec) ?? 0.15 }) } }
      break
    }
    default: {
      if (!isFinish3dType(type) && type !== 'adaptive_3d') throw new DraftNotReady('')
      // the part the card's Part field picked (the dialog's single-solid default is the dialog's own list)
      const partId = Array.isArray(draft.geometrySelections) ? String(draft.geometrySelections[0] ?? '') : ''
      // the dialog's cutter families: end mills for 3D, a V-bit also for Parallel, ball and bull
      // nose for Pencil; the starting rough band is the current material, always valid
      const toolType = state().toolLibrary.find(t => t.id === toolId)?.type
      const endMill = toolType === 'flat_end_mill' || toolType === 'ball_end_mill' || toolType === 'bull_nose'
      Object.assign(facts, {
        cutter3dSupported: endMill, parallelCutterSupported: endMill || toolType === 'v_bit',
        pencilCutterSupported: toolType === 'ball_end_mill' || toolType === 'bull_nose', adaptive3dBandValid: true,
        parallelHeightPartIdEff: isFinish3dType(type) && type !== 'waterline_3d' ? partId : '', waterline3dPartIdEff: type === 'waterline_3d' ? partId : '',
        adaptive3dPartIdEff: type === 'adaptive_3d' ? partId : '',
      })
      op = { ...base, geometrySelections: partId ? [partId] : [], params,
        smartHeight: isFinish3dType(type)
          ? finish3dCreateAuthority({ type, setupId, safetyIntent, partId,
            finishDepthMm: typeof params.finishDepth === 'number' ? params.finishDepth : undefined })
          // G10: the card's plan is the window's 3D rough draft (its starting draft: the current
          // material, a band of 0 to -5), built by the window's own authority
          : adaptive3dCreateAuthority({ setupId, safetyIntent, partId, draft: adaptive3dDraftOf(planMode, planMm) }) }
    }
  }
  // WO-3388 slice 3: the model references the card picked, kept only on the source they were
  // picked on and dropped on a stock boundary (the window's Save; its source is the part's own row)
  // a Bore on found bores keeps the window's bore-target reference (only the bores it keeps)
  const modelReferences = bores?.geometry ? bores.references : draftModelReferences(type, draft, geometryId ? project.geometry.find(g => g.id === geometryId) : undefined)
  if (modelReferences) op = { ...op, modelReferences }
  const flat = draftFlatHeights(draft)
  if (flat && cutsFlatPart(type, geometryId)) {
    const overrides = flatPartPlaneOverrides(flat)
    // A geometry/model floor cannot be expressed by the flat row's three references. Its
    // formula supplies Bottom, while the independently authored Top stays in effect.
    if (planMode && !flatBottomFromPlan(draft)) delete overrides.bottom
    op = { ...op, smartHeight: withOperatorPlaneOverrides(op.smartHeight as SmartHeight, overrides) }
  }
  return { op: op as unknown as Operation, facts }
}

/** The explicit bottom of a geometry-bound Pocket or Adaptive clearing: its end reference plus
 *  offset (the dialog's planarRoughExplicitTargetWcs, for the stock and absolute references). */
function planarExplicitTarget(setup: Setup, reference: string, offset: number, heights: Operation['heights']): number | undefined {
  if (reference === 'absolute') return heights.bottomHeight
  const project = state().project
  const stockId = setupProvenStockId(setup, project)
  const bounds = stockId && (reference === 'stock_top' || reference === 'stock_bottom') ? smartHeightStockBounds(project, stockId) : null
  if (!bounds) return undefined
  return (reference === 'stock_top' ? bounds.max.z : bounds.min.z) - setup.wcs.origin.z + offset
}

const readValuesOf = (draft: StoredOperation): ParamValues => {
  const schema = schemaOfDraft(draft)
  return schema ? readValues(schema, draft) : {}
}

// ─────────────────────────────────────────────────────────────── readiness

/** The dialog's Create decision for a draft: its operationAuthoringDecision over the same facts,
 *  with the height preview the card ran. Machine actions need a macro for Run macro only. */
export function draftReadiness(setupId: string, draft: StoredOperation, preview: AuthoringHeightPreview): { canCreate: boolean; message?: string } {
  if (isMachineActionKind(String(draft.kind ?? ''))) {
    const ready = draft.kind !== 'run_macro' || String(draft.macroId ?? '') !== ''
    return ready ? { canCreate: true } : { canCreate: false, message: resolveMessage('ui2-operation-card.wo3295:card.chooseMacro') }
  }
  let built: Built | undefined
  let buildError: string | undefined
  try { built = buildOperationFromDraft(setupId, draft, '__card-preview__') } catch (error) { buildError = error instanceof Error ? error.message : String(error) }
  const type = String(draft.type) as OperationAuthoringFacts['type']
  const params = recordOf(draft.params)
  const idle: AuthoringHeightPreview = { state: 'idle' }
  const shown: AuthoringHeightPreview = buildError ? { state: 'error', message: buildError } : preview
  const facts: OperationAuthoringFacts = {
    type, contourPathType: params.pathType === 'open' ? 'open' : 'closed',
    closedLoopCount: 0, selectedLoopCount: 0, loopSelectorVisible: false, userClearedLoops: false, sourceSelected: false, sourceIsModel: false,
    contourModelReferences: false, pocketEdgeChainModelReferences: false, adaptiveEdgeChainModelReferences: false,
    engraveModelReferences: false, vcarveModelReferences: false, chamferModelReferences: false, heightRepairRequired: false,
    // review C-16: the depth facts are the draft's own, so a draft with no geometry yet asks for
    // the geometry, not for a depth it already has
    faceHeightChosen: false, planarStockSmartActive: false, planarGeometrySmartActive: false, engraveUseWidthForDepth: params.useWidthForDepth === true,
    engraveDepthEntered: typeof recordOf(draft.draft).engraveDepth === 'number', vcarveClearingToolPresent: false, pencilCutterSupported: false, parallelCutterSupported: false,
    cutter3dSupported: false, adaptive3dBandValid: false, toolId: String(draft.toolId ?? ''), parallelHeightPartIdEff: '',
    waterline3dPartIdEff: '', adaptive3dPartIdEff: '', threadMillHeightAuthority: 'smart_v2', chamferHeightAuthority: 'smart_v2',
    engraveHeightAuthority: 'smart_v2', vcarveHeightAuthority: 'smart_v2',
    vcarveClearingMode: String(recordOf(params.flatClearing).mode ?? 'vbit'),
    faceHeightPreview: type === 'face' ? shown : idle, planarRoughHeightPreview: type === 'pocket_2d' || type === 'adaptive_clearing_2d' ? shown : idle,
    contourHeightPreview: type === 'contour_2d' ? shown : idle, drillBoreHeightPreview: type === 'drill' || type === 'bore' ? shown : idle,
    threadMillHeightPreview: type === 'thread_mill' ? shown : idle, chamferHeightPreview: type === 'chamfer' ? shown : idle,
    engraveHeightPreview: type === 'engrave' ? shown : idle, vcarveHeightPreview: type === 'vcarve' ? shown : idle,
    parallel3dHeightPreview: isFinish3dType(type) && type !== 'waterline_3d' ? shown : idle,
    waterline3dHeightPreview: type === 'waterline_3d' ? shown : idle, adaptive3dHeightPreview: type === 'adaptive_3d' ? shown : idle,
    ...(built?.facts ?? {}),
  }
  const decision = operationAuthoringDecision(facts, tx as never)
  return { canCreate: decision.canCreate, message: decision.message }
}

/** The operation the card previews (the dialog previews the same draft before Create). */
export function previewOperation(setupId: string, draft: StoredOperation): Operation {
  return buildOperationFromDraft(setupId, draft, '__card-preview__').op
}

// ─────────────────────────────────────────────────────────────── the full editor

let newOperationTypeHint: string | null = null

/** Opens today's New Operation dialog on this type: the New UI card's way to the inputs the card
 *  does not pick itself (model bodies, B-reps, mesh chains, face picks). */
export function openNewOperationDialog(opType: string, carry?: DraftCarry): void {
  newOperationTypeHint = opType
  newOperationCarry = carry ? { ...carry, opType } : null
  state().openModal('new-operation')
}

/** M3 B11 (audit round 3, P3): the card's and the full editor's Find holes tick only the holes the
 *  drill fits. */
/** A hole fits a drill when their diameters match: within 5% of the drill, and never less than
 *  0.2 mm. A drill cannot open a larger hole and does not fit a smaller one. */
export function holeFitsDrill(holeDiameter: number, drillDiameter: number): boolean {
  return Math.abs(holeDiameter - drillDiameter) <= Math.max(0.2, drillDiameter * 0.05)
}

/** C-03: the holes a Drill takes on a flat drawing (round loops, one per centre, no outline). */
export function flatDrillHolesOf(geometry: ImportedGeometry | undefined): FlatDrillHole[] {
  return geometry && isFlatPartGeometry(geometry) ? flatDrillHoles(geometryForOperation(geometry, 'drill').loops ?? []) : []
}
const flatDrillHoleIds = (geometry: ImportedGeometry): string[] => flatDrillHolesOf(geometry).map(h => h.loopId)

/** C-03: the picked holes a drill of this diameter is larger than (the card says so). */
export function holesSmallerThanDrill(holes: readonly { loopId: string; diameter: number }[], picked: readonly string[], drillDiameter: number | undefined): { loopId: string; diameter: number }[] {
  if (!drillDiameter || !(drillDiameter > 0)) return []
  const on = new Set(picked)
  return holes.filter(h => on.has(h.loopId) && drillDiameter > h.diameter + Math.max(0.02, h.diameter * 0.005))
}

/** The holes a drill of this diameter would pick: those it fits; every hole when there is no drill
 *  to compare yet. */
export function holesForDrill(holes: readonly { loopId: string; diameter: number }[], drillDiameter: number | undefined): string[] {
  if (!drillDiameter || !(drillDiameter > 0)) return holes.map(h => h.loopId)
  return holes.filter(h => holeFitsDrill(h.diameter, drillDiameter)).map(h => h.loopId)
}

/** M3 B11 (audit round 3, P4): what the card had already set, for the full editor to start from. */
export interface DraftCarry {
  /** The type the dialog opens on (set by openNewOperationDialog). */
  readonly opType?: string
  readonly toolId?: string
  readonly geometryId?: string
  readonly loopIds?: readonly string[]
  /** The person cleared every loop (none picked means none, not all). */
  readonly loopsCleared?: boolean
  /** A Drill's per-hole depths (from the holes found). */
  readonly perHoleDepth?: boolean
  /** A 3D type's part. */
  readonly partId?: string
}
let newOperationCarry: DraftCarry | null = null

/** The card's tool and geometry, to carry into the full editor. */
export function draftCarry(draft: StoredOperation): DraftCarry {
  const params = recordOf(draft.params)
  const parts = Array.isArray(draft.geometrySelections) ? draft.geometrySelections.map(String) : []
  return {
    toolId: draft.toolId ? String(draft.toolId) : undefined,
    geometryId: params.geometryId ? String(params.geometryId) : undefined,
    loopIds: Array.isArray(params.loopIds) ? params.loopIds.map(String) : undefined,
    loopsCleared: draft.userClearedLoops === true,
    perHoleDepth: typeof params.perHoleDepth === 'boolean' ? params.perHoleDepth : undefined,
    partId: parts[0],
  }
}

/** What the card carried into the dialog, once. */
export function takeNewOperationCarry(): DraftCarry | null {
  const carry = newOperationCarry
  newOperationCarry = null
  return carry
}

/** The type the dialog should open on, once (null when it was opened the old way). */
export function takeNewOperationTypeHint(): string | null {
  const hint = newOperationTypeHint
  newOperationTypeHint = null
  return hint
}

// ─────────────────────────────────────────────────────────────── storing

export type CreateResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string }

/** Stores a draft as the dialog's Create does: one operation.add command, then its compute, and
 *  selects it. A machine action is added at the end of the setup and selected. */
export function createFromDraft(setupId: string, draft: StoredOperation): CreateResult {
  const store = state()
  const kind = String(draft.kind ?? '')
  if (isMachineActionKind(kind)) {
    if (kind === 'run_macro' && !draft.macroId) return { ok: false, reason: resolveMessage('ui2-operation-card.wo3295:card.chooseMacro') }
    const id = store.addMachineAction(setupId, kind)
    const name = String(draft.name ?? '').trim()
    if (name) store.updateMachineAction(setupId, id, { name })
    if (kind === 'operator_stop' && draft.message) store.updateMachineAction(setupId, id, { message: String(draft.message) } as never)
    if (kind === 'run_macro') store.updateMachineAction(setupId, id, { macroId: String(draft.macroId) } as never)
    store.setActiveSetup(setupId)
    store.setActiveOperation(id)
    return { ok: true, id }
  }
  const id = crypto.randomUUID()
  let op: Operation
  try { op = buildOperationFromDraft(setupId, draft, id).op } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
  const result = store.executeCamCommands([{ kind: 'operation.add', setupId, operation: op }])
  if (!result.ok) return { ok: false, reason: 'message' in result ? String((result as { message?: unknown }).message ?? '') : '' }
  void state().computeOperationToolpath(setupId, id)
  store.setActiveSetup(setupId)
  store.setActiveOperation(id)
  return { ok: true, id }
}

/** One edit of a stored operation: the schema's change, marked outdated, one undo step. Returns
 *  why the edit was not made when the operation cannot be built with it (the store is unchanged). */
export function editStoredOperation(setupId: string, opId: string, key: string, value: ParamValue): string | undefined {
  const op = setupById(setupId)?.operations.find(o => o.id === opId)
  if (!op) return
  if (key === 'name') {
    const name = typeof value === 'string' ? value.trim() : ''
    if (!name || name === op.name) return
    state().pushHistory()
    state().updateOperation(setupId, opId, { name })
    return
  }
  const schema = schemaFor(op.type)
  if (!schema) return
  if (reauthorsOnCard(op.type) && (isHeightPlanKey(key) || heightAuthoringKeys(schema).includes(key))) {
    // WO-3388 (Architect condition): an edit the operation cannot be built with changes nothing,
    // and the card says why; it is never stored without its height formula re-authored
    const reauthored = reauthoredOperation(setupId, op, draft => editDraftValue(draft, key, value), isHeightPlanKey(key))
    if ('refused' in reauthored) return reauthored.refused
    state().pushHistory()
    state().updateOperation(setupId, opId, { ...reauthored.patch, ...STALE })
    return undefined
  }
  // G10 follow-up: the Setup goes with the edit, as the Properties panel sends it, so a 3D finishing
  // pass's Finish depth re-authors its height formula (finishDepthWrites) instead of leaving it stale
  const setup = setupById(setupId)
  const edit3d: Edit3dContext = setup ? { setupId, setup } : { setupId }
  const patch = applyEdit(schema, op as unknown as StoredOperation, key, value, edit3d)
  state().pushHistory()
  state().updateOperation(setupId, opId, { ...(patch as Partial<Operation>), ...STALE })
  return undefined
}

/** G1 (the Toolpath view's depth arrow): several height-plan edits of a stored operation made as one
 *  card edit, one undo step. The arrow sets the end to an explicit plane and moves that plane, which
 *  on the card is the End row then the Target end row. Each edit goes through the same draft edit
 *  the card's rows use (editDraftValue), and the plan is re-authored once, as editStoredOperation
 *  does for one row. Refused, with the reason, when the operation cannot be built with them. */
export function editStoredHeightPlan(setupId: string, opId: string, edits: readonly (readonly [string, ParamValue])[]): string | undefined {
  const op = setupById(setupId)?.operations.find(o => o.id === opId)
  if (!op || !reauthorsOnCard(op.type) || edits.length === 0 || !edits.every(([key]) => isHeightPlanKey(key))) return undefined
  const reauthored = reauthoredOperation(setupId, op, draft => edits.reduce((d, [key, value]) => editDraftValue(d, key, value), draft), true)
  if ('refused' in reauthored) return reauthored.refused
  state().pushHistory()
  state().updateOperation(setupId, opId, { ...reauthored.patch, ...STALE })
  return undefined
}

/** WO-3388 slice 5: the types a re-author opens as the window opens them for an edit
 *  (useNewOperationModalState): their params read back from the stored formula. */
/** WO-3388 slice 6: the types whose Reference plane and Z offset the card edits. */
const CARD_REFERENCE_TYPES: ReadonlySet<string> = new Set(['thread_mill', 'chamfer', 'engrave', 'vcarve'])
const STORED_DRAFT_TYPES: ReadonlySet<string> = new Set(['thread_mill', 'chamfer', 'engrave', 'vcarve'])

/** WO-3388 slice 5: a stored Thread Mill, Chamfer, Engrave or V-carve as the window's edit opens it.
 *  The datum, offsets and depths come from its stored formula (the window's
 *  <type>SmartHeightDraftFromIntent), and the plan carries what the params do not: a Chamfer's datum
 *  owner (an unchosen datum stays the policy's) and an Engrave's explicit depth and Follow the
 *  surface. Throws, with the window's repair reason, when the formula cannot be read. */
function storedWindowDraft(stored: StoredOperation): StoredOperation {
  const params = recordOf(stored.params)
  if (stored.type === 'thread_mill') return { ...stored, [HEIGHT_PLAN]: {} }
  const intent = storedHeightIntent(stored)
  if (!intent) throw new Error(SMART_HEIGHT_V2_REPAIR_MESSAGE)
  const ui = (reference: Parameters<typeof uiReferenceForIntentReference>[0]) => uiReferenceForIntentReference(reference)
  if (stored.type === 'chamfer') {
    const draft = chamferSmartHeightDraftFromIntent(intent)
    const reference = ui(draft.datumReference)
    if (!reference) throw new Error(SMART_HEIGHT_V2_REPAIR_MESSAGE)
    const end = intent.machining.end.value
    const policyOwned = end.kind === 'geometry_tool_formula' && end.formula.kind === 'chamfer_edge' && end.formula.datumPlane.owner.kind === 'operation_policy'
    return { ...stored,
      params: { ...params, heightReference: reference, planeOffset: draft.datumOffsetMm, chamferWidth: draft.chamferWidthMm, tipOffset: draft.tipOffsetMm },
      [HEIGHT_PLAN]: { datumOwner: policyOwned ? 'policy' : 'user' } }
  }
  if (stored.type === 'engrave') {
    const draft = engraveSmartHeightDraftFromIntent(intent)
    return { ...stored,
      params: { ...params, heightReference: ui(draft.datumReference) ?? 'wcs_plane', planeOffset: draft.datumOffsetMm, axialOffset: draft.axialOffsetMm,
        useWidthForDepth: draft.depth.kind === 'line_width', ...(draft.depth.kind === 'line_width' ? { targetLineWidth: draft.depth.targetLineWidthMm } : {}) },
      [HEIGHT_PLAN]: { explicitDepthMm: draft.depth.kind === 'explicit' ? draft.depth.depthMm : 1, followSurface: draft.followSurface === true } }
  }
  const draft = vcarveSmartHeightDraftFromIntent(intent)
  return { ...stored,
    params: { ...params, heightReference: ui(draft.datumReference) ?? 'wcs_plane', planeOffset: draft.datumOffsetMm, startDepthMm: draft.startDepthMm,
      flatDepthMm: draft.flatDepth.kind === 'explicit' ? draft.flatDepth.depthMm : undefined },
    [HEIGHT_PLAN]: {} }
}

/** WO-3388: the types whose whole height plan the card authors (the window's height draft is on
 *  the card), so their source, loops, boundary and plan change on a stored operation too. The
 *  others keep a window-only height choice (a thread datum, a chamfer or engrave reference) that a
 *  rebuild would lose, so those fields stay with the full editor. */
const CARD_REAUTHOR_TYPES: ReadonlySet<string> = new Set([
  'contour_2d', 'pocket_2d', 'adaptive_clearing_2d', 'drill', 'bore', 'face', 'adaptive_3d', ...STORED_DRAFT_TYPES,
])
export const reauthorsOnCard = (opType: string): boolean => CARD_REAUTHOR_TYPES.has(opType)

/** WO-3388: the loops a stored operation cuts, picked on its card (the window's loop list): the
 *  height plan is re-authored over them, as the window saves it. */
export function editStoredLoops(setupId: string, opId: string, loopIds: readonly string[]): string | undefined {
  const op = setupById(setupId)?.operations.find(o => o.id === opId)
  if (!op || !reauthorsOnCard(op.type)) return undefined
  const reauthored = reauthoredOperation(setupId, op, draft => withDraftLoops(draft, loopIds), false)
  if ('refused' in reauthored) return reauthored.refused
  state().pushHistory()
  state().updateOperation(setupId, opId, { ...reauthored.patch, ...STALE })
  return undefined
}

/** WO-3388: a stored operation after an edit that authors its height plan (its source, its loops,
 *  its boundary, its height plan): the edit is made as on a new operation, with the plan the
 *  stored formula carries, and the formula is built again from it as the window saves an edited
 *  operation. The person's own Height-row overrides stay, except the Bottom row when the plan's
 *  end changed. Refused, with the reason, when the edited operation cannot be built. */
function reauthoredOperation(setupId: string, op: Operation, edit: (draft: StoredOperation) => StoredOperation, endChanged: boolean): { patch: Partial<Operation> } | { refused: string } {
  const stored = op as unknown as StoredOperation
  let opened: StoredOperation
  try { opened = STORED_DRAFT_TYPES.has(op.type) ? storedWindowDraft(stored) : { ...stored, [HEIGHT_PLAN]: currentHeightPlan(stored) } } catch (e) {
    return { refused: (e instanceof Error ? e.message : '') || resolveMessage('ui2-operation-card.wo3295:reason.notRebuilt') }
  }
  const draft = edit(opened)
  let built: Built
  try { built = buildOperationFromDraft(setupId, draft, op.id) } catch (e) {
    const why = e instanceof Error ? e.message : ''
    return { refused: why || resolveMessage('ui2-operation-card.wo3295:reason.notRebuilt') }
  }
  // the stored formula's safety (clearance, retract, feed planes) stays as the operation has it:
  // a card edit of the plan, the source or the loops never moves them (the parity test found a
  // re-author resetting a Face's clearance to the setup's default)
  const storedIntent = storedHeightIntent(stored)
  const rebuilt = built.op.smartHeight as SmartHeight | undefined
  const next = storedIntent && rebuilt?.kind === 'smart_v2'
    ? { ...built.op, smartHeight: { ...rebuilt, intent: { ...(rebuilt.intent as object), safety: storedIntent.safety } } as Operation['smartHeight'] }
    : built.op
  const overrides = { ...operatorPlaneOverridesFromState(op.smartHeight) }
  if (endChanged && op.type === 'adaptive_3d') {
    // G10, as the window: a band takes over both Top and Bottom rows; a material source changes
    // only where cutting starts, so a Bottom row stays in effect
    if (recordOf(draft[HEIGHT_PLAN]).mode === 'bounded_band') { delete (overrides as Record<string, unknown>).top; delete (overrides as Record<string, unknown>).bottom }
  } else if (endChanged) delete (overrides as Record<string, unknown>).bottom
  const smartHeight = Object.keys(overrides).length > 0 && next.smartHeight
    ? withOperatorPlaneOverrides(next.smartHeight as SmartHeight, overrides) as Operation['smartHeight']
    : next.smartHeight
  return { patch: {
    params: next.params, geometrySelections: next.geometrySelections, heights: recordOf(draft.heights) as unknown as Operation['heights'],
    passes: next.passes, linking: next.linking, smartHeight,
    // a reference picked on another source, or under a boundary turned to Stock, is not kept
    ...(op.modelReferences !== undefined || next.modelReferences !== undefined ? { modelReferences: next.modelReferences } : {}),
  } }
}

/** A Feed or Plunge edit (the quick-edit card): the override seeded from the tool, enabled. */
export function editStoredFeed(setupId: string, opId: string, field: 'feedRate' | 'plungeRate', value: number): void {
  const op = setupById(setupId)?.operations.find(o => o.id === opId)
  if (!op) return
  const tool = state().toolLibrary.find(t => t.id === op.toolId)
  state().pushHistory()
  state().updateOperation(setupId, opId, { feedrateOverride: patchFeedOverride(op, tool, field, value, state().project.machine), ...STALE })
}

/** A machine action edit (the Properties panel's text fields and macro list). */
export function editMachineAction(setupId: string, actionId: string, key: string, value: ParamValue): void {
  const action = setupById(setupId)?.machineActions?.find(a => a.id === actionId)
  if (!action) return
  const text = typeof value === 'string' ? value : ''
  if (key === 'name' && text.trim().length === 0) return
  if ((action as unknown as Params)[key] === (key === 'macroId' ? text : text.trim())) return
  state().updateMachineAction(setupId, actionId, { [key]: key === 'macroId' ? text : text.trim() } as never)
}

// ─────────────────────────────────────────────────────────────── feeds
// Moved here from newOperationModalDefaults.tsx and PropertiesPanel.tsx (both re-export them), so
// the store slice never imports a component.

/** The machine facts an operation's feed seed reads. */
export type FeedSeedMachine = Pick<MachineConfig, 'rapidRate' | 'minSpindleRpm' | 'maxSpindleRpm'>

/**
 * THE ONE FEED SEED (WO-1642) - the new-operation modal and the Properties
 * quick-edit card both start an override from here, so they cannot disagree.
 *
 * Pass the MACHINE, and the seed reads it: rpm lands inside that machine's
 * stated spindle range (the same clamp the post applies, so the number shown
 * is the number posted) and fast traverse defaults to its rapid. A bare number
 * is still accepted as the rapid for callers that only have that; the rpm is
 * then held inside the ACTIVE project's machine range, because a bare number
 * must never let a seed escape the spindle range the post will clamp to.
 */
export function defaultFeedrateOverride(
  tool?: { feedsAndSpeeds?: Record<string, { rpm?: number; feedRate?: number; plungeRate?: number; rampFeedrate?: number; leadInFeedrate?: number; leadOutFeedrate?: number; fastTraverseFeedrate?: number; finishFeedrate?: number }> },
  machine?: number | FeedSeedMachine,
): FeedrateOverride {
  const f = tool?.feedsAndSpeeds?.['default']
    ?? (tool?.feedsAndSpeeds ? Object.values(tool.feedsAndSpeeds)[0] : undefined)
  const feedRate   = f?.feedRate   ?? 1000
  const plungeRate = f?.plungeRate ?? 300
  const machineRapidRate = typeof machine === 'number' ? machine : machine?.rapidRate
  return {
    enabled:        false,
    rpm:            rpmInMachineRange(f?.rpm ?? 18000, typeof machine === 'number' ? activeMachine() : machine),
    feedRate,
    plungeRate,
    rampFeedrate:   f?.rampFeedrate    ?? Math.round(plungeRate * 1.5),
    leadInFeedrate: f?.leadInFeedrate  ?? feedRate,
    leadOutFeedrate:f?.leadOutFeedrate ?? feedRate,
    // Fast traverse defaults to the tool value, else the machine rapid rate (its ceiling).
    fastTraverseFeedrate: f?.fastTraverseFeedrate ?? machineRapidRate ?? 3000,
    // Finish defaults to the tool value, else the cutting feed (resolveFeedrates also
    // applies this cut-feed fallback). Empty/absent override = use cutting feed.
    finishFeedrate: f?.finishFeedrate ?? feedRate,
  }
}

function activeMachine(): FeedSeedMachine | undefined {
  return useCamStore.getState().project?.machine
}

/** The override a feed edit stores (the Properties quick-edit card's patch): starts from the
 *  existing override or the tool's seed, turns it on and patches the one field. */
export function patchFeedOverride(
  op: Operation, tool: Tool | undefined, field: 'feedRate' | 'plungeRate', value: number,
  machine?: FeedSeedMachine,
): FeedrateOverride {
  const base = op.feedrateOverride ?? defaultFeedrateOverride(tool, machine)
  return { ...base, enabled: true, [field]: value }
}

// ─────────────────────────────────────────────────────────────── reading

/** The stored operation or machine action the selection names, with its setup. */
export function selectedItem(s: { readonly project: Pick<State['project'], 'activeOperationId' | 'setups'> } = state()): { setupId: string; op?: Operation; action?: MachineAction } | null {
  const id = s.project.activeOperationId
  if (!id) return null
  for (const setup of s.project.setups) {
    const op = setup.operations.find(o => o.id === id)
    if (op) return { setupId: setup.id, op }
    const action = setup.machineActions?.find(a => a.id === id)
    if (action) return { setupId: setup.id, action }
  }
  return null
}

/** The feeds the card shows: the override when it is on, else the tool's own (resolveOpFeeds). */
export function feedsOf(op: Operation, tool: Tool | undefined): { feedRate: number; plungeRate: number; fromTool: boolean } {
  const fo = op.feedrateOverride
  if (fo?.enabled) return { feedRate: fo.feedRate, plungeRate: fo.plungeRate, fromTool: false }
  const seed = defaultFeedrateOverride(tool, state().project.machine)
  return { feedRate: seed.feedRate, plungeRate: seed.plungeRate, fromTool: true }
}

// WO-3372: the screens' view of lib/cam/stockContact: whether a generated operation's cutting
// moves never touch the stock its setup cuts (a note, never a refusal; changes nothing).
export type { OperationMiss as StockMiss } from '../../lib/cam/stockContact'
const AXIS = (v: { x: number; y: number; z: number } | undefined, x: number, y: number, z: number) =>
  v !== undefined && v.x === x && v.y === y && v.z === z

/** Picture review S1: a current result that holds moves and not one cutting move among them. */
export function operationCutsNothing(op: Pick<Operation, 'status' | 'toolpathMoves'>): boolean {
  return op.status === 'ready' && (op.toolpathMoves?.length ?? 0) > 0 && !hasStockCut(op.toolpathMoves)
}

/** Why this generated operation removes nothing, or null when it cuts (or cannot be judged). Only
 *  a setup square to the machine is judged: its moves and its stock share one frame. */
export function operationStockMiss(project: Pick<Project, 'setups'> & Partial<Pick<Project, 'stocks'>>, tools: readonly Tool[], setupId: string, op: Operation): StockMissKind {
  if (op.status !== 'ready' || !op.enabled) return null
  // Picture review S1: a generated path with no cutting move at all (every pass was air and was
  // dropped). It needs no stock box: the moves alone say it. Where the generation read what the
  // earlier operations left, that is why; otherwise only what is certain is said.
  if (operationCutsNothing(op)) return (op as { dependsOnPredecessors?: boolean }).dependsOnPredecessors === true ? 'removed' : 'no-cut'
  const wcs = project.setups.find(s => s.id === setupId)?.wcs
  if (!wcs || !AXIS(wcs.xAxis, 1, 0, 0) || !AXIS(wcs.yAxis, 0, 1, 0) || !AXIS(wcs.zAxis, 0, 0, 1)) return null
  const stock = setupStock(project, setupId)
  const tool = tools.find(t => t.id === op.toolId)
  if (!stock || !tool || !(tool.diameter > 0)) return null
  return stockMiss(op.toolpathMoves, stockBox(stock), tool.diameter / 2)
}

// ─────────────────────────────────────────────────────────────── section at Z (WO-3388 slice 4)
// The window's "From 3D model" Section at Z for the card. The Z range is the window's: a STEP
// solid's own bounds; a modelled part's bounds placed in the world (its placement's Z, or the
// tilted body's world range), the range the derive accepts.

/** The Z range a section of this solid can be taken in (the window's brepZMin/brepZMax). */
export function sectionZRange(g: ImportedGeometry): { readonly min: number; readonly max: number } {
  if (g.type !== 'model') return { min: g.boundingBox.min.z, max: g.boundingBox.max.z }
  let frame: ReturnType<typeof resolveModelReferenceFrame> | null
  try {
    frame = resolveModelReferenceFrame(state().project.modelItemPlacements ?? [], g.modelItemId ?? LEGACY_MODEL_ITEM_ID, g.modelBody?.ref.bodyId)
  } catch { frame = null }
  const tilted = frame && isTiltedOffZ(frame.rotation) ? modelBodyWorldZRange(g, frame) : null
  const offset = frame?.position.z ?? 0
  return tilted ?? { min: g.boundingBox.min.z + offset, max: g.boundingBox.max.z + offset }
}

/** Takes the section and returns the loops it landed (none: the derive found no material there). */
export async function takeSection(geoId: string, z: number): Promise<string[]> {
  const before = state().project.geometry.find(g => g.id === geoId)
  const oldLen = before?.layers2d?.length ?? 0
  await state().deriveBrepLayer(geoId, 'section', { z })
  const geo = state().project.geometry.find(g => g.id === geoId)
  const landed = new Set((geo?.layers2d ?? []).slice(oldLen).map(l => l.id))
  return (geo?.loops ?? []).filter(l => landed.has(l.layerId ?? '')).map(l => l.id)
}
