// WO-3300 (UI M2 W2-7a): the feature preview state types (baselines, candidates, dialog state).
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.
import { FeatureDag, ElementMap, RegenScheduler, type DagNodeSnapshot, type DagNodeInput, type RollbackMarker, type Command } from '../../../doc'
import type { FaceEditRequest, PlaneDef, BodyHandle, OpResult, Diag, StableId, FeatureVerdict, Vec3, FilletRequest, ChamferRequest, DefeatureReport } from '../../../geom/geom-service'
import type { ImagePlacement } from '../../../referenceImage/place'
import type { PlaneFrame, PickedPlaneKind, PointDefinitionKind, AxisDefinitionKind } from '../../../sketch3d'
import type { RetainedCachedBody } from '../../../viewport3d/GeometryCache'
import type { AxisPickedPoint, AxisPick } from '../dialogs/axisDatum'
import type { ChamferFeaturePayload, ChamferPreviewIntent } from '../dialogs/ChamferDialog'
import type { PickedLine, PickedPlanePick, PointPick } from '../dialogs/constructDatum'
import type { DefeatureFeaturePayload } from '../dialogs/DefeatureDialog'
import type { DraftFeaturePayload } from '../dialogs/DraftDialog'
import type { DraftFaceFrame } from '../dialogs/dressUpGeometry'
import type { FilletFeaturePayload, FilletPreviewIntent } from '../dialogs/FilletDialog'
import type { HoleSnapCandidate } from '../dialogs/HoleDialog'
import type { ConstructionPlaneType } from '../dialogs/OffsetPlaneDialog'
import type { ShellFeaturePayload } from '../dialogs/ShellDialog'
import type { FaceFrame } from '../gizmos'
import type { PristineGeometrySnapshot } from '../visibility'
import type { StlSharpEdge, StlEdgeChain } from '../workbench/stlFeatureEdits'
import type { StlModelFeature } from '../workbench/stlModelBody'
import { workbenchText } from './workbenchBasics'

/** WO UI-5: one entry of a body-producing feature node's accumulated
 *  push/pull history -- stored on `node.payload.faceEdits` (a plain array,
 *  same "the DAG node's own payload IS the state" contract BoxSizeDialog's
 *  size field and ExtrudeDialog's distance field already follow), never a
 *  separate DAG node. A push-pull edit isn't itself a new solid from a
 *  profile -- it re-shapes whichever feature owns the picked body -- so this
 *  rides the SAME EditFeaturePayloadCommand remove-then-reinsert-same-id
 *  undo machinery every other dialog Apply uses (see that command's own
 *  header comment), appended to on commit, replayed in order by the
 *  executor on every regen. */
export type FaceEditPayload = Pick<FaceEditRequest, 'featureKey' | 'kind' | 'delta'>

/**
 * Every feature operation executes against one explicit replay world. The live
 * scheduler and the Push/Pull transaction's candidate scheduler both use the
 * same executor factory; only the world's storage/presentation policy differs.
 */
export interface ReplayWorld {
  dag: FeatureDag
  map: ElementMap
  scheduler: RegenScheduler
  /** Scratch extrude previews must resolve datum targets against the live
   * scheduler: a fresh candidate scheduler cannot know that a retained frame
   * belongs to a currently failed/degraded plane. Live replay uses its world. */
  lookupExtrudePlaneTarget?: (nodeId: string) => PlaneDef | undefined
  bodyHandles: Map<string, BodyHandle>
  setFeatureVisible(featureId: string, visible: boolean): void
  disposePriorReplayHandle(featureId: string): Promise<void>
  disposeHandle(handle: BodyHandle): Promise<void>
  ownHandle(handle: BodyHandle): void
  inheritBodyAppearance(node: DagNodeSnapshot): void
  publishBody(featureId: string, handle: BodyHandle): Promise<void>
  migrateFaceIds(delta: NonNullable<OpResult['elementMap']>): void
  recomputeSketchProfile(nodeId: string): Promise<Diag[]>
}

/** WO UI-5: the toolbar "Push/Pull" toggle's own in-viewport interaction
 *  state, parallel to `SketchMode` above (a different in-viewport,
 *  click-to-pick + drag interaction, never a dialog):
 *   - 'arm'     : toolbar toggle is on, waiting for a supported face click.
 *   - 'mounted' : a supported face was picked; the gizmo is attached
 *                 and a drag may be in progress. `baseHandle` is the body's
 *                 CURRENT COMMITTED kernel handle (pre-this-gesture) that
 *                 every preview call re-derives from -- never mutated by a
 *                 preview itself (mission #2's "preview never enters command
 *                 history" -- see handlePushPullPreview). */
