// WO-3295: the operation the card is creating, if any. The Toolpath ribbon's type grid (WO-3296)
// asks for one through `operation.create.<type>` (or requestOperationCreate); the card shows it
// until Create or Cancel. Every edit goes through the store side (src/store/slices/toolpaths.ts),
// so a draft is always what the dialog would hold for the same inputs.
import { create } from 'zustand'
import { readValues, type ParamValue, type ParamValues, type StoredOperation } from '../../lib/opschema'
import { schemaFor } from '../../lib/opschema/schemas'
import { HEIGHT_PLAN } from '../../lib/opschema/schemas/2d/heightPlan'
import { ENGRAVE_DEPTH_KEY } from '../../lib/opschema/schemas/2d/engrave'
import { useCamStore } from '../../store'
import { addTools, preselectedTool, suitedTool, type NewToolSpec } from './starterTools'
import { FACE_EDGE_TYPES, firstFloorUnderOpening, floorFace, type FloorPicked } from './facePick'
import { MODEL_BORE_BINDING, type ModelReference } from '../../store/slices/cardModelReferences'
import type { ModelBoreBinding } from '../../store/modelBoreAuthoring'
import { soleSolidOfSetup } from './target'
import { POST_MODAL } from '../post/commands'
import { contourSideDefault } from '../../lib/project/contourSideDefault'
import {
  createFromDraft as storeDraft, editDraftValue, isMachineActionKind, newOperationDraft, withDraftFlatPicks, withDrillBreakThroughStart, withDraftFloor, withDraftLoops, withDraftModelBottom,
  type CreateResult, type FlatPartHeights,
} from '../../store/slices/toolpaths'

export interface CreateTarget {
  readonly setupId: string
  readonly opType: string
  readonly draft: StoredOperation
  /** The draft as the schema reads it (what the card's fields show). */
  readonly values: ParamValues
}

export const useOperationCreateTarget = create<CreateTarget | null>(() => null)

/** The shell picks the Properties card in a selector on the app store (WO-3306), so opening or
 *  closing a create tells that store too; nothing in it changes. */
function setCreateTarget(target: CreateTarget | null): void {
  const toggled = (useOperationCreateTarget.getState() === null) !== (target === null)
  useOperationCreateTarget.setState(target, true)
  if (toggled) useCamStore.setState({})
}

/** Draft-only mark: the person chose the Contour's side on this card, so the loops no longer move it.
 *  The saved operation never carries it (buildOperationFromDraft reads named fields only). */
export const CONTOUR_SIDE_BY_USER = 'contourSideByUser'

/** Beta QA 11-27 (the owner: smart default, the person can override): a new closed Contour's side follows
 *  its loops (all holes: Inside; all outlines: Outside; an outline with its holes: Auto, P4-143)
 *  until the person picks a side. */
function withContourSideDefault(opType: string, draft: StoredOperation): StoredOperation {
  if (opType !== 'contour_2d' || draft[CONTOUR_SIDE_BY_USER] === true) return draft
  const params = (draft.params ?? {}) as Record<string, unknown>
  if (params.pathType === 'open') return draft
  const part = useCamStore.getState().project.geometry.find(g => g.id === String(params.geometryId ?? ''))
  const side = contourSideDefault(part, Array.isArray(params.loopIds) ? params.loopIds as string[] : [])
  return side === undefined || side === params.side ? draft : editDraftValue(draft, 'params.side', side)
}

const targetOf = (setupId: string, opType: string, given: StoredOperation): CreateTarget => {
  const schema = schemaFor(opType)
  // WO-3388: a new Drill's Break through follows its holes until the person sets it (the window's)
  const draft = withContourSideDefault(opType, withDrillBreakThroughStart(setupId, given))
  return { setupId, opType, draft, values: schema ? readValues(schema, draft) : {} }
}

/** Opens the card on a new operation of this type in the active setup (nothing when there is no
 *  setup: the ribbon's command is unavailable then). It starts on a tool that suits it (M3 B11,
 *  review C-20: preselectedTool), as a pick of that tool would. */
