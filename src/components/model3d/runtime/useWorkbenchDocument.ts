// WO-3300 (UI M2 W2-7a): the document, session, history and the scene state.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { FeatureDag, TreeFolderStore, type FeatureOp, type ModelSession, createModelSession, isGenesisNodeId } from '../../../doc'
import { type PendingDocumentSeedLease, peekPendingDocumentSeed, RecordingElementMap, seedRecordingElementMap, LEGACY_MODEL_ITEM_ID } from '../../../doc/documentHolder'
import type { LoadedDocument } from '../../../doc/persist'
import { type GeomClient, type GeometrySnapshot, createGeomService } from '../../../geom'
import type { BodyHandle, StableId, PathChain } from '../../../geom/geom-service'
import { useText } from '../../../i18n'
import { DEFAULT_SHADING_MODE, type MaterialBaseline } from '../../../lib/viewport/displayModes'
import { resolveModeledBodyVisualStyle } from '../../../lib/viewport/lighting/bodyVisualStyle'
import { resolveSelectionGlowColors, DEFAULT_SELECTION_GLOW } from '../../../lib/viewport/lighting/selectionGlowTokens'
import { DEFAULT_VIEWPORT_THEME } from '../../../lib/viewport/lighting/viewportThemes'
import { type Sketch3dSolveService, type PlaneFrame, isOffsetPlaneDatumPayload, createSketch3dSolveService } from '../../../sketch3d'
import { useCamStore } from '../../../store'
import { useModelSelectionBridge } from '../../../store/modelSelectionBridge'
import { useUiPrefs } from '../../../store/uiPrefs'
import type { ShadingMode } from '../../../types'
import { type SelectedBodyMaterialState, PickEngine, GeomBridgeSession, DEFAULT_HIGHLIGHT_COLORS, DEFAULT_EDGE_HIGHLIGHT_COLORS, INTERACTION_HOVER_ORANGE, INTERACTION_ORANGE, type RayLike } from '../../../viewport3d'
import { usePanelCollapsed } from '../../common/CollapsiblePanel'
import { AppearanceStore } from '../appearance'
import { cosmeticThreadRings } from '../dialogs/HoleDialog'
import { isWorkbenchBodyOpType, liveBodyFeatureIds } from '../bodyLineage'
import type { BodyListEntry } from '../BodyListPanel'
import { type SceneRuntime, createDefaultSceneRuntime } from '../sceneRuntime'
import { VisibilityStore, type PristineGeometrySnapshot } from '../visibility'
import { seedGenesisNodes } from '../workbench/basePlanes'
import { buildGenesisGlyph, buildReferencePlaneGlyph, disposeGenesisGlyph } from '../workbench/genesisGlyphs'
import { ModelGeometryCache } from '../workbench/modelGeometryCache'
import type { ProfilePickResult } from '../workbench/profileRegionPicker'
import type { SolverAvailability } from '../workbench/solverAvailability'
import { GEOMETRY_INIT_MAX_ATTEMPTS } from './geometryBoot'
import type { ProfilePickMode } from './pickModes'
import type { DialogState } from './previewTypes'
import { type MeshPair, type BodyInteractionPresentation, type SketchMode, type AmbientGenesisGlyphMap, createAmbientGenesisGlyphMap, WORKBENCH_LEFT_PANEL_KEY, isFinitePlaneFrame } from './workbenchBasics'
import { currentBodyOwnerForRenderedHit } from './workbenchDiagnostics'
import type { SolidsWorkbenchPageProps } from './workbenchProps'
import { useRef, useCallback, useState, useEffect, useMemo } from 'react'
import * as THREE from 'three'