/** WO UI-14A-R3 (UI-14A-R2.audit.json blocker): the IDENTITY of one mounted
 *  push/pull gesture. Minted by handlePushPullPick, carried ON the 'mounted'
 *  mode object itself -- so every closure that can end it (the gizmo's own
 *  onChange, the shared AnchoredValueEntry's Apply/Cancel callbacks -- WO
 *  UI-79 F-A removed the gizmo's onCommit seam entirely -- the Escape keydown
 *  effect) automatically captures the token
 *  of the gesture it was built for, with no extra plumbing. Retired (the live
 *  ref set to null) in the gesture end's `finally`, which is what makes "is the
 *  gesture that is asking still the LIVE one?" answerable SYNCHRONOUSLY, from
 *  any callback, at any point in React's cleanup tail. See
 *  pushPullActiveGestureRef for the full tail enumeration. */
export type PushPullGesture = { readonly id: number }

export type PushPullMode =
  | { kind: 'none' }
  /** P1-91: `note` is the line when the selection made before Push/pull did not fit (says why). */
  | { kind: 'arm'; note?: string }
  | {
      kind: 'mounted'
      gesture: PushPullGesture
      /** Upstream body used as the kernel input for every preview. */
      ownerId: string
      /** Current live body whose visible mesh the transient preview replaces.
       *  For edit mode this is derived from the replayed DAG lineage, so a
       *  downstream body-producing feature is targeted instead of the hidden
       *  push/pull node it consumes. */
      previewFeatureId: string
      faceId: string
      frame: FaceFrame
      baseHandle: BodyHandle
      /** Committed presentation body restored by Cancel/Escape. */
      restoreHandle: BodyHandle
      /** Exact committed cache/BVH/geometry presentation retained while preview replaces it. */
      presentation: RetainedCachedBody
      /** Exact committed visibility-collapse source restored with the presentation. */
      pristine: PristineGeometrySnapshot | undefined
      /** Existing push/pull node for edit mode; null for a new feature. */
      editFeatureId: string | null
    }

/** The 'mounted' variant, named -- the ONE shape the gizmo's live seams
 *  (runPushPullPreview, handlePushPullCommit) accept. Carrying the full
 *  variant (rather than a structural {ownerId,faceId,baseHandle}) is what puts
 *  `gesture` in their hands. */
export type PushPullMounted = Extract<PushPullMode, { kind: 'mounted' }>

/** WO UI-14A-R3 (UI-14A-R2.audit.json finding 3): the EXCEPTION policy for a
 *  gesture end. Both handlers are `void`-called from a gizmo/DOM seam, so a
 *  re-thrown kernel failure would surface only as an unhandled rejection; and
 *  because the R3 token is retired in the `finally`, a handler that threw
 *  before its own `setPushPullMode({kind:'none'})` would leave a gizmo mounted
 *  whose every seam (preview, commit, cancel) now refuses -- a wedged, silently
 *  inert gizmo, strictly worse than the wedged lock the R2 `finally` was added
 *  to prevent. So a throwing gesture end drops to idle and surfaces the reason
 *  through the same pushPullRefusal hint every other refusal uses ("never a
 *  silent no-op"). Bound by the exception-path test in
 *  SolidsWorkbenchPage.pushPull.test.tsx. */
export function pushPullGestureFailureReason(err: unknown): string {
  const detail = err instanceof Error ? err.message : String(err)
  return workbenchText('SolidsWorkbenchPage.pushPullCouldNotFinishTheGestureWasDiscarded', { detail: String(detail) })
}

// WO UI-17 (criterion 2): the SKC-15B PACKAGE_SKETCH_TOOLS button strip
// (`PackageSketchToolLauncher`) is deleted -- the in-session tool launcher is
// now the right rail's sketch mode (workbench/WorkbenchToolRail.tsx), which
// carries the SAME testids (workbench-package-tool-<id>, a superset of the old
// seven) and the same hold-no-state contract: it reads `useSketcherTool()` and
// dispatches `sketcherTools.armTool()`, nothing else. The prompt bar, confirm
// overlay, dimension labels and context menu stay <SketcherOverlays/>'s.