export function requestOperationCreate(opType: string): void {
  const setupId = useCamStore.getState().project.activeSetupId ?? useCamStore.getState().project.setups[0]?.id
  if (!setupId) return
  let draft = newOperationDraft(setupId, opType)
  const state = useCamStore.getState()
  const used = state.project.setups.find(s => s.id === setupId)?.operations.map(o => o.toolId ?? '') ?? []
  const tool = isMachineActionKind(opType) ? undefined : preselectedTool(opType, state.toolLibrary, used)
  if (tool) draft = editDraftValue(draft, 'toolId', tool.id)
  if (opType === WHOLE_PART_ROUGH) draft = wholePart(setupId, draft)
  // review C-16: an Engrave starts at a 0.5 mm depth, not a blank box Create waits on
  if (opType === 'engrave') draft = editDraftValue(draft, ENGRAVE_DEPTH_KEY, ENGRAVE_START_DEPTH_MM)
  // Post shows over a draft, so a new operation asked for while Post is open closes Post first
  if (useCamStore.getState().activeModal === POST_MODAL) useCamStore.getState().closeModal()
  setCreateTarget(targetOf(setupId, opType, draft))
}

/** Review C-06: Slot (centerline), as the New Operation window's shortcut makes it (WO-3250): a new
 *  Engrave set to Trace on the line with the Plain style, named `name`. It adds no operation type;
 *  Create saves the same Engrave an operator could set up by hand, and it edits as Engrave. */
export function requestSlotCreate(name: string): void {
  requestOperationCreate('engrave')
  const target = useOperationCreateTarget.getState()
  if (target === null || target.opType !== 'engrave') return
  let draft = target.draft
  for (const [key, value] of [['params.mode', 'trace'], ['params.side', 'center'], ['params.useWidthForDepth', false], ['name', name]] as const) {
    draft = editDraftValue(draft, key, value)
  }
  setCreateTarget(targetOf(target.setupId, 'engrave', draft))
}

/** M3 B11 (new-user audit): the rough that clears the whole part. A new one starts on the setup's
 *  one solid, clearing all stock (everything that is not the part), as a new user expects a rough
 *  to do; the scope stays one click away on the card. */
export const WHOLE_PART_ROUGH = 'adaptive_3d'

/** Review C-16: the depth a new Engrave starts at (mm); the person types another under Heights. */
export const ENGRAVE_START_DEPTH_MM = 0.5

function wholePart(setupId: string, draft: StoredOperation): StoredOperation {
  const scoped = editDraftValue(draft, 'params.useStockBoundary', true)
  const solid = soleSolidOfSetup(useCamStore.getState().project, setupId)
  return solid ? editDraftValue(scoped, 'geometrySelections', solid) : scoped
}

/** M3 B11: from a refused stock rough, the rough that clears the whole part (the card's button). */
export function openWholePartRough(): void {
  const target = useOperationCreateTarget.getState()
  requestOperationCreate(WHOLE_PART_ROUGH)
  // the tool the person already chose comes along
  const toolId = target?.draft.toolId
  if (typeof toolId === 'string' && toolId) editLiveDraft('toolId', toolId)
}

/** M3 B11: adds tools from the card (the starter set, or one New tool) and picks one for the live
 *  operation: the one tool made, or the starter tool that suits the type. */
export function addToolsForLiveDraft(specs: readonly NewToolSpec[]): void {
  const added = addTools(specs)
  const target = useOperationCreateTarget.getState()
  if (!target || added.length === 0) return
  const tools = useCamStore.getState().toolLibrary.filter(t => added.includes(t.id))
  const pick = added.length === 1 ? tools[0] : suitedTool(target.opType, tools)
  if (pick) editLiveDraft('toolId', pick.id)
}

export function cancelOperationCreate(): void {
  setCreateTarget(null)
}