export function useWorkbenchDocument({
  createClient = createGeomService,
  createSceneRuntime = createDefaultSceneRuntime,
  geometryBootPolicy,
  createSolveService = createSketch3dSolveService,
  createPushPullTestDriver,
  initialDebugScene,
  embedded = false,
  modelItemId = LEGACY_MODEL_ITEM_ID,
}: SolidsWorkbenchPageProps) {
  const workbenchText = useText('sketch-and-model-workbench')
  const GEOMETRY_INIT_EXHAUSTED_STATUS =
  workbenchText('SolidsWorkbenchPage.the3DGeometryEngineDidNotLoadAfterAttempts', { GEOMETRY_INIT_MAX_ATTEMPTS: String(GEOMETRY_INIT_MAX_ATTEMPTS) })
  const STALE_HOLE_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleHolePreviewPaint')))
  const STALE_REVOLVE_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleRevolvePreviewPaint')))
  const STALE_EXTRUDE_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleExtrudePreviewPaint')))
  const STALE_RESIZE_HOLE_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleResizeHolePreviewPaint')))
  const STALE_SHELL_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleShellPreviewPaint')))
  const STALE_CHAMFER_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleChamferPreviewPaint')))
  const STALE_FILLET_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleFilletPreviewPaint')))
  const STALE_DRAFT_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleDraftPreviewPaint')))
  const STALE_DEFEATURE_PREVIEW_PAINT = Object.freeze(new Error(workbenchText('SolidsWorkbenchPage.staleDefeaturePreviewPaint')))
  const STL_HOLE_RECORDED = workbenchText('SolidsWorkbenchPage.theHoleIsDrilledInTheSTL')
  const STALE_PREVIEW_PAINT = new Error(workbenchText('SolidsWorkbenchPage.ui5R2StalePushPullPreviewPaintAborted'))
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const runtimeRef = useRef<SceneRuntime | null>(null)
  /**
   * MODEL-TRANSITION-RELIABILITY: every mount-effect instance owns a unique
   * epoch. StrictMode can tear down and restart the effect on the same
   * component/ref set, so a boolean alone is insufficient: the replacement
   * effect would make an old continuation look live again.
   */
  const bootOwnershipEpochRef = useRef(0)
  /** WO SKC-15B: the sketcher package's `notice` sink -> the page's BottomConsole. Held in a ref
   *  because the port that calls it is a MODULE CONST, bound once, and must not be rebuilt when the
   *  store action's identity changes. Populated by an effect below `addConsoleEvent`'s own hook. */
  const addConsoleEventRef = useRef<
    ((evt: { severity: 'info' | 'success' | 'warning' | 'error'; source: string; message: string }) => void) | null
  >(null)

  /**
   * WO SKC-15C: the SAFE console-notification sink. A notice to the BottomConsole is ADVISORY -- it
   * must never abort the flow that emitted it.
   *
   * THE DEFECT THIS FIXES. `finishPackageSketch` writes a warning when a sketch has no closed profile
   * ("Sketch saved without a profile (open-loop): ..."). The underlying `addConsoleEvent` action
   * lives on the CAM store, whose persist middleware writes to `localStorage`. When that write throws
   * -- a broken/absent storage backend, quota exhaustion, private-mode Safari, or a jsdom test
   * environment with no real localStorage -- the throw propagated OUT of Finish, AFTER the session
   * had already been torn down but BEFORE `fullResync` ran. The result was a sketch that finished
   * invisibly: its outline never got painted, and the console line meant to explain the missing
   * profile was itself what suppressed it. An OPEN sketch is the COMMON case (three sides of a
   * rectangle, mid-draw), so this was not an edge case. Swallow-and-console: the user still gets the
   * information in the devtools, and the sketch still finishes and renders.
   */
  const notify = useCallback((severity: 'info' | 'success' | 'warning' | 'error', message: string): void => {
    try {
      addConsoleEventRef.current?.({ severity, source: 'workbench', message })
    } catch (err) {
      console.error(workbenchText('SolidsWorkbenchPage.solidsworkbenchpageTheConsoleSinkThrewForANotice', { severity: String(severity), message: String(message) }), err)
    }
  }, [])

  const clientRef = useRef<GeomClient | null>(null)
  /** WO-2121: set by the boot effect -- starts a fresh geometry worker in
   *  place of the running one (see handleKernelCancel). Null for a client that
   *  cannot be abandoned (a same-thread test client) and after unmount. */
  const kernelRestartRef = useRef<((reason: string) => { abandonOld: () => void; booted: Promise<boolean> } | null) | null>(null)
  /** WO-2796: bumped by every kernel Cancel (handleKernelCancel) before it
   *  rejects the waiting calls, so a step that awaits the kernel BEFORE it
   *  changes the model (Import's solid-count probe) can tell the operator's
   *  Cancel apart from a genuine kernel failure. */
  const kernelCancelEpochRef = useRef(0)
  const importStepInputRef = useRef<HTMLInputElement>(null)
  const cacheRef = useRef(new ModelGeometryCache())
  const meshesRef = useRef<Map<string, MeshPair>>(new Map())
  const bodyInteractionPresentationsRef = useRef<Map<string, BodyInteractionPresentation>>(new Map())
  const selectedBodyMaterialStatesRef = useRef(
    new WeakMap<THREE.MeshStandardMaterial, SelectedBodyMaterialState>(),
  )
  const bodyHandlesRef = useRef<Map<string, BodyHandle>>(new Map())
  // CAM-1: monotonic regen sequence for the CAM ModelReference re-resolution
  // staleness guard (newest regen wins when overlapping resolve()s land out of
  // order). See reresolveCamModelRefs below and store.reresolveModelReferences.
  const reresolveSeqRef = useRef(0)
  const visibleRef = useRef<Map<string, boolean>>(new Map())
  // V08 (10-09): counts fullResync visibility resets; a pass whose reset is no longer the newest
  // leaves the end-of-pass visibility sweep to the newer one (see fullResync).
  const visibilityResetSeqRef = useRef(0)
  const sketchLinesRef = useRef<Map<string, THREE.Line>>(new Map())
  const profilePickOutlinesRef = useRef<THREE.Object3D[]>([])

  /** WO INT-6A-R1 (audit major, INT-6A.audit.json findings[2]): deleting an
   *  import node used to evict its stepCache bytes IMMEDIATELY (fire-and-
   *  forget in handleDelete), so Undo restored the DAG node but never its
   *  replay bytes -- Undo did not undo Delete. CommandHistory (src/doc/
   *  commands.ts) has NO hook for "this command just left the undo horizon"
   *  (its cap-eviction and future-clearing are both silent, generic replay
   *  bookkeeping with no per-command notification) and adding one is out of
   *  this WO's SolidsWorkbenchPage.tsx-only fence, so bytes are kept until
   *  the fallback the audit itself sanctioned: "keep bytes until document
   *  close". handleDelete records nodeId->cacheKey pairs here instead of
   *  evicting; the mount-effect's cleanup (this page's own unmount = the
   *  document closing) is the single flush point, evicting only the ids
   *  STILL absent from the dag at that moment -- an id restored by Undo
   *  (even transiently, even if a later action then clears the redo tail)
   *  is live in the dag by then and is correctly skipped. */
  const pendingImportCacheEvictionRef = useRef<Map<string, string>>(new Map())

  // WO SKC-15 (Operator A2): every workbench document is born with Origin + XY/XZ/YZ at featureOrder()
  // indices 0..3. Seeded HERE, at construction, and deliberately NOT through `history` -- a genesis
  // node has no creation event to undo (see basePlanes.ts's seedGenesisNodes doc).
  const dagRef = useRef<FeatureDag | null>(null)
  /**
   * MODEL-TRANSITION-RELIABILITY: render may only PEEK at a seed lease.
   * StrictMode/speculative renders can be discarded, so consuming here would
   * strand the committed mount on a genesis-only document. The committed
   * effect below acknowledges this exact versioned lease.
   */
  const documentSeedLeaseRef = useRef<PendingDocumentSeedLease | null | undefined>(undefined)
  if (documentSeedLeaseRef.current === undefined) {
    documentSeedLeaseRef.current = peekPendingDocumentSeed(modelItemId)
  }
  /** WO INT-14: the document this mount was seeded FROM, when a .camproject
   *  carried one. Also the source of the restored folder store just below --
   *  both must come from the SAME seed lease. */
  const documentSeedRef = useRef<LoadedDocument | null | undefined>(undefined)
  if (documentSeedRef.current === undefined) {
    documentSeedRef.current = documentSeedLeaseRef.current?.seed ?? null
  }
  if (dagRef.current === null) {
    if (documentSeedRef.current !== null) {
      // WO INT-14: an OPENED .camproject's model. This branch is why a load is
      // a remount (see the SolidsWorkbenchPage wrapper above): the seed arrives
      // through the module-level holder, which outlives every mount, so it is
      // here waiting even when the file was opened long before the user first
      // entered the Model workspace.
      //
      // loadDocumentArchive has already rebuilt the ElementMap from the
      // document's deltas, run dag.regenerate against it, and restored the
      // rollback state (format.ts:130-135) -- so, unlike the debug-scene branch
      // below, none of that is repeated here. seedGenesisNodes still runs for
      // the reason FeatureDag.restore's own doc comment gives (a hostile or
      // damaged archive's non-canonical genesis nodes are DROPPED rather than
      // materialized, so genesis must be reseated after any restore); it is
      // idempotent/repairing, so this is a no-op on a clean save.
      dagRef.current = documentSeedRef.current.dag
      seedGenesisNodes(dagRef.current)
    } else if (initialDebugScene !== undefined) {
      // WO UI-24: FeatureDag.restore's own doc comment requires the caller to reseat genesis
      // right after restore (a hostile/damaged archive's non-canonical genesis nodes are DROPPED,
      // not materialized -- see dag.ts's restore()) -- seedGenesisNodes is idempotent/repairing,
      // so this is safe on a clean export too.
      dagRef.current = FeatureDag.restore(initialDebugScene.dag)
      seedGenesisNodes(dagRef.current)
      dagRef.current.restoreRollbackState({ featureOrder: initialDebugScene.featureOrder, marker: initialDebugScene.rollbackMarker })
    } else {
      dagRef.current = new FeatureDag()
      seedGenesisNodes(dagRef.current)
    }
  }
  const dag = dagRef.current

  // WO UI-8 (BK-42): folder grouping is a SEPARATE store from `dag` (see
  // doc/folders.ts's file header) -- its mutations are plain/imperative, not
  // undo-tracked (matches WO UI-4's visibility/isolate scoping), so nothing
  // here bumps `dagVersion`. `foldersVersion` is this store's own re-render
  // trigger, folded into FeatureTree's `key` below alongside dagVersion.
  const foldersRef = useRef<TreeFolderStore | null>(null)
  if (foldersRef.current === null) {
    // WO INT-14: folders are their OWN top-level document field (format.ts:57),
    // never derived from `dag`, so an opened document's folder grouping has to
    // be seeded from the SAME seed the dag came from -- otherwise a saved
    // design tree would come back with every feature flattened to the root.
    // loadDocumentArchive already restored the store (format.ts:136), including
    // its tolerance for a pre-UI-8 archive that has no folders at all.
    foldersRef.current = documentSeedRef.current?.folders ?? new TreeFolderStore()
  }
  const folders = foldersRef.current
  const collapsedFoldersRef = useRef<Set<string>>(new Set())
  const [foldersVersion, setFoldersVersion] = useState(0)

  // WO SKC-5: kept in its OWN ref (rather than the anonymous inline
  // `new ElementMap()` pre-SKC-5 handed straight to RegenScheduler and never
  // touched again) because the datum/sketch3d executors below need to
  // independently `map.resolve()` a node's own refs -- see datumPlane.ts's
  // and regen.ts's own header comments on why (the scheduler's post-loop
  // dag.regenerate(map) runs too late for a same-pass frame/profile write).
  //
  // WO INT-14-R1 (BLOCKER 1): seeded FROM the opened document, and recording.
  // This was `new ElementMap()` unconditionally, which is what erased lineage
  // across a save/load: the dag arrived from the seed carrying references the
  // loader had already resolved against a POPULATED map, and then met an empty
  // one -- so the first live regenerate lost every historical id, and a healthy
  // feature reopened degraded. seedRecordingElementMap replays the document's
  // own deltas through the same applyFeatureDelta seam the loader used, so the
  // live map starts where the loader's map ended, and the delta history the
  // next save persists starts as the file's own history. See
  // documentHolder.ts's "Lineage history" block for the full reasoning.
  const mapRef = useRef<RecordingElementMap | null>(null)
  if (mapRef.current === null) mapRef.current = seedRecordingElementMap(documentSeedRef.current)
  const map = mapRef.current

  // WO UI-13B: parameters table (DOC-4 engine wiring), constructed once
  // against the SAME shared dag/scheduler every dialog Apply regenerates
  // through; WO-2978 (G2, the operator's card 2026-10-20): it commits on the SAME
  // history the Undo button pops, so a Parameters edit is one Undo step in
  // order with every other Model step. Its kernelOp reads through
  // executorRef (set below, once `executor` itself is defined) rather than
  // capturing `executor` directly -- `executor`'s own identity changes across
  // renders (useCallback deps), but the table must be constructed exactly
  // once, so it needs a stable indirection to always reach the LATEST executor.
  const executorRef = useRef<FeatureOp | null>(null)

  // WO-2978 (WO-2951 Order A): the live model -- scheduler, history, parameter
  // table and the touched-id stacks, over this mount's dag and map -- is ONE
  // ModelSession (src/doc/modelSession.ts), built once per mount exactly as the
  // separate refs were, and registered in documentHolder by model item id (the
  // effect beside registerLiveDocument below) so a headless caller reaches the
  // same objects. The names below are aliases of the session's own members, so
  // every existing call site is unchanged.
  //
  // touchedPastRef/touchedFutureRef -- WO INT-4A-R1 (R1.3): parallel to
  // CommandHistory's own past/future stacks, kept in lockstep (see this file's
  // header comment + params/table.ts's ParameterTable, the same established
  // pattern) -- every command executed here touches a known set of
  // feature/sketch node ids, so a single parallel stack is enough to know
  // WHICH nodes to re-dirty on undo/redo. WO UI-7 (BK-40): one string[] per
  // entry -- a dialog Apply/suppress-toggle touches exactly one id (pushes a
  // singleton array), but a rollback-marker move can flip MANY nodes'
  // rolled-back status at once (handleMoveMarker below).
  const sessionRef = useRef<ModelSession<RecordingElementMap> | null>(null)
  if (sessionRef.current === null) {
    sessionRef.current = createModelSession({
      modelItemId,
      dag,
      map,
      kernelOp: (node) => {
        const fn = executorRef.current
        return fn !== null ? fn(node) : Promise.resolve({ ok: true, diagnostics: [] })
      },
    })
  }
  const session = sessionRef.current
  const scheduler = session.scheduler
  const history = session.history
  const touchedPastRef = session.touchedPast
  const touchedFutureRef = session.touchedFuture

  // WO SKC-5: the sketch3d planegcs solve service -- booted once alongside
  // the geometry client (see the mount effect below), never per-sketch.
  const solveServiceRef = useRef<Sketch3dSolveService | null>(null)
  const pickEngineRef = useRef<PickEngine | null>(null)
  if (pickEngineRef.current === null) pickEngineRef.current = new PickEngine(cacheRef.current)

  // WO UI-13B: the parameters table is the session's (see the session block
  // above for why its kernelOp goes through executorRef).
  const paramTable = session.params
  const [paramsVersion, setParamsVersion] = useState(0)

  // WO UI-13B: UI-4 panel suite wiring (measure/appearance/visibility/section/
  // mass-properties) -- see UI4Demo.tsx's own header for the wiring pattern
  // this follows. Unlike UI4Demo's single demo body, this page has MANY live
  // bodies rendered through its own cacheRef/meshesRef -- the bridge session
  // below is a SEPARATE tessellation of the same committed kernel handles,
  // used only for the measure/appearance hooks' pick()/measure() calls (whose
  // returned StableIds are kernel-topology-derived and therefore valid
  // against cacheRef's OWN entries too); the actual highlight/appearance/
  // visibility repaint always targets cacheRef's rendered CachedBody, never
  // the bridge's own cache, so the viewport shows real feedback (see
  // repaintUi4Overlays below).
  const bridgeSessionRef = useRef<GeomBridgeSession | null>(null)
  /** SKC-63: the last ordinary face-selection point. The tree still selects
   *  the owning body (UI-69), while the shared SelectionState retains the face
   *  highlight. Unified "New sketch" replays this screen point through its
   *  live picker after arming, so selection-first entry revalidates current
   *  geometry instead of trusting a stale face id. */
  const selectedFacePickRef = useRef<{
    clientX: number
    clientY: number
    ownerId: string
    faceId: string
    /** P1-91: the click's ray and the world point it hit on the face (Draft and Push/pull start there). */
    ray?: RayLike
    point?: { x: number; y: number; z: number }
  } | null>(null)
  const [bridgeSession, setBridgeSession] = useState<GeomBridgeSession | null>(null)
  const appearanceStoreRef = useRef(new AppearanceStore())
  const visibilityStoreRef = useRef(new VisibilityStore())
  const pristineGeometryRef = useRef<Map<string, PristineGeometrySnapshot>>(new Map())
  const snapshotsCacheRef = useRef<Map<string, Record<StableId, GeometrySnapshot>>>(new Map())
  const [runtimeState, setRuntimeState] = useState<SceneRuntime | null>(null)
  const [activeUi4Tool, setActiveUi4Tool] = useState<'none' | 'measure' | 'appearance'>('none')
  const activeUi4ToolRef = useRef<'none' | 'measure' | 'appearance'>('none')
  useEffect(() => {
    activeUi4ToolRef.current = activeUi4Tool
  }, [activeUi4Tool])
  const [ui4RepaintTick, setUi4RepaintTick] = useState(0)
  const bumpUi4Repaint = useCallback(() => setUi4RepaintTick((t) => t + 1), [])
  // P2-31: the UI-4 overlay repaint itself (set by useUi4Overlays), for a paint during a handle drag that asks
  // for it without a Model screen render (useBodyPresentation.paintCachedBody)
  const ui4RepaintNowRef = useRef<(() => void) | null>(null)

  const [dagVersion, setDagVersion] = useState(0)
  const dagVersionRef = useRef(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  // `selectedId` is the authored tree/edit identity. A consumed history feature
  // can therefore stay selected and editable while this separate id names the
  // one live descendant whose body row and viewport presentation are selected.
  // Subshape face/edge selection remains independent in bridge.selection.
  const [selectedBodyRowId, setSelectedBodyRowId] = useState<string | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  dagVersionRef.current = dagVersion
  selectedIdRef.current = selectedId
  useEffect(() => {
    if (selectedBodyRowId === null) return
    const selectedNode = selectedId === null ? undefined : dag.getNode(selectedId)
    const selectedOpType = selectedNode?.kind === 'feature' ? selectedNode.payload.opType : undefined
    if (selectedId === null || typeof selectedOpType !== 'string' || !isWorkbenchBodyOpType(selectedOpType)) {
      setSelectedBodyRowId(null)
      return
    }
    const currentBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
    if (currentBodyOwnerForRenderedHit(dag, selectedId, currentBodyIds) !== selectedBodyRowId) {
      setSelectedBodyRowId(null)
    }
  }, [dag, dagVersion, selectedBodyRowId, selectedId])
  // NAV-BODY-ROW (path 3): mirror this workspace's tree/body-list selection
  // into the cross-component bridge on every change, so ModeTabStrip's
  // CAM-tab click handler -- a separate floating-overlay component with no
  // prop/context path into this page's local state -- can resolve it to a
  // CAM Geometry row on switch. Continues to reflect the last real selection
  // even while this workspace is quiesced (spec 3.2 D3: this page never
  // unmounts on switch-away), which is exactly what "select a body, then
  // switch tabs" needs at click time. See modelSelectionBridge.ts.
  useEffect(() => {
    useModelSelectionBridge.getState().setModelSelection(selectedBodyRowId ?? selectedId, modelItemId)
  }, [selectedBodyRowId, selectedId, modelItemId])
  const [status, setStatus] = useState<string>(workbenchText('SolidsWorkbenchPage.booting'))
  /** WO-091: true only once AUTOMATIC recovery is exhausted. Drives the status
   *  strip's danger colour; there is deliberately no control next to it. */
  const [geometryInitFailed, setGeometryInitFailed] = useState(false)
  /**
   * WO-108: what the CONSTRAINT SOLVER is doing, said out loud.
   *
   * Ready now means "the geometry kernel is live", which is the thing this
   * workbench needs to render and model. The solver is a separate wasm
   * subsystem with its own degraded mode, and it no longer holds Ready back.
   * That trade is only honest if the gap is visible: a workbench that reports
   * Ready and then cannot solve a constraint is a false Ready in a different
   * costume (COHESION-STANDARD section 11).
   *
   *   'not-started' -> no boot has been attempted yet (WO-120). One tick long
   *                    in practice -- the boot effect starts the solver on
   *                    mount -- but it is a real, different fact from
   *                    'loading', and the seams are told it rather than made to
   *                    guess. The strip treats it exactly like 'loading', which
   *                    is what that instant used to be labelled.
   *   'loading'     -> still coming; the strip names it and counts elapsed
   *                    seconds, because a message that stops moving is
   *                    indistinguishable from a dead one.
   *   'ready'       -> nothing to say. Deliberately renders NOTHING: a
   *                    permanent badge is noise, and noise is how a real
   *                    warning gets ignored.
   *   'unavailable' -> its own bounded attempts are spent. Names the solver
   *                    AND the consequence for the work in front of the user.
   *
   * WO-120: this state and `solverAvailabilityRef` below are written by ONE
   * function, `setSolverAvailability`. That is the whole fix. WO-108 set only
   * this React state, which the sketch ports cannot read, so the two action
   * seams went on inferring the solver's state from a null wrapper and told the
   * user to wait forever. Two sources of truth for one fact is what produced a
   * status strip saying 'unavailable' beside a console saying 'still loading'.
   */
  const [solverState, setSolverState] = useState<SolverAvailability>('not-started')
  /** Elapsed suffix for the 'loading' message. Null until a solver boot has
   *  outrun every honest one, so a normal start never shows a timer. */
  const [solverElapsedS, setSolverElapsedS] = useState<number | null>(null)
  /** WO-120: the SAME fact as `solverState`, in the form the sketch ports can
   *  read it -- a stable ref, published through `bindSketchSessionDeps`'s
   *  `get solverStatus()` exactly as `wrapper` already is. React state cannot
   *  cross into a module-const port; a ref can, and it needs no re-bind. */
  const solverAvailabilityRef = useRef<SolverAvailability>('not-started')
  /** THE one writer. Every place that learns something new about the solver
   *  calls this and nothing else, so the strip and the seams can never again
   *  disagree about what the solver is doing. */
  const setSolverAvailability = useCallback((next: SolverAvailability): void => {
    solverAvailabilityRef.current = next
    setSolverState(next)
  }, [])
  const [bodies, setBodies] = useState<BodyListEntry[]>([])
  const [dialog, setDialogState] = useState<DialogState>({ kind: 'none' })
  const offsetPlaneFacePickArmed = dialog.kind === 'offset-plane' && dialog.mode === 'create'
  /** WO-192: face-probe generations reject stale results; sequence ids force
   *  each consecutive pick to capture its newly probed frame without DAG residue. */
  const offsetPlaneFaceProbeGenerationRef = useRef(0)
  const offsetPlaneFaceSourceSequenceRef = useRef(0)
  const [profilePickMode, setProfilePickMode] = useState<ProfilePickMode | null>(null)
  const [profilePickPreview, setProfilePickPreview] = useState<ProfilePickResult | null>(null)
  // WO-3230: the open Sweep dialog's chosen sketch path, drawn with its start arrow.
  const [sweepPathPreview, setSweepPathPreview] = useState<PathChain | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  // WO UI-24: separate from exportError (STEP export) -- a debug-export failure and a STEP-export
  // failure are unrelated causes and must not clobber each other's message.
  const [debugExportError, setDebugExportError] = useState<string | null>(null)
  // WO UI-24: null until the boot effect resolves the REPLAY half (only meaningful when this page
  // was constructed with initialDebugScene) -- 'ok' | a named failure reason, surfaced in the
  // status strip so a probe/screenshot proves the load actually ran, not just that the page booted.
  const [debugSceneLoadStatus, setDebugSceneLoadStatus] = useState<string | null>(null)
  /** WO INT-14: the restore status of a document opened from a .camproject.
   *  Deliberately its OWN state rather than reusing debugSceneLoadStatus above:
   *  that one is labelled "debug scene" in the status strip, and telling a user
   *  who just opened their project about a "debug scene" would be nonsense. Same
   *  shape, same probe-waitable contract, honest label. */
  const [documentLoadStatus, setDocumentLoadStatus] = useState<string | null>(null)
  const [sketchMode, setSketchMode] = useState<SketchMode>({ kind: 'none' })
  const ambientGenesisGlyphsRef = useRef<AmbientGenesisGlyphMap>(createAmbientGenesisGlyphMap())
  const referencePlaneGlyphsRef = useRef(new Map<string, THREE.Object3D>())
  const [hoveredBasePlaneNodeId, setHoveredBasePlaneNodeId] = useState<string | null>(null)
  const [planePickStatus, setPlanePickStatus] = useState<string | null>(null)
  // SKETCH-ON-FACE-FIX (workplan 4e): true while the unified "New sketch" pick is hovering a body
  // FACE (not a base plane) -- drives the crosshair cursor and keeps the hint-bar readout styled as a
  // valid target rather than a refusal. The single pick "New sketch" arms accepts BOTH a base-plane
  // hit and a planar body-face hit; this flag distinguishes the face branch for the UI chrome.
  const [basePlanePickFaceHover, setBasePlanePickFaceHover] = useState(false)
  // WO SKETCH-PLANE-INWORKSPACE: the last plane node id a hover console line named, so the
  // "hovering: XY" line fires once per hover-TARGET CHANGE (contextual-feedback rule), not once per
  // pointermove frame. Mirrors MW-PICKS-1-2's extrudeTargetHoverId change-dedup shape.
  const lastHoverPlaneConsoleRef = useRef<string | null>(null)
  // WO SKC-15C: `savedCameraPoseRef` is deleted. The sketch camera pose is saved and restored by
  // THE Sketcher (enter()/exit() -> host.saveCameraPose()/restoreCameraPose()); this page held a
  // parallel copy and a parallel restore, and the two disagreed about whether a user orbit should
  // veto the restore. One owner now, in workbenchSketcherHost.ts.

  // WO SKC-15C (audit major #1): the tree row currently under the cursor, or null. Drives the SAME
  // viewport glyph selection does (Operator Q-1: "hover = feedback, select = feedback, always").
  const [hoveredTreeId, setHoveredTreeId] = useState<string | null>(null)

  // WO UI-17 (criterion 7): the workbench display mode. Applied to every live
  // body material inside repaintUi4Overlays via the PURE displayModes.ts
  // helpers, RELATIVE to a baseline captured once per material before any
  // mode mutation (that module's own invariant).
  const [displayMode, setDisplayMode] = useState<ShadingMode>(initialDebugScene?.displayMode ?? DEFAULT_SHADING_MODE)
  // reflection stripes on bodies and the Form skin (display only; zebra.ts)
  const [zebra, setZebraDisplay] = useState(false)
  // WO-2147: read by the STL body's creation path, which runs outside a render.
  const zebraRef = useRef(zebra)
  zebraRef.current = zebra
  // curvature colours on bodies and the Form skin (display only; zebra.ts)
  const [curvature, setCurvatureDisplay] = useState(false)
  const curvatureRef = useRef(curvature)
  curvatureRef.current = curvature
  const materialBaselinesRef = useRef(new WeakMap<THREE.Material, MaterialBaseline>())

  // WO UI-17 (criterion 5, Operator answer "always on + tree toggle"): per-genesis
  // glyph visibility, persisted in uiPrefs (view state survives reload; the
  // COHESION-STANDARD persistence home, never ad-hoc localStorage).
  const hiddenGenesisIds = useUiPrefs((s) => s.workbenchHiddenGenesisIds)
  const toggleGenesisHidden = useUiPrefs((s) => s.toggleWorkbenchGenesisHidden)

  // WO UI-23 (C4): persisted Perspective/Orthographic preference (uiPrefs --
  // view state, survives reload, same home as hiddenGenesisIds above). The
  // actual runtime.setCameraProjection() call lives in a dedicated effect
  // below (mirrors the navPreset effect's own store-writes-then-effect-
  // applies shape), not here -- this is just the read + the flyout's setter.
  const cameraProjection = useUiPrefs((s) => s.workbenchCameraProjection)
  const setCameraProjectionPref = useUiPrefs((s) => s.setWorkbenchCameraProjection)

  // WO UI-18 (D1, Operator's scrolling complaint): left-panel section collapse,
  // persisted in uiPrefs (same collapsed-id-array shape as collapsedFolderIds)
  // so a remount/reload returns the panel to the user's last fold layout.
  const workbenchCollapsedSections = useUiPrefs((s) => s.workbenchCollapsedSections)
  const toggleWorkbenchSection = useUiPrefs((s) => s.toggleWorkbenchSectionCollapsed)
  const leftPanelCollapsed = usePanelCollapsed(WORKBENCH_LEFT_PANEL_KEY)
  const isWorkbenchSectionCollapsed = useCallback(
    (sectionId: string) => workbenchCollapsedSections.includes(sectionId),
    [workbenchCollapsedSections],
  )

  // WO-270 (Operator ruling 2026-08-12: "We need brand identity, not a free for all"):
  // the viewport theme and the selection glow are no longer user preferences,
  // so this page reads the shipped constants directly instead of subscribing
  // to uiPrefs. The values are identical to what an untouched install already
  // resolved ('brand-blue' + 'signature'), so the rendered look is unchanged --
  // what is gone is the ability for it to be anything else.
  const themeColors = useMemo(() => {
    const resting = resolveModeledBodyVisualStyle(DEFAULT_VIEWPORT_THEME)
    // The shipped glow overrides hovered/selected on both the body and the
    // edge highlight sets from the SAME token, so every entity type this
    // component paints (faces via applyFaceHighlights, model edges via
    // applyEdgeHighlights, whole-body via applyBodyHighlight) shares one glow
    // language.
    const glow = resolveSelectionGlowColors(DEFAULT_SELECTION_GLOW, DEFAULT_VIEWPORT_THEME)
    const unitRGBFromHexNumber = (n: number): readonly [number, number, number] => [
      ((n >> 16) & 0xff) / 255,
      ((n >> 8) & 0xff) / 255,
      (n & 0xff) / 255,
    ]
    const withGlow = (colors: typeof DEFAULT_HIGHLIGHT_COLORS) =>
      glow === null
        ? colors
        : {
            ...colors,
            hovered: unitRGBFromHexNumber(glow.hover),
            selected: unitRGBFromHexNumber(glow.selected),
          }
    return {
      body: { ...withGlow(DEFAULT_HIGHLIGHT_COLORS), base: resting.bodyLinearRgb },
      edge: { ...withGlow(DEFAULT_EDGE_HIGHLIGHT_COLORS), base: resting.edgeLinearRgb },
      interaction: {
        hovered: glow?.hover ?? INTERACTION_HOVER_ORANGE,
        selected: glow?.selected ?? INTERACTION_ORANGE,
      },
      fat: resting.fatEdges,
      edgeHex: resting.edgeHex,
    }
    // WO-270: both inputs are module constants now, so this memo can never
    // recompute. It stays a memo so the object identity is stable for the
    // consumers below that key off it.
  }, [])
  // Mirrors gridSpacingRef below: non-React / deeply-nested async closures
  // (the push-pull Apply candidate-replay flow, the boot ingest loop) read
  // the CURRENT theme through this ref rather than depending on `themeColors`
  // threading through every intermediate useCallback's dependency array.
  const themeColorsRef = useRef(themeColors)
  themeColorsRef.current = themeColors

  // WO UI-17 (criterion 8): the shared grid-spacing notion -- the SAME store
  // value CAM's viewport grid consumes (viewer.gridSpacing, unit-aware per
  // ADR-0022). Mirrored into a ref so beginPackageSketch's non-React callback
  // reads the CURRENT value.
  const gridSpacing = useCamStore((s) => s.viewer.gridSpacing)
  const gridSpacingRef = useRef(gridSpacing)
  gridSpacingRef.current = gridSpacing

  // WO-1485: the SAME live display-units preference the rest of the app consumes. The page
  // subscribes so a Settings > Display units change re-renders this page (and therefore the right
  // rail's Measure readout); the sketch document port reads the CURRENT value through the store
  // directly (`camOverlaysPort.ts`'s own pattern), so no ref/closure can go stale.
  const displayUnits = useCamStore((s) => s.appSettings.displayUnits)

  // WO SKC-15 criterion 1 + WO SKC-15C audit major #1: selecting OR HOVERING Origin or a base plane
  // shows it in the viewport -- a bounded plane glyph / origin triad, nothing at rest.
  //
  // THE DEFECT THIS FIXES. Acceptance criterion 1 required BOTH hover and selection to show the
  // glyph, but this effect depended only on `selectedId`; a row hover changed only the tree-row CSS
  // background, so hovering the XY row lit the row but drew nothing in the 3D view. Now the glyph is
  // driven by hovered-OR-selected with explicit precedence: HOVER PREVIEWS (a hovered genesis row
  // shows its glyph immediately, over whatever is selected), and SELECTION IS STICKY (when the cursor
  // is not over a genesis row, the selected genesis glyph -- if any -- stays). `buildGenesisGlyph`
  // returns null for every non-genesis id, so hovering or selecting an ordinary feature adds nothing.
  //
  // The effect keys on the RESOLVED glyph id, so it re-runs (removing the old glyph, adding the new)
  // exactly when the thing shown changes -- moving from the XY row to the YZ row swaps glyphs once,
  // and the cleanup disposes every geometry so no hover can leak one per pixel of travel.
  // WO-030 (declared before the glyph effects below, which depend on them):
  // while an offset-plane EDIT session previews, the committed datum's glyphs
  // are hidden; while any offset-plane dialog is open, its source plane is
  // visibly highlighted. Both are driven by the preview session (see
  // createOffsetPlanePreviewSession).
  const [offsetPlanePreviewHiddenPlaneId, setOffsetPlanePreviewHiddenPlaneId] = useState<string | null>(null)
  const [offsetPlanePreviewReference, setOffsetPlanePreviewReference] = useState<{
    readonly id: string
    readonly frame: PlaneFrame
    readonly label: string
  } | null>(null)

  const glyphNodeId = sketchMode.kind === 'pick-base-plane'
    ? hoveredBasePlaneNodeId
    : hoveredTreeId !== null && isGenesisNodeId(hoveredTreeId) ? hoveredTreeId : selectedId
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null) return
    const node = glyphNodeId === null ? undefined : dag.getNode(glyphNodeId)
    // WO-030: while an offset-plane edit session previews its ghost, the
    // committed plane's emphasis glyph must not repaint the OLD frame over it.
    const glyph = glyphNodeId === offsetPlanePreviewHiddenPlaneId && glyphNodeId !== null ? null : buildGenesisGlyph(glyphNodeId) ?? (
      glyphNodeId !== null && node !== undefined && node.hidden !== true && isOffsetPlaneDatumPayload(node.payload) && isFinitePlaneFrame(node.payload.lastGoodFrame)
        ? buildReferencePlaneGlyph(glyphNodeId, node.payload.lastGoodFrame, node.payload.name, 'emphasis')
        : null
    )
    if (glyph === null) return
    runtime.addObject(glyph)
    runtime.requestRender()
    return () => {
      runtime.removeObject(glyph)
      disposeGenesisGlyph(glyph)
      runtime.requestRender()
    }
  }, [glyphNodeId, runtimeState, dag, dagVersion, offsetPlanePreviewHiddenPlaneId])

  // Offset planes are document geometry, not transient tool feedback. Rebuild
  // their bounded sheets from persisted lastGoodFrame values after every DAG
  // replay so create/edit/undo/reload all have one visual source of truth.
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null) return
    const glyphs = referencePlaneGlyphsRef.current
    glyphs.clear()
    for (const id of dag.nodeIds()) {
      const node = dag.getNode(id)
      if (
        node === undefined || node.kind !== 'datum' || node.hidden === true ||
        dag.isEffectivelySuppressed(id) || dag.isRolledBack(id) ||
        !isOffsetPlaneDatumPayload(node.payload) || !isFinitePlaneFrame(node.payload.lastGoodFrame) ||
        // WO-030: an offset-plane edit session rolls the viewport back to the
        // pre-feature presentation -- its ghost previews the typed offset, so
        // the committed sheet stays down until Apply/Cancel/error resolves it.
        id === offsetPlanePreviewHiddenPlaneId
      ) continue
      const glyph = buildReferencePlaneGlyph(id, node.payload.lastGoodFrame, node.payload.name)
      glyphs.set(id, glyph)
      runtime.addObject(glyph)
    }
    runtime.requestRender()
    return () => {
      for (const glyph of glyphs.values()) {
        runtime.removeObject(glyph)
        disposeGenesisGlyph(glyph)
      }
      glyphs.clear()
      runtime.requestRender()
    }
  }, [runtimeState, dag, dagVersion, offsetPlanePreviewHiddenPlaneId])

  // WO-3344: a Tapped hole draws its cosmetic thread -- a thread-major ring at
  // the hole top and at the tap depth, drawn through the solid like a CAD
  // hidden thread line. Rebuilt from the DAG after every replay, so create,
  // edit, undo/redo and reopen all show the saved thread.
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null) return
    const group = new THREE.Group()
    group.name = 'wo3344-cosmetic-threads'
    const material = new THREE.LineBasicMaterial({ color: 0xffb020, depthTest: false, transparent: true, opacity: 0.9 })
    for (const id of dag.nodeIds()) {
      const node = dag.getNode(id)
      if (node === undefined || node.kind !== 'feature' || node.payload.opType !== 'hole') continue
      if (dag.isEffectivelySuppressed(id) || dag.isRolledBack(id)) continue
      for (const ring of cosmeticThreadRings(node.payload)) {
        const axis = new THREE.Vector3(ring.normal.x, ring.normal.y, ring.normal.z)
        const u = new THREE.Vector3(...(Math.abs(axis.z) < 0.9 ? [0, 0, 1] as const : [1, 0, 0] as const)).cross(axis).normalize()
        const v = axis.clone().cross(u)
        const points: THREE.Vector3[] = []
        for (let i = 0; i < 64; i++) {
          const a = (i / 64) * Math.PI * 2
          points.push(new THREE.Vector3(ring.center.x, ring.center.y, ring.center.z)
            .addScaledVector(u, Math.cos(a) * ring.radius)
            .addScaledVector(v, Math.sin(a) * ring.radius))
        }
        const loop = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(points), material)
        loop.renderOrder = 10
        loop.userData = { holeFeatureId: id }
        group.add(loop)
      }
    }
    if (group.children.length === 0) {
      material.dispose()
      return
    }
    runtime.addObject(group)
    runtime.requestRender()
    return () => {
      runtime.removeObject(group)
      for (const child of group.children) (child as THREE.LineLoop).geometry.dispose()
      material.dispose()
      runtime.requestRender()
    }
  }, [runtimeState, dag, dagVersion])

  // WO-030 (UI-107 contract: "restore and visibly highlight the saved
  // selections/references"): while an offset-plane preview session is live, its
  // source plane gets the same emphasis treatment hover/selection uses -- a
  // genesis glyph for XY/XZ/YZ/Origin sources, a reference-plane sheet for
  // constructed datum sources. Removed when the session ends, whatever way.
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null || offsetPlanePreviewReference === null) return
    const reference = offsetPlanePreviewReference
    const glyph = buildGenesisGlyph(reference.id, 'emphasis')
      ?? buildReferencePlaneGlyph(reference.id, reference.frame, reference.label, 'emphasis')
    glyph.userData.offsetPlanePreviewReference = true
    runtime.addObject(glyph)
    runtime.requestRender()
    return () => {
      runtime.removeObject(glyph)
      disposeGenesisGlyph(glyph)
      runtime.requestRender()
    }
  }, [runtimeState, offsetPlanePreviewReference])
  return {
    modelItemId, embedded, initialDebugScene, createPushPullTestDriver, createSolveService, geometryBootPolicy,
    createSceneRuntime, createClient, workbenchText, GEOMETRY_INIT_EXHAUSTED_STATUS, STALE_HOLE_PREVIEW_PAINT,
    STALE_REVOLVE_PREVIEW_PAINT, STALE_EXTRUDE_PREVIEW_PAINT, STALE_RESIZE_HOLE_PREVIEW_PAINT,
    STALE_SHELL_PREVIEW_PAINT, STALE_CHAMFER_PREVIEW_PAINT, STALE_FILLET_PREVIEW_PAINT,
    STALE_DRAFT_PREVIEW_PAINT, STALE_DEFEATURE_PREVIEW_PAINT, STL_HOLE_RECORDED, STALE_PREVIEW_PAINT,
    canvasRef, runtimeRef, bootOwnershipEpochRef, addConsoleEventRef, notify, clientRef, kernelRestartRef,
    kernelCancelEpochRef, importStepInputRef, cacheRef, meshesRef, bodyInteractionPresentationsRef,
    selectedBodyMaterialStatesRef, bodyHandlesRef, reresolveSeqRef, visibleRef, visibilityResetSeqRef,
    sketchLinesRef, profilePickOutlinesRef, pendingImportCacheEvictionRef, dagRef, documentSeedLeaseRef,
    documentSeedRef, dag, foldersRef, folders, collapsedFoldersRef, foldersVersion, setFoldersVersion, mapRef,
    map, executorRef, sessionRef, session, scheduler, history, touchedPastRef, touchedFutureRef,
    solveServiceRef, pickEngineRef, paramTable, paramsVersion, setParamsVersion, bridgeSessionRef,
    selectedFacePickRef, bridgeSession, setBridgeSession, appearanceStoreRef, visibilityStoreRef,
    pristineGeometryRef, snapshotsCacheRef, runtimeState, setRuntimeState, activeUi4Tool, setActiveUi4Tool,
    activeUi4ToolRef, ui4RepaintTick, setUi4RepaintTick, bumpUi4Repaint, ui4RepaintNowRef, dagVersion, setDagVersion,
    dagVersionRef, selectedId, setSelectedId, selectedBodyRowId, setSelectedBodyRowId, selectedIdRef, status,
    setStatus, geometryInitFailed, setGeometryInitFailed, solverState, setSolverState, solverElapsedS,
    setSolverElapsedS, solverAvailabilityRef, setSolverAvailability, bodies, setBodies, dialog, setDialogState,
    offsetPlaneFacePickArmed, offsetPlaneFaceProbeGenerationRef, offsetPlaneFaceSourceSequenceRef,
    profilePickMode, setProfilePickMode, profilePickPreview, setProfilePickPreview, sweepPathPreview,
    setSweepPathPreview, exportError, setExportError, debugExportError, setDebugExportError,
    debugSceneLoadStatus, setDebugSceneLoadStatus, documentLoadStatus, setDocumentLoadStatus, sketchMode,
    setSketchMode, ambientGenesisGlyphsRef, referencePlaneGlyphsRef, hoveredBasePlaneNodeId,
    setHoveredBasePlaneNodeId, planePickStatus, setPlanePickStatus, basePlanePickFaceHover,
    setBasePlanePickFaceHover, lastHoverPlaneConsoleRef, hoveredTreeId, setHoveredTreeId, displayMode,
    setDisplayMode, zebra, setZebraDisplay, zebraRef, curvature, setCurvatureDisplay, curvatureRef,
    materialBaselinesRef, hiddenGenesisIds, toggleGenesisHidden, cameraProjection, setCameraProjectionPref,
    workbenchCollapsedSections, toggleWorkbenchSection, leftPanelCollapsed, isWorkbenchSectionCollapsed,
    themeColors, themeColorsRef, gridSpacing, gridSpacingRef, displayUnits, offsetPlanePreviewHiddenPlaneId,
    setOffsetPlanePreviewHiddenPlaneId, offsetPlanePreviewReference, setOffsetPlanePreviewReference,
    glyphNodeId,
  }
}