export interface OffsetPlaneSource {
  id: string
  label: string
  frame: PlaneFrame
  supportInput?: DagNodeInput
}

// ---- WO-030 (UI-107 slice 1): Offset plane on the shared FeaturePreviewSession.
// The first NON-BODY (datum) feature on the session, kept deliberately minimal:
// there is no kernel scratch replay -- the "pre-feature body" is the resolved
// source-plane frame and the candidate is the pure-math offset frame
// (makeOffsetPlaneFrame), painted as a session-owned ghost glyph. Apply still
// commits through applyOffsetPlane's single command (one undo step); the
// session's only authority is the ghost presentation, which is exactly what
// rolls back on cancel/refusal/error. Slice 9 (reattach) generalizes further.
export interface OffsetPlanePreviewBaseline {
  readonly mode: 'create' | 'edit'
  /** offset, midplane or angle: which kind's refusal wording to use. */
  readonly planeType: ConstructionPlaneType
  /** Serialized live dag at session open; evaluation refuses if it drifts. */
  readonly dag: string
  readonly sourceId: string
  readonly sourceFrame: PlaneFrame
  readonly sourceLabel: string
  /** Midplane only: the second plane. */
  readonly secondSourceId?: string
  readonly secondFrame?: PlaneFrame
  /** Edit mode only: the datum being edited (its committed glyph is hidden
   *  while the ghost previews) and its committed frame for continuity. */
  readonly featureId: string | null
  readonly priorFrame?: PlaneFrame
}

export interface OffsetPlanePreviewCandidate {
  readonly frame: PlaneFrame
  readonly name: string
}

/** Scene identity of the session-owned ghost glyph (never a real dag node id). */
export const OFFSET_PLANE_PREVIEW_GHOST_ID = 'offset-plane-preview-ghost'

export type TreeSketchPick = {
  readonly sketchId: string
  readonly nonce: number
}

export let treeSketchPickNonceSequence = 0
/** WO-3300: `++treeSketchPickNonceSequence` for the files the page was split into. */
export function nextTreeSketchPickNonce(): number {
  return ++treeSketchPickNonceSequence
}

export type PickedPlaneCreateDialog = {
  kind: 'picked-plane'; mode: 'create'; planeType: PickedPlaneKind; initialName: string
  points?: AxisPickedPoint[]; lines?: PickedLine[]; pick?: PickedPlanePick; liveFlip?: boolean
  /** LATER-6, through a point parallel to a plane: the datum plane chosen ('' = `planeFace`, a clicked flat face) */
  planeId?: string; planeFace?: PointPlaneFace
}
export type PointPlaneFace = { faceId: StableId; ownerId: string; frame: Pick<PlaneFrame, 'origin' | 'normal'> }
export type PointCreateDialog = {
  kind: 'point-datum'; mode: 'create'; pointType: PointDefinitionKind; initialName: string
  line?: PickedLine; planeId?: string; planeFace?: PointPlaneFace; pick?: PointPick
}