/** The target after one edit (pure; the card stores the result). */
export function editDraft(target: CreateTarget, key: string, value: ParamValue): CreateTarget {
  const valued = editDraftValue(target.draft, key, value)
  // a side the person picks is theirs: the loops no longer move it
  const edited = key === 'params.side' && target.opType === 'contour_2d' ? { ...valued, [CONTOUR_SIDE_BY_USER]: true } : valued
  // a depth the person sets is theirs: the first-floor default no longer follows the pick
  const plan = edited[HEIGHT_PLAN] as Record<string, unknown> | undefined
  const depthKey = key.startsWith(HEIGHT_PLAN) || (key.startsWith('heights.') && key !== 'heights.minimizeZTravel')
    || key === 'params.heightReference' || key === 'params.planeOffset'
  if (depthKey && plan?.firstFloor === true) {
    const { firstFloor: _owned, ...mine } = plan
    return targetOf(target.setupId, target.opType, { ...edited, [HEIGHT_PLAN]: mine })
  }
  return targetOf(target.setupId, target.opType, edited)
}

/** The target with these loops picked. */
export function selectDraftLoops(target: CreateTarget, loopIds: readonly string[]): CreateTarget {
  const picked = withDraftLoops(target.draft, loopIds)
  // Architect ruling (11-13, spec T3/S1): a Pocket or 2D Adaptive on a solid's opening never cuts
  // below the part surface inside it. While its bottom is still the default, the bottom is the first
  // part floor under the opening (a ledge, a pocket floor); a depth the person set is kept.
  if (target.opType !== 'pocket_2d' && target.opType !== 'adaptive_clearing_2d') return targetOf(target.setupId, target.opType, picked)
  const plan = (picked[HEIGHT_PLAN] ?? {}) as Record<string, unknown>
  const heights = picked.heights as { heightIntent?: { bottom?: { provenance?: string } }; bottomHeightMode?: string } | undefined
  const untouched = plan.firstFloor === true || (plan.mode === undefined && heights?.bottomHeightMode !== 'selected_face'
    && (heights?.heightIntent?.bottom?.provenance ?? 'default') === 'default')
  const geometryId = String((picked.params as Record<string, unknown> | undefined)?.geometryId ?? '')
  const state = useCamStore.getState()
  const part = state.project.geometry.find(g => g.id === geometryId)
  const setup = state.project.setups.find(s => s.id === target.setupId)
  const floor = untouched ? firstFloorUnderOpening(part, loopIds) : undefined
  if (floor === undefined || !setup) {
    if (plan.firstFloor !== true) return targetOf(target.setupId, target.opType, picked)
    const { [HEIGHT_PLAN]: _drop, ...rest } = picked
    return targetOf(target.setupId, target.opType, rest as StoredOperation)
  }
  const targetWcs = floor + (part?.position?.z ?? 0) - setup.wcs.origin.z
  return targetOf(target.setupId, target.opType, { ...picked, [HEIGHT_PLAN]: { ...plan, mode: 'explicit_depth', explicitTargetWcsMm: targetWcs, firstFloor: true } })
}

/** Stores the target's operation; the card closes on success. */
export function createFromDraft(target: CreateTarget): CreateResult {
  const result = storeDraft(target.setupId, target.draft)
  if (result.ok) cancelOperationCreate()
  return result
}

/** M3 B11: a face picked on the part from the card. The solid is the source, the face's loops are
 *  picked, and the face is the bottom of cut, as the full editor's face pick sets it
 *  (setSelectedBottom: the selected face's height, with the bottom's intent following it). */
export function pickLiveFloor(floor: FloorPicked): void {
  const target = useOperationCreateTarget.getState()
  if (!target) return
  const sourced = editDraftValue(target.draft, 'params.geometryId', floor.geometryId)
  // Review C-15 (spec T1: cut what the picked intent asks): an outside Contour on the part's top face
  // profiles the part. Its outline goes down the part walls to the part bottom, and the face's holes
  // are not part of it (cut Outside, a hole's offset is the part itself). Any other face is the floor.
  const part = useCamStore.getState().project.geometry.find(g => g.id === floor.geometryId)
  const params = sourced.params as Record<string, unknown> | undefined
  // the side this pick will have: the person's own, or the default for the picked face loops (an
  // outline among them is Outside), never a default set by loops picked before (all found holes: Inside)
  const side = target.opType === 'contour_2d' && sourced[CONTOUR_SIDE_BY_USER] !== true
    ? contourSideDefault(part, floor.loopIds) ?? params?.side
    : params?.side
  // (Auto on a top face is the outline Outside too: the outline is what the pick profiles)
  if (target.opType === 'contour_2d' && (side === 'outer' || side === 'auto') && params?.pathType !== 'open' && floorFace(part, floor.loopIds)?.top) {
    const holes = new Set((part?.loops ?? []).filter(l => l.type === 'hole').map(l => l.id))
    const outline = floor.loopIds.filter(id => !holes.has(id))
    const draft = withDraftModelBottom(withDraftLoops(sourced, outline.length > 0 ? outline : floor.loopIds))
    useOperationCreateTarget.setState(targetOf(target.setupId, target.opType, draft), true)
    return
  }
  const picked = withDraftLoops(sourced, floor.loopIds)
  // a Chamfer runs along the face's edges at the face's own height; the face is not its floor
  const draft = floor.faceZ === undefined || FACE_EDGE_TYPES.has(target.opType) ? picked : withDraftFloor(picked, target.setupId, floor.faceZ)
  useOperationCreateTarget.setState(targetOf(target.setupId, target.opType, draft), true)
}

/** WO-3388 slice 3: a pick on a modelled part from the card (a face, the found holes). The part is
 *  the source, and the draft keeps the model references the window's Save writes for the same pick
 *  (replacing any it held in that role); Create keeps them only while that part is the source. */
export function pickLiveModelReferences(geometryId: string, role: ModelReference['role'], refs: readonly ModelReference[]): void {
  const target = useOperationCreateTarget.getState()
  if (!target) return
  const sourced = String((target.draft.params as Record<string, unknown> | undefined)?.geometryId ?? '') === geometryId
    ? target.draft
    : editDraftValue(target.draft, 'params.geometryId', geometryId)
  const before = Array.isArray(sourced.modelReferences) ? sourced.modelReferences as ModelReference[] : []
  const modelReferences = [...before.filter(r => r.role !== role), ...refs]
  useOperationCreateTarget.setState(targetOf(target.setupId, target.opType, { ...sourced, modelReferences }), true)
}

/** WO-3388 slice 4: the bores found on a part from the Bore card (Find bores). The part is the
 *  source and every bore is picked, as the window's Detect holes on a Bore sets them (cylinder
 *  bores, each to its own depth); a modelled part's found walls ride on the draft (never stored). */
export function pickLiveBores(geometryId: string, loopIds: readonly string[], binding: ModelBoreBinding | undefined): void {
  const target = useOperationCreateTarget.getState()
  if (!target) return
  const sourced = String((target.draft.params as Record<string, unknown> | undefined)?.geometryId ?? '') === geometryId
    ? target.draft
    : editDraftValue(target.draft, 'params.geometryId', geometryId)
  const picked = withDraftLoops(sourced, loopIds)
  const params = { ...(picked.params as Record<string, unknown>), geometrySource: 'cylinder', perBoreDepth: true }
  const draft: StoredOperation = { ...picked, params, [MODEL_BORE_BINDING]: binding }
  if (!binding) delete (draft as Record<string, unknown>)[MODEL_BORE_BINDING]
  useOperationCreateTarget.setState(targetOf(target.setupId, target.opType, draft), true)
}

/** Applies an edit to the live target. */
export function editLiveDraft(key: string, value: ParamValue): void {
  const target = useOperationCreateTarget.getState()
  if (target) useOperationCreateTarget.setState(editDraft(target, key, value), true)
}

/** Design parts D4: the person's Top/Bottom picks for an operation on a 2D part. */
export function editLiveFlatPicks(heights: Omit<FlatPartHeights, 'byUser'>, edge?: 'top' | 'bottom'): void {
  const target = useOperationCreateTarget.getState()
  if (target) useOperationCreateTarget.setState(targetOf(target.setupId, target.opType, withDraftFlatPicks(target.draft, heights, edge)), true)
}

export function selectLiveDraftLoops(loopIds: readonly string[]): void {
  const target = useOperationCreateTarget.getState()
  if (target) useOperationCreateTarget.setState(selectDraftLoops(target, loopIds), true)
}