export type DialogState =
  | { kind: 'none' }
  | { kind: 'reference-image'; mode: 'edit'; featureId: string; calibrationSerial?: number; placementPreview?: { x: number; y: number }; scalePreview?: ImagePlacement }
  | {
      kind: 'offset-plane'; mode: 'create'; sources: OffsetPlaneSource[]; initialSourceId: string; initialName: string
      /** offset (default), midplane or angle: one dialog, one preview session, one Apply path */
      planeType?: ConstructionPlaneType
      /** midplane: the second plane, and which of the two the next viewport pick fills */
      initialSecondSourceId?: string
      pickSlot?: 'first' | 'second'
    }
  | { kind: 'offset-plane'; mode: 'edit'; featureId: string; planeType: ConstructionPlaneType }
  // WO-2222: Construct Axis. The Type sets the viewport pick filter; `pick` is what the last pick made,
  // `firstPoint` the first vertex of a two-point axis while the second is awaited.
  // `liveFlip` is the palette's Flip box as typed, for the viewport glyph before Apply.
  | { kind: 'axis'; mode: 'create'; axisType: AxisDefinitionKind; initialName: string; pick?: AxisPick; firstPoint?: AxisPickedPoint; liveFlip?: boolean }
  | { kind: 'axis'; mode: 'edit'; featureId: string; liveFlip?: boolean }
  // WO-2223: Construct, second wave. A plane from picks (three points, two edges, tangent) and a
  // Point. `points` / `lines` are the picks so far, `pick` what they make once complete; a Point's
  // edge meets `planeId` (a datum plane), or `planeFace` when a flat face was clicked instead.
  | PickedPlaneCreateDialog
  | { kind: 'picked-plane'; mode: 'edit'; featureId: string; liveFlip?: boolean }
  | PointCreateDialog
  | { kind: 'point-datum'; mode: 'edit'; featureId: string }
  // WO SKETCH-PLANE-INWORKSPACE (Operator Q-68 item 4): the 'sketch-plane' chooser modal is GONE --
  // "New sketch" arms an in-workspace plane pick (armBasePlanePick) directly, no dialog step.
  // RECT-DIALOG-REMOVAL (Operator Q-69): the 'sketch' DialogState kind (create AND
  // edit) is GONE -- create mode was already unreachable (SKC-PARAM-RECT-REMOVAL
  // killed the last call site), and edit mode's own dialog is deleted below; see
  // the 'sketch' case in editEntryFor's switch for the named refusal that
  // replaced it.
  | { kind: 'extrude'; mode: 'create' | 'edit'; featureId?: string; treeSketchPick?: TreeSketchPick }
  | { kind: 'revolve'; mode: 'create' | 'edit'; featureId?: string; treeSketchPick?: TreeSketchPick }
  | { kind: 'boolean'; mode: 'create' }
  | { kind: 'boolean'; mode: 'edit'; featureId: string }
  | { kind: 'body-copies'; mode: 'create' }
  | { kind: 'body-copies'; mode: 'edit'; featureId: string }
  | { kind: 'mirror'; mode: 'create' }
  | { kind: 'mirror'; mode: 'edit'; featureId: string }
  | { kind: 'feature-pattern'; mode: 'create'; seedFeatureId: string }
  | { kind: 'feature-pattern'; mode: 'edit'; featureId: string }
  | { kind: 'fillet'; mode: 'create'; ownerId?: string; edgeIds: string[] }
  | { kind: 'fillet'; mode: 'edit'; featureId: string; selectedEdgeIds: string[] }
  | { kind: 'fillet'; mode: 'imported-edit'; ownerId: string; featureKey: string; faceId: string; currentRadius: number }
  | { kind: 'defeature'; mode: 'create'; ownerId: string; recognizeBodyId: string; verdicts: FeatureVerdict[] }
  | { kind: 'defeature'; mode: 'edit'; ownerId: string; recognizeBodyId: string; verdicts: FeatureVerdict[]; featureId: string; initialFeatureKeys: string[] }
  | { kind: 'chamfer'; mode: 'create'; ownerId?: string; edgeIds: string[] }
  | { kind: 'chamfer'; mode: 'edit'; featureId: string; selectedEdgeIds: string[] }
  | { kind: 'chamfer'; mode: 'imported-edit'; ownerId: string; featureKey: string; faceId: string; currentDistance: number }
  | { kind: 'shell'; mode: 'create'; ownerId?: string; faceIds: string[] }
  | { kind: 'shell'; mode: 'edit'; featureId: string; selectedFaceIds: string[] }
  | { kind: 'draft'; mode: 'create'; ownerId: string; faceIds: string[]; selectedFaceFrame?: DraftFaceFrame }
  | { kind: 'draft'; mode: 'edit'; featureId: string }
  | { kind: 'sweep'; mode: 'create' | 'edit'; featureId?: string; treeSketchPick?: TreeSketchPick }
  | { kind: 'loft'; mode: 'create' | 'edit'; featureId?: string; treeSketchPick?: TreeSketchPick }
  | {
      kind: 'hole'
      mode: 'create'
      ownerId: string
      faceId: string
      origin: Vec3
      normal: Vec3
      snapCandidates: HoleSnapCandidate[]
      selectedSnapId: string
      hoveredSnapId: string | null
    }
  | { kind: 'hole'; mode: 'edit'; featureId: string }
  /** WO-2089: the Hole and Chamfer dialogs open on the STL body - the hole
   *  placed at a point of its surface, the chamfer on its picked sharp edges.
   *  Their preview and Apply are the STL tool session's (a boolean-body edit
   *  in the row's journal), not a DAG feature. */
  | { kind: 'stl-hole'; origin: Vec3; normal: Vec3 }
  | { kind: 'stl-chamfer'; edges: StlSharpEdge[] }
  /** WO-3092: Fillet opens on the STL's picked sharp edges (each a whole
   *  tangent run - a hole's rim all the way round); a boolean-body edit too. */
  | { kind: 'stl-fillet'; edges: StlEdgeChain[] }
  /** WO-2090: Shell and Draft open on the STL body's flat faces - the faces
   *  to open; the neutral face, then the faces to draft. Their preview and
   *  Apply are the STL tool session's too (a boolean-body edit). */
  | { kind: 'stl-shell'; faces: StlModelFeature[] }
  | { kind: 'stl-draft'; neutral: StlModelFeature; step: 'neutral' | 'faces'; faces: StlModelFeature[] }
  /** WO UI-58: demoted supplement list ONLY -- the primary resize-hole flow
   *  is the armed in-viewport pick (resizeHolePickMode below), which owns no
   *  DialogState of its own (it is not a modal). This kind's rows are
   *  derived fresh from resizeHoleVerdictsRef at open time -- no payload. */
  | { kind: 'resize-hole' }

/** WO-2089: how near (on screen) a click must land to an STL sharp edge for
 *  Chamfer to pick it, and the least that reaches on the part, mm. */
export const STL_EDGE_PICK_PX = 8
/** WO-3092: the STL edges the open Chamfer or Fillet has picked (drawn over the part). */
export function stlPickedEdges(dialog: DialogState): ReadonlyArray<StlSharpEdge | StlEdgeChain> {
  return dialog.kind === 'stl-chamfer' || dialog.kind === 'stl-fillet' ? dialog.edges : []
}
export const STL_EDGE_PICK_FLOOR_MM = 0.25
/** WO-2089: what the STL Hole's Apply guard answers once the STL edit is
 *  recorded - it stops HoleDialog committing a kernel feature too. The
 *  dialog is closing as it is returned, so it is never shown. */


export const DEFEATURE_PREVIEW_BODY_ID = '__defeature-preview__'
export const DEFEATURE_PREVIEW_SOURCE_BODY_ID = '__defeature-preview-source__'

export const DRAFT_PREVIEW_BODY_ID = '__draft-preview__'

export const FILLET_PREVIEW_BODY_ID = '__fillet-preview__'

export const CHAMFER_PREVIEW_BODY_ID = '__chamfer-preview__'

export const SHELL_PREVIEW_BODY_ID = '__shell-preview__'

export const RESIZE_HOLE_PREVIEW_BODY_ID = '__resize-hole-preview__'

export const MIRROR_PREVIEW_BODY_ID = '__mirror-preview__'

export const FEATURE_PATTERN_PREVIEW_BODY_ID = '__feature-pattern-preview__'


export interface DraftPreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  readonly featureId: string
  /** Body presentation replaced by the transient candidate. Create replaces
   *  the owner; edit replaces the feature's currently-applied result. */
  readonly presentationSourceId: string
  readonly directDownstreamIds: string[]
}

export interface DraftPreviewCandidate {
  readonly featureId: string
  readonly payload: DraftFeaturePayload
  readonly body: BodyHandle
  readonly result: OpResult
}

export interface FilletPreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  readonly featureId: string
  readonly presentationSourceId: string
  readonly directDownstreamIds: string[]
  readonly selection: {
    readonly selected: StableId[]
    readonly hovered: StableId | null
  }
}

export interface FilletPreviewCandidate {
  readonly featureId: string
  readonly payload: FilletFeaturePayload
  readonly body: BodyHandle
  readonly result: OpResult
}

export interface ImportedFilletFeaturePayload extends FilletFeaturePayload {
  /** A recognized imported blend is re-driven by remove + recovered-edge
   * fillet, not by applying another fillet to the already-rounded edge. */
  importedFeatureKey: string
  importedOriginalRadius: number
  importedFaceId: string
}

export interface ImportedFilletRequest extends FilletRequest {
  importedFeatureKey: string
}

export function importedFilletRequest(featureId: string, body: BodyHandle, payload: ImportedFilletFeaturePayload): ImportedFilletRequest {
  return {
    featureId,
    body,
    edges: [payload.importedFaceId],
    radius: payload.radius,
    propagateTangent: true,
    importedFeatureKey: payload.importedFeatureKey,
  }
}

export function isImportedFilletPayload(payload: FilletFeaturePayload): payload is ImportedFilletFeaturePayload {
  const candidate = payload as Partial<ImportedFilletFeaturePayload>
  return typeof candidate.importedFeatureKey === 'string' &&
    candidate.importedFeatureKey.length > 0 &&
    typeof candidate.importedOriginalRadius === 'number' &&
    Number.isFinite(candidate.importedOriginalRadius) &&
    typeof candidate.importedFaceId === 'string' &&
    candidate.importedFaceId.length > 0
}

export function importedFilletIntent(
  intent: FilletPreviewIntent,
  edit: { featureKey: string; originalRadius: number; faceId: string },
): FilletPreviewIntent {
  return {
    ...intent,
    payload: {
      ...intent.payload,
      importedFeatureKey: edit.featureKey,
      importedOriginalRadius: edit.originalRadius,
      importedFaceId: edit.faceId,
    } as ImportedFilletFeaturePayload,
  }
}

/** WO-2766: an imported chamfer chain re-driven at a new distance - the
 * Chamfer counterpart of ImportedFilletFeaturePayload (remove the chain, then
 * chamfer the recovered sharp edges). */
export interface ImportedChamferFeaturePayload extends ChamferFeaturePayload {
  importedFeatureKey: string
  importedOriginalDistance: number
  importedFaceId: string
}

export function importedChamferRequest(featureId: string, body: BodyHandle, payload: ImportedChamferFeaturePayload): ChamferRequest & { importedFeatureKey: string } {
  return {
    featureId,
    body,
    edges: [payload.importedFaceId],
    distance: payload.distance,
    propagateTangent: true,
    importedFeatureKey: payload.importedFeatureKey,
  }
}

export function isImportedChamferPayload(payload: ChamferFeaturePayload): payload is ImportedChamferFeaturePayload {
  const candidate = payload as Partial<ImportedChamferFeaturePayload>
  return typeof candidate.importedFeatureKey === 'string' &&
    candidate.importedFeatureKey.length > 0 &&
    typeof candidate.importedOriginalDistance === 'number' &&
    Number.isFinite(candidate.importedOriginalDistance) &&
    typeof candidate.importedFaceId === 'string' &&
    candidate.importedFaceId.length > 0
}

export function importedChamferIntent(
  intent: ChamferPreviewIntent,
  edit: { featureKey: string; originalDistance: number; faceId: string },
): ChamferPreviewIntent {
  return {
    ...intent,
    payload: {
      ...intent.payload,
      importedFeatureKey: edit.featureKey,
      importedOriginalDistance: edit.originalDistance,
      importedFaceId: edit.faceId,
    } as ImportedChamferFeaturePayload,
  }
}

// ---- WO-035 (UI-107 slice 2): Extrude on the shared FeaturePreviewSession.
// First PROFILE-CONSUMING adapter (sketch profile + newBody/add/cut target) --
// the template revolve/sweep/loft will reuse. Evaluation is a real-kernel
// scratch replay exactly like the dress-ups (restored dag + RecordingElementMap
// + RegenScheduler through the SAME makeReplayExecutor), but the pre-feature
// body differs: newBody has NO pre-feature state (null), add/remove/intersect
// restore the TARGET body. Apply re-executes the dialog's one history command
// (offset-plane template) behind the required commit-time guard; the scratch
// candidate body is preview-only and never adopted.
export interface ExtrudePreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  /** Edit: the real node id. Create: the id the next Apply will mint. */
  readonly featureId: string
  /** The add/remove/intersect target whose restored body seeds the scratch
   *  world; null for newBody. */
  readonly targetFeatureId: string | null
  /** Every live body the scratch end-condition resolver may inspect. */
  readonly supportBodyIds: string[]
  /** Body presentation hidden behind the ghost while previewing: the target
   *  (create add/remove/intersect), the feature's rendered result (edit), or
   *  nothing (create newBody). */
  readonly presentationSourceId: string | null
}

export type ExtrudePreviewBodies = Map<string, BodyHandle>

export interface ExtrudePreviewCandidate {
  readonly featureId: string
  readonly body: BodyHandle
  readonly result: OpResult
}

export const EXTRUDE_PREVIEW_BODY_ID = '__extrude-preview__'


// ---- WO-039 (UI-107 slice 3): Revolve on the shared FeaturePreviewSession.
// Extrude's profile-consuming adapter template (WO-035, above) minus the
// add/cut target -- revolve authors newBody only, so there is never a
// pre-feature body (materializePreFeature returns null) and create hides no
// presentation source. The axis reference the census names is fixed world-Z
// (RevolveAxisReference): it rides in the intent so the Apply guard's intent
// equality covers it, and the page highlights the axis line in the viewport
// while the dialog previews (the edit contract's "saved profile AND axis
// references"). Apply re-executes the dialog's one history command behind the
// same commit-time guard; the scratch candidate body is preview-only.
export interface RevolvePreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  /** Edit: the real node id. Create: the id the next Apply will mint. */
  readonly featureId: string
  /** Body presentation hidden behind the ghost while previewing: the
   *  feature's rendered result (edit) or nothing (create -- newBody). */
  readonly presentationSourceId: string | null
}

export interface RevolvePreviewCandidate {
  readonly featureId: string
  readonly body: BodyHandle
  readonly result: OpResult
}

export const REVOLVE_PREVIEW_BODY_ID = '__revolve-preview__'

/** World-Z axis-highlight half-length -- generously past any workbench body
 *  (same fixed-extent spirit as the base-plane glyphs). */
export const REVOLVE_AXIS_HIGHLIGHT_SPAN = 500

// ---- WO-042 (UI-107 slice 4): Hole on the shared FeaturePreviewSession.
// The delivered DRESS-UP template (fillet/chamfer/shell: single owner body,
// face ref, numeric params), per the WO-019 census -- NOT the extrude profile
// template. Evaluation is a real-kernel scratch replay (restored dag +
// RecordingElementMap + RegenScheduler through the SAME makeReplayExecutor)
// seeded with the RESTORED owner body (shell's materializePreFeature shape:
// hole mutates its owner in place, so the scratch owner must carry the live
// owner's element-map identity). Apply re-executes the dialog's one history
// command behind the commit-time guard; the scratch candidate body is
// preview-only and never adopted. The edit contract's saved references are
// restored visibly: the saved FACE via pickHighlightSelectionRef selection
// painted onto an interaction overlay over the ghost (shell's mechanism),
// and the saved SEED POINT via a marker line-cross scene object
// (userData.holeSeedKey) that tracks the live intent.
export interface HolePreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  /** Edit: the real node id. Create: the id the next Apply will mint. */
  readonly featureId: string
  /** Body presentation hidden behind the ghost while previewing: the owner
   *  (create -- hole supersedes it) or the feature's rendered result (edit). */
  readonly presentationSourceId: string
}

export interface HolePreviewCandidate {
  readonly featureId: string
  readonly body: BodyHandle
  readonly result: OpResult
}

export const HOLE_PREVIEW_BODY_ID = '__hole-preview__'

/** Every scratch body a feature preview paints. */
export const PREVIEW_BODY_IDS: ReadonlySet<string> = new Set([
  DEFEATURE_PREVIEW_BODY_ID, DRAFT_PREVIEW_BODY_ID, FILLET_PREVIEW_BODY_ID, CHAMFER_PREVIEW_BODY_ID,
  SHELL_PREVIEW_BODY_ID, RESIZE_HOLE_PREVIEW_BODY_ID, MIRROR_PREVIEW_BODY_ID, FEATURE_PATTERN_PREVIEW_BODY_ID,
  EXTRUDE_PREVIEW_BODY_ID, REVOLVE_PREVIEW_BODY_ID, HOLE_PREVIEW_BODY_ID,
])

/** A preview body's depth offset. Every modeled body is pushed back 1.5/1.5 so
 *  its own edges win; a preview sits one step nearer (0.5/0.5), so where it
 *  lies on a body that stays visible (a new body extruded from the profile
 *  that made it) the preview wins instead of striping. */
export const PREVIEW_BODY_DEPTH_OFFSET = { factor: 0.5, units: 0.5 } as const

/** Pulls a preview body's surface in front of a coincident live body. */
export function stylePreviewBodyMaterial(featureId: string, material: { polygonOffset: boolean, polygonOffsetFactor: number, polygonOffsetUnits: number }): void {
  if (!PREVIEW_BODY_IDS.has(featureId)) return
  material.polygonOffset = true
  material.polygonOffsetFactor = PREVIEW_BODY_DEPTH_OFFSET.factor
  material.polygonOffsetUnits = PREVIEW_BODY_DEPTH_OFFSET.units
}

/** Seed-point marker half-length: small enough to read as a point marker,
 *  large enough to be visible over the ghost at workbench scale. */
export const HOLE_SEED_HIGHLIGHT_SPAN = 6

/** WO-035: regen (re)writes DERIVED state onto dag nodes asynchronously --
 *  a package sketch's `profile`/`regions` land via recomputeSketchProfile some
 *  time after Finish, and every pass may refresh per-node `diagnostics`,
 *  `degraded`, and `lastGoodBoundTo`. The extrude preview's drift checks must
 *  compare AUTHORED state only (id/kind/consumes/refs/payload/suppressed/
 *  hidden), or a background derived write would falsely refuse a session
 *  opened in the gap. The scratch replay itself still uses the FULL snapshot
 *  (and re-derives a missing sketch profile exactly as the live pass would). */
export function stripDerivedRegenState(serializedDag: string): string {
  const parsed = JSON.parse(serializedDag) as {
    nodes: Array<{ kind: string; payload: Record<string, unknown> } & Record<string, unknown>>
  }
  for (const node of parsed.nodes) {
    delete node.diagnostics
    delete node.degraded
    delete node.lastGoodBoundTo
    if (node.kind === 'sketch') {
      delete node.payload.profile
      delete node.payload.regions
    }
  }
  return JSON.stringify(parsed)
}

export interface FilletEditPickPresentationRestore {
  readonly ownerId: string
  readonly presentationSourceId: string
  readonly ownerMeshVisible: boolean
  readonly ownerEdgesVisible: boolean
  readonly sourceMeshVisible: boolean
  readonly sourceEdgesVisible: boolean
}

export interface ChamferEditPickPresentationRestore {
  readonly ownerId: string
  readonly presentationSourceId: string
  readonly ownerMeshVisible: boolean
  readonly ownerEdgesVisible: boolean
  readonly sourceMeshVisible: boolean
  readonly sourceEdgesVisible: boolean
}

export interface ChamferPreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  readonly featureId: string
  readonly presentationSourceId: string
  readonly directDownstreamIds: string[]
  readonly selection: {
    readonly selected: StableId[]
    readonly hovered: StableId | null
  }
}

export interface ChamferPreviewCandidate {
  readonly featureId: string
  readonly payload: ChamferFeaturePayload
  readonly body: BodyHandle
  readonly result: OpResult
}

export interface ShellEditPickPresentationRestore {
  readonly ownerId: string
  readonly presentationSourceId: string
  readonly ownerMeshVisible: boolean
  readonly ownerEdgesVisible: boolean
  readonly sourceMeshVisible: boolean
  readonly sourceEdgesVisible: boolean
}

export interface ShellPreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  readonly featureId: string
  readonly presentationSourceId: string
  readonly directDownstreamIds: string[]
  readonly selection: {
    readonly selected: StableId[]
    readonly hovered: StableId | null
  }
}

export interface ShellPreviewCandidate {
  readonly featureId: string
  readonly payload: ShellFeaturePayload
  readonly body: BodyHandle
  readonly result: OpResult
}

/**
 * Record a command whose document mutation already crossed a serialized
 * adoption boundary. CommandHistory.execute() normally applies before it
 * records, so the first do() must be swallowed; later redo() calls delegate
 * normally. This keeps the Chamfer history action invisible until its async
 * handle disposal/downstream replay has finished without losing ordinary
 * undo/redo semantics afterward.
 */
export function alreadyAppliedHistoryCommand(command: Command): Command {
  let skipInitialDo = true
  return {
    label: command.label,
    do: (dag) => {
      if (skipInitialDo) {
        skipInitialDo = false
        return
      }
      command.do(dag)
    },
    undo: (dag) => command.undo(dag),
    serialize: () => command.serialize(),
  }
}

export interface DefeaturePreviewBaseline {
  readonly mode: 'create' | 'edit'
  readonly dag: string
  readonly featureOrder: string[]
  readonly rollbackMarker: RollbackMarker
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
  readonly ownerId: string
  readonly featureId: string
  readonly presentationSourceId: string
  readonly directDownstreamIds: string[]
}

export interface DefeaturePreviewPreFeature {
  readonly body: BodyHandle
  readonly elementMapDeltas: NonNullable<OpResult['elementMap']>[]
}

export interface DefeaturePreviewCandidate {
  readonly featureId: string
  readonly payload: DefeatureFeaturePayload
  readonly body: BodyHandle
  readonly sourceBody: BodyHandle
  readonly result: OpResult & { readonly report?: DefeatureReport }
}
