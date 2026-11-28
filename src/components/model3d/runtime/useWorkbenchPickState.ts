// WO-3300 (UI M2 W2-7a): pick and preview state of every tool.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { clearPlaneTarget, setPlaneTargetControls } from './planeTarget'
import { GENESIS_NODE_IDS } from '../../../doc'
import type { FeatureVerdict, BodyHandle, StableId, Vec3 } from '../../../geom/geom-service'
import type { ModelBodyFeatureResult, FeatureResultSelection } from '../../../lib/geometry/partFeatureBinding'
import type { PlaneFrame } from '../../../sketch3d'
import { useCamStore } from '../../../store'
import { SelectionState } from '../../../viewport3d'
import type { BooleanBodyPickRole, BooleanBodySelection, RequestBooleanBodyPick } from '../dialogs/BooleanDialog'
import type { ChamferPreviewIntent, ChamferPreviewState } from '../dialogs/ChamferDialog'
import { type DefeaturePreviewFeedback, type DefeaturePreviewIntent, defeatureVerdictLabel } from '../dialogs/DefeatureDialog'
import type { DraftPreviewIntent, DraftPreviewState } from '../dialogs/DraftDialog'
import type { RequestExtrudeTargetPick, ExtrudeEndTargetPickKind, ExtrudeEndTargetSelection, RequestExtrudeEndTargetPick, ExtrudePreviewIntent, ExtrudePreviewState } from '../dialogs/ExtrudeDialog'
import type { FilletPreviewIntent, FilletPreviewState } from '../dialogs/FilletDialog'
import type { HolePreviewIntent, HolePreviewState } from '../dialogs/HoleDialog'
import type { OffsetPlaneDialogValue, OffsetPlanePreviewState } from '../dialogs/OffsetPlaneDialog'
import type { RevolvePreviewIntent, RevolvePreviewState } from '../dialogs/RevolveDialog'
import type { ShellPreviewIntent, ShellPreviewState } from '../dialogs/ShellDialog'
import { FeaturePreviewSession, type FeaturePreviewResult } from '../featurePreviewSession'
import { BASE_PLANE_BY_NODE_ID } from '../workbench/basePlanes'
import { AXIS_LINE_IDS, buildAxisLineGlyph, buildFloorGridGlyph, buildGenesisGlyph, disposeGenesisGlyph } from '../workbench/genesisGlyphs'
import type { StartProfilePick } from '../workbench/profileRegionPicker'
import { endToolHint } from './toolHintLines'
import type { DressUpPickMode, ResizeHolePickMode, HoleDepthPayloadFields, ResizeHolePreviewBaseline, ResizeHolePreviewIntent, ResizeHolePreviewCandidate } from './pickModes'
import type { PushPullMode, DefeaturePreviewBaseline, DefeaturePreviewPreFeature, DefeaturePreviewCandidate, DraftPreviewBaseline, DraftPreviewCandidate, FilletPreviewBaseline, FilletPreviewCandidate, FilletEditPickPresentationRestore, ChamferPreviewBaseline, ChamferPreviewCandidate, ChamferEditPickPresentationRestore, ShellPreviewBaseline, ShellPreviewCandidate, ShellEditPickPresentationRestore, OffsetPlanePreviewBaseline, OffsetPlanePreviewCandidate, ExtrudePreviewBaseline, ExtrudePreviewBodies, ExtrudePreviewCandidate, RevolvePreviewBaseline, RevolvePreviewCandidate, HolePreviewBaseline, HolePreviewCandidate, DialogState } from './previewTypes'
import type { WorkbenchScope0 } from './scope'
import { useEffect, useLayoutEffect, useState, useRef, useCallback } from 'react'
import * as THREE from 'three'
import { datumPickArmed } from './pickPreview'

export function useWorkbenchPickState(scope: Pick<WorkbenchScope0, 'ambientGenesisGlyphsRef' | 'bumpUi4Repaint' | 'dialog' | 'hiddenGenesisIds' | 'lastHoverPlaneConsoleRef' | 'offsetPlaneFacePickArmed' | 'offsetPlaneFaceProbeGenerationRef' | 'profilePickMode' | 'runtimeState' | 'setBasePlanePickFaceHover' | 'setDialogState' | 'setHoveredBasePlaneNodeId' | 'setPlanePickStatus' | 'setProfilePickMode' | 'setProfilePickPreview' | 'setSketchMode' | 'sketchMode' | 'workbenchText'>) {
  const {
    ambientGenesisGlyphsRef, bumpUi4Repaint, dialog, hiddenGenesisIds, lastHoverPlaneConsoleRef,
    offsetPlaneFacePickArmed, offsetPlaneFaceProbeGenerationRef, profilePickMode, runtimeState,
    setBasePlanePickFaceHover, setDialogState, setHoveredBasePlaneNodeId, setPlanePickStatus,
    setProfilePickMode, setProfilePickPreview, setSketchMode, sketchMode, workbenchText
  } = scope
  const showGrid = useCamStore(s => s.viewer.showGrid)
  // WO UI-17 (criterion 5, Operator verbatim: "planes X Y Z should be visible in
  // the space while orbiting"): the ALWAYS-ON genesis layer -- one subtle
  // ('ambient') glyph per visible genesis node (Origin + XY/XZ/YZ), default
  // ON, hidden per-row via the tree eye toggle. Entirely separate from the
  // hover/selection 'emphasis' glyph above, which still pops over this layer
  // (SKC-15B behavior preserved: hover still highlights).
  useEffect(() => {
    const runtime = runtimeState
    if (runtime === null) return
    const glyphs: THREE.Object3D[] = []
    ambientGenesisGlyphsRef.current.clear()
    for (const id of GENESIS_NODE_IDS) {
      const isBasePlane = id in BASE_PLANE_BY_NODE_ID
      // MODEL-EDGE-PICK-SKETCH: hidden base planes become temporary picker furniture while unified
      // New Sketch is armed. The persisted eye preference is never changed: leaving the picker
      // rebuilds this layer from hiddenGenesisIds and removes the temporary roots automatically.
      if (hiddenGenesisIds.includes(id) && !(sketchMode.kind === 'pick-base-plane' && isBasePlane)) continue
      const glyph = buildGenesisGlyph(id, 'ambient')
      // ADR-0003 / UI-81: a visible tree datum without its scene object is a
      // corrupt ownership state, never an acceptable best-effort omission.
      if (glyph === null) throw new Error(workbenchText('SolidsWorkbenchPage.visibleDatumCouldNotCreateItsAmbientSceneGlyph', { id: String(id) }))
      runtime.addObject(glyph)
      glyphs.push(glyph)
      if (isBasePlane) ambientGenesisGlyphsRef.current.set(id, glyph)
    }
    // the X, Y and Z axes through the origin, each shown unless its Origin row's eye is off
    for (const id of AXIS_LINE_IDS) {
      if (hiddenGenesisIds.includes(id)) continue
      const glyph = buildAxisLineGlyph(id)
      if (glyph === null) continue
      runtime.addObject(glyph)
      glyphs.push(glyph)
    }
    // the floor grid on XY, unless turned off; a sketch brings its own grid on its plane
    if (showGrid && sketchMode.kind !== 'package') {
      const floor = buildFloorGridGlyph()
      runtime.addObject(floor)
      glyphs.push(floor)
    }
    runtime.requestRender()
    return () => {
      ambientGenesisGlyphsRef.current.clear()
      for (const g of glyphs) {
        runtime.removeObject(g)
        disposeGenesisGlyph(g)
      }
      runtime.requestRender()
    }
  }, [runtimeState, hiddenGenesisIds, sketchMode.kind, showGrid])

  // WO SKC-15C (THE SEVERING): the inline session's tool state (`sketchTool`, `sketchDraftPoints`),
  // its hover target + highlight line, its grab-arm and its drag ref are ALL GONE. Tool state lives
  // in the package's `toolStore`; hover/preview painting lives in the package's `overlayPainter`;
  // the drag lives in the package's `sketchInteraction`. This page holds NO sketch pointer state --
  // the property src/tests/model3d/oneWorkbenchSketchPointerOwner.test.ts's BANNED_POINTER_STATE
  // sweep enforces by name, and its structural net enforces without one.

  // WO UI-5: push/pull face-edit mode -- see PushPullMode's own doc comment.
  const [pushPullMode, setPushPullMode] = useState<PushPullMode>({ kind: 'none' })
  const pushPullModeRef = useRef<PushPullMode>({ kind: 'none' })
  const [pushPullRefusal, setPushPullRefusal] = useState<string | null>(null)
  pushPullModeRef.current = pushPullMode
  // WO UI-57 Design 2/3: the AnchoredValueEntry's own CONTROLLED draft text --
  // the ONE state driving both the live drag readout (Design 2: the gizmo's
  // onChange keeps this in sync every pointermove) and the typed entry
  // (Design 3: onDraftValueChange keeps it in sync every keystroke; the
  // two-stage Enter parses it into a real delta only on ADJUST, never on
  // every keystroke -- runPushPullPreview/handlePushPullCommit both take the
  // parsed delta as a direct call argument, so no separate confirmed-numeric
  // state or ref is needed).
  const [pushPullDraftText, setPushPullDraftText] = useState<string>('0')
  // WO UI-13A: fillet/chamfer/shell/draft/hole toolbar pick mode -- see
  // DressUpPickMode's own doc comment.
  const [dressUpPickMode, setDressUpPickMode] = useState<DressUpPickMode>({ kind: 'none' })
  // WO UI-58: resize-hole armed pick mode -- see ResizeHolePickMode's own doc comment.
  const [resizeHolePickMode, setResizeHolePickMode] = useState<ResizeHolePickMode>({ kind: 'none' })
  /** BK-174: a pending FeatureTree Edit on an existing resizeHole node,
   *  waiting for the recognize-all-live-bodies effect (below) to warm the
   *  verdict cache for the CURRENT dagVersion before it can auto-select the
   *  stored hole into 'armed' -- see handleEditResizeHole's own doc comment. */
  const [resizeHoleEditRequest, setResizeHoleEditRequest] = useState<
    { featureId: string; ownerId: string; featureKey: string; initialDiameter: number; baseDiameter: number; move?: string; depth?: HoleDepthPayloadFields; step?: 'counterbore' } | null
  >(null)
  /** WO-2795: bumped by every resize-hole arm/disarm/selection so an Edit
   *  resolving against its owner body (an await) never arms a stale request. */
  const resizeHoleEditResolveRef = useRef(0)
  const [booleanBodyPickRole, setBooleanBodyPickRole] = useState<BooleanBodyPickRole | null>(null)
  const [booleanBodySelection, setBooleanBodySelection] = useState<BooleanBodySelection | null>(null)
  const [booleanBodyHoverId, setBooleanBodyHoverId] = useState<string | null>(null)
  const booleanBodyPickRequestRef = useRef<{
    role: BooleanBodyPickRole
    excludedIds: readonly string[]
    onPicked: (featureId: string) => void
  } | null>(null)
  const cancelBooleanBodyPick = useCallback((): void => {
    booleanBodyPickRequestRef.current = null
    setBooleanBodyPickRole(null)
    setBooleanBodyHoverId(null)
  }, [])
  const requestBooleanBodyPick = useCallback<RequestBooleanBodyPick>((role, excludedIds, onPicked) => {
    booleanBodyPickRequestRef.current = { role, excludedIds: [...excludedIds], onPicked }
    setBooleanBodyHoverId(null)
    setBooleanBodyPickRole(role)
  }, [])

  // MW-PICKS-1 (Q-68): Extrude's boolean-target body pick, ported from the
  // Boolean mechanism just above -- single role (Extrude has one target, not
  // a target+tool sequence), so no role state, just an armed flag. The
  // contextual-feedback rule (Operator 2026-07-25) requires a console line on
  // both arm and hover-change, in addition to the viewport highlight below
  // (repaintUi4Overlays' dialog.kind === 'extrude' branch) and the dialog's
  // own immediate value reflection (ExtrudeDialog's target button subtitle).
  const [extrudeTargetPickArmed, setExtrudeTargetPickArmed] = useState(false)
  const [extrudeTargetHoverId, setExtrudeTargetHoverId] = useState<string | null>(null)
  const extrudeTargetPickRequestRef = useRef<{
    excludedIds: readonly string[]
    onPicked: (featureId: string) => void
  } | null>(null)
  // Dedupes the hover console line to ONE event per hovered-id CHANGE (not
  // one per pointermove frame) -- a plain ref rather than a setState functional
  // updater so the announce decision never re-runs under React StrictMode's
  // double-invoked updaters.
  const extrudeTargetHoverAnnouncedRef = useRef<string | null>(null)
  const cancelExtrudeTargetPick = useCallback((): void => {
    extrudeTargetPickRequestRef.current = null
    setExtrudeTargetPickArmed(false)
    setExtrudeTargetHoverId(null)
    extrudeTargetHoverAnnouncedRef.current = null
  }, [])
  const requestExtrudeTargetPick = useCallback<RequestExtrudeTargetPick>((excludedIds, onPicked) => {
    extrudeTargetPickRequestRef.current = { excludedIds: [...excludedIds], onPicked }
    setExtrudeTargetHoverId(null)
    extrudeTargetHoverAnnouncedRef.current = null
    setExtrudeTargetPickArmed(true)
    useCamStore.getState().addConsoleEvent({
      severity: 'info', source: 'workbench',
      message: workbenchText('SolidsWorkbenchPage.pickABodyForTheExtrudeToCombineInto'),
    })
  }, [])

  // WO-216: terminal picks are distinct from the boolean-result body target.
  // Face/vertex modes own subshape hover; part mode owns a body silhouette.
  const [extrudeEndTargetPickKind, setExtrudeEndTargetPickKind] = useState<ExtrudeEndTargetPickKind | null>(null)
  const [extrudeEndTargetHoverBodyId, setExtrudeEndTargetHoverBodyId] = useState<string | null>(null)
  const extrudeEndTargetPickRef = useRef<{
    kind: ExtrudeEndTargetPickKind
    onPicked: (selection: ExtrudeEndTargetSelection) => void
  } | null>(null)
  const cancelExtrudeEndTargetPick = useCallback((): void => {
    extrudeEndTargetPickRef.current = null
    setExtrudeEndTargetPickKind(null)
    setExtrudeEndTargetHoverBodyId(null)
    pickHighlightSelectionRef.current.clearSelection()
    pickHighlightSelectionRef.current.setHover(null)
    bumpUi4Repaint()
  }, [bumpUi4Repaint])
  const requestExtrudeEndTargetPick = useCallback<RequestExtrudeEndTargetPick>((kind, onPicked) => {
    cancelExtrudeTargetPick()
    extrudeEndTargetPickRef.current = { kind, onPicked }
    setExtrudeEndTargetPickKind(kind)
    setExtrudeEndTargetHoverBodyId(null)
    pickHighlightSelectionRef.current.clearSelection()
    pickHighlightSelectionRef.current.setHover(null)
    useCamStore.getState().addConsoleEvent({
      severity: 'info', source: 'workbench',
      message: kind === 'face'
        ? workbenchText('SolidsWorkbenchPage.pickAnEligiblePlanarFaceInTheViewportOr')
        : kind === 'part'
          ? workbenchText('SolidsWorkbenchPage.pickALiveBodyInTheViewportOrModel')
          : workbenchText('SolidsWorkbenchPage.pickAStableVertexInTheViewport'),
    })
    bumpUi4Repaint()
  }, [bumpUi4Repaint, cancelExtrudeTargetPick])
  // DEFEATURE-CLICK-PICK (Q-68): while the Defeature dialog is open its
  // recognized face-group pick is LIVE in the viewport (DialogShell's transparent
  // backdrop lets pointer events through) -- hovering a recognized feature's
  // face set highlights it + its list row, clicking toggles it in the SAME
  // accept mask the checkbox list drives. The mask + hovered feature are lifted
  // HERE (not kept in the dialog's own useState) so repaintUi4Overlays can read
  // the mask each repaint and the face-click handler can toggle it; the dialog
  // renders controlled off these. Recognition already ran before the dialog
  // opened (no per-hover recognizeFeatures -- browser-headroom law); we match a
  // face hit against the already-computed dialog.verdicts by faceIds, exactly
  // the way resize-hole matches its own cached verdicts.
  const [defeatureSelectedKeys, setDefeatureSelectedKeys] = useState<ReadonlySet<string>>(new Set())
  const [defeatureHoverKey, setDefeatureHoverKey] = useState<string | null>(null)
  const [defeaturePreviewFeedback, setDefeaturePreviewFeedback] = useState<DefeaturePreviewFeedback>({
    kind: 'idle',
    message: workbenchText('SolidsWorkbenchPage.selectAFaceToPreviewItsHealedRemoval'),
  })
  // Mirror of the mask for the synchronous pointer/console paths (a hover line
  // must name include-vs-exclude without waiting for a re-render).
  const defeatureSelectedKeysRef = useRef<ReadonlySet<string>>(defeatureSelectedKeys)
  // Verdicts + the RENDERED body id feeding the pick. In CREATE mode the render
  // target IS the owner; in EDIT mode the stored owner (F1) is disposed and the
  // live lineage representative is what's actually rendered + was re-recognized
  // (handleEditDefeature's recognizeTargetId), so the two differ -- a face hit
  // must match against THIS id, never dialog.ownerId.
  const defeatureVerdictsRef = useRef<FeatureVerdict[]>([])
  const defeatureRecognizeBodyIdRef = useRef<string | null>(null)
  const defeaturePreviewSessionRef = useRef<FeaturePreviewSession<
    DefeaturePreviewBaseline,
    DefeaturePreviewIntent,
    DefeaturePreviewPreFeature,
    DefeaturePreviewCandidate
  > | null>(null)
  const defeaturePreviewIntentRef = useRef<DefeaturePreviewIntent | null>(null)
  const defeaturePreviewSourceBodyIdRef = useRef<string | null>(null)
  const defeaturePreviewSelectionSourceBodyIdRef = useRef<string | null>(null)
  const defeaturePreviewPageGenerationRef = useRef(0)
  const defeatureAdoptionPendingRef = useRef(false)
  const defeaturePreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const draftPreviewSessionRef = useRef<FeaturePreviewSession<
    DraftPreviewBaseline,
    DraftPreviewIntent,
    BodyHandle,
    DraftPreviewCandidate
  > | null>(null)
  const draftPreviewIntentRef = useRef<DraftPreviewIntent | null>(null)
  const draftPreviewSourceBodyIdRef = useRef<string | null>(null)
  const draftPreviewPageGenerationRef = useRef(0)
  const draftPreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const [draftPreviewState, setDraftPreviewState] = useState<DraftPreviewState>({ status: 'idle' })
  const filletPreviewSessionRef = useRef<FeaturePreviewSession<
    FilletPreviewBaseline,
    FilletPreviewIntent,
    BodyHandle,
    FilletPreviewCandidate
  > | null>(null)
  const filletPreviewIntentRef = useRef<FilletPreviewIntent | null>(null)
  const filletPreviewSourceBodyIdRef = useRef<string | null>(null)
  const filletPreviewPageGenerationRef = useRef(0)
  const filletPreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const filletPreviewSelectionRestoreRef = useRef<{
    readonly selected: StableId[]
    readonly hovered: StableId | null
  } | null>(null)
  const filletEditPickPresentationRestoreRef = useRef<FilletEditPickPresentationRestore | null>(null)
  const skipNextDressUpSelectionClearRef = useRef(false)
  const [filletPreviewState, setFilletPreviewStateNow] = useState<FilletPreviewState>({ status: 'idle' })
  // P2-31: the status as last published, read synchronously by the preview requests (runtime/previewStatus.ts)
  const filletPreviewShownRef = useRef<FilletPreviewState['status']>('idle')
  const setFilletPreviewState = useCallback((next: FilletPreviewState): void => {
    filletPreviewShownRef.current = next.status
    setFilletPreviewStateNow(next)
  }, [])
  const chamferPreviewSessionRef = useRef<FeaturePreviewSession<
    ChamferPreviewBaseline,
    ChamferPreviewIntent,
    BodyHandle,
    ChamferPreviewCandidate
  > | null>(null)
  const chamferPreviewIntentRef = useRef<ChamferPreviewIntent | null>(null)
  const chamferPreviewSourceBodyIdRef = useRef<string | null>(null)
  const chamferPreviewPageGenerationRef = useRef(0)
  const chamferAdoptionPendingRef = useRef(false)
  const chamferDownstreamReplayProbeRef = useRef<(() => void) | null>(null)
  const chamferPreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const chamferPreviewSelectionRestoreRef = useRef<{
    readonly selected: StableId[]
    readonly hovered: StableId | null
  } | null>(null)
  const chamferEditPickPresentationRestoreRef = useRef<ChamferEditPickPresentationRestore | null>(null)
  const [chamferPreviewState, setChamferPreviewStateNow] = useState<ChamferPreviewState>({ status: 'idle' })
  const chamferPreviewShownRef = useRef<ChamferPreviewState['status']>('idle')
  const setChamferPreviewState = useCallback((next: ChamferPreviewState): void => {
    chamferPreviewShownRef.current = next.status
    setChamferPreviewStateNow(next)
  }, [])
  const [chamferAdoptionPending, setChamferAdoptionPending] = useState(false)
  const shellPreviewSessionRef = useRef<FeaturePreviewSession<
    ShellPreviewBaseline,
    ShellPreviewIntent,
    BodyHandle,
    ShellPreviewCandidate
  > | null>(null)
  const shellPreviewIntentRef = useRef<ShellPreviewIntent | null>(null)
  const shellPreviewSourceBodyIdRef = useRef<string | null>(null)
  const shellPreviewPageGenerationRef = useRef(0)
  const shellPreviewPresentedRef = useRef(false)
  const shellAdoptionPendingRef = useRef(false)
  const shellDownstreamReplayProbeRef = useRef<(() => void) | null>(null)
  const shellPreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const shellPreviewSelectionRestoreRef = useRef<{
    readonly selected: StableId[]
    readonly hovered: StableId | null
  } | null>(null)
  const shellEditPickPresentationRestoreRef = useRef<ShellEditPickPresentationRestore | null>(null)
  const [shellPreviewState, setShellPreviewState] = useState<ShellPreviewState>({ status: 'idle' })
  const [shellAdoptionPending, setShellAdoptionPending] = useState(false)
  const resizeHolePreviewSessionRef = useRef<FeaturePreviewSession<
    ResizeHolePreviewBaseline,
    ResizeHolePreviewIntent,
    DefeaturePreviewPreFeature,
    ResizeHolePreviewCandidate
  > | null>(null)
  const resizeHolePreviewIntentRef = useRef<ResizeHolePreviewIntent | null>(null)
  const resizeHolePreviewPendingRef = useRef<Promise<FeaturePreviewResult> | null>(null)
  const resizeHolePreviewSourceBodyIdRef = useRef<string | null>(null)
  const resizeHolePreviewPageGenerationRef = useRef(0)
  const resizeHolePreviewPresentedRef = useRef(false)
  const resizeHolePreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const resizeHoleSelectionRestoreRef = useRef<{
    readonly selected: StableId[]
    readonly hovered: StableId | null
  } | null>(null)
  const resizeHoleAdoptionPendingRef = useRef(false)
  const resizeHoleDownstreamReplayProbeRef = useRef<(() => void) | null>(null)
  // WO-030: Offset plane on the shared session (see OffsetPlanePreviewBaseline's doc).
  const offsetPlanePreviewSessionRef = useRef<FeaturePreviewSession<
    OffsetPlanePreviewBaseline,
    OffsetPlaneDialogValue,
    readonly PlaneFrame[],
    OffsetPlanePreviewCandidate
  > | null>(null)
  const offsetPlanePreviewIntentRef = useRef<OffsetPlaneDialogValue | null>(null)
  const offsetPlanePreviewPageGenerationRef = useRef(0)
  const offsetPlanePreviewGhostRef = useRef<THREE.Object3D | null>(null)
  const [offsetPlanePreviewState, setOffsetPlanePreviewState] = useState<OffsetPlanePreviewState>({ status: 'idle' })

  // WO-035: Extrude on the shared session (see ExtrudePreviewBaseline's doc).
  const extrudePreviewSessionRef = useRef<FeaturePreviewSession<
    ExtrudePreviewBaseline,
    ExtrudePreviewIntent,
    ExtrudePreviewBodies,
    ExtrudePreviewCandidate
  > | null>(null)
  const extrudePreviewIntentRef = useRef<ExtrudePreviewIntent | null>(null)
  /** The latest request's settlement, awaited by the commit-time Apply guard
   *  so a click during evaluation commits the accepted candidate or refuses
   *  honestly -- never a hard-disabled button on a merely-pending preview. */
  const extrudePreviewPendingRef = useRef<Promise<FeaturePreviewResult> | null>(null)
  const extrudePreviewPageGenerationRef = useRef(0)
  /** presentationSourceId of the LIVE session, for cancel-path restoration. */
  const extrudePreviewSourceIdRef = useRef<string | null>(null)
  const [extrudePreviewState, setExtrudePreviewStateNow] = useState<ExtrudePreviewState>({ status: 'idle' })
  const extrudePreviewShownRef = useRef<ExtrudePreviewState['status']>('idle')
  const setExtrudePreviewState = useCallback((next: ExtrudePreviewState): void => {
    extrudePreviewShownRef.current = next.status
    setExtrudePreviewStateNow(next)
  }, [])

  // WO-039: Revolve on the shared session (see RevolvePreviewBaseline's doc).
  const revolvePreviewSessionRef = useRef<FeaturePreviewSession<
    RevolvePreviewBaseline,
    RevolvePreviewIntent,
    null,
    RevolvePreviewCandidate
  > | null>(null)
  const revolvePreviewIntentRef = useRef<RevolvePreviewIntent | null>(null)
  /** The latest request's settlement, awaited by the commit-time Apply guard
   *  (same contract as extrudePreviewPendingRef above). */
  const revolvePreviewPendingRef = useRef<Promise<FeaturePreviewResult> | null>(null)
  const revolvePreviewPageGenerationRef = useRef(0)
  /** presentationSourceId of the LIVE session, for cancel-path restoration. */
  const revolvePreviewSourceIdRef = useRef<string | null>(null)
  const [revolvePreviewState, setRevolvePreviewState] = useState<RevolvePreviewState>({ status: 'idle' })
  /** WO-039: the world-Z axis-reference highlight line painted while the
   *  Revolve dialog is open (the UI-107 edit contract's axis highlight). */
  const revolveAxisHighlightRef = useRef<THREE.Line | null>(null)

  // WO-042: Hole on the shared session (see HolePreviewBaseline's doc).
  const holePreviewSessionRef = useRef<FeaturePreviewSession<
    HolePreviewBaseline,
    HolePreviewIntent,
    BodyHandle,
    HolePreviewCandidate
  > | null>(null)
  const holePreviewIntentRef = useRef<HolePreviewIntent | null>(null)
  /** The latest request's settlement, awaited by the commit-time Apply guard
   *  (same contract as extrudePreviewPendingRef above). */
  const holePreviewPendingRef = useRef<Promise<FeaturePreviewResult> | null>(null)
  const holePreviewPageGenerationRef = useRef(0)
  /** presentationSourceId of the LIVE session, for cancel-path restoration. */
  const holePreviewSourceIdRef = useRef<string | null>(null)
  const [holePreviewState, setHolePreviewState] = useState<HolePreviewState>({ status: 'idle' })
  /** WO-042: the live intent's seed point, painted as a marker cross while
   *  the Hole dialog previews (the UI-107 edit contract's seed highlight). */
  const [holePreviewSeed, setHolePreviewSeed] = useState<Vec3 | null>(null)
  const holeSeedHighlightRef = useRef<THREE.LineSegments | null>(null)
  /** WO-042: the saved-face interaction overlay painted over the ghost while
   *  editing (shell's syncShellPreviewGhost mechanism). */
  const holePreviewFaceOverlayRef = useRef<THREE.Object3D | null>(null)
  /** Pre-edit pick-highlight selection, restored when the edit dialog closes. */
  const holeEditSelectionRestoreRef = useRef<{
    selected: StableId[]
    hovered: StableId | null
  } | null>(null)
  const resizeHoleAdoptionPending = resizeHolePickMode.kind === 'armed' && resizeHolePickMode.preview.status === 'applying'
  const featureAdoptionPending = chamferAdoptionPending || shellAdoptionPending || resizeHoleAdoptionPending
  /**
   * Chamfer adoption deliberately leaves its floating palette transparent so
   * the accepted geometry and downstream replay remain visible. While that
   * terminal transaction is pending, stop every interactive event at the
   * workbench root before a tree/body/parameter/rail callback can mutate the
   * document or start a competing fullResync. The ref is authoritative so the
   * guard closes synchronously in the same Apply event, before React renders
   * the disabled-state mirror.
   */
  const blockWorkbenchInteractionDuringFeatureAdoption = useCallback((event: React.SyntheticEvent): void => {
    if (!chamferAdoptionPendingRef.current && !shellAdoptionPendingRef.current && !resizeHoleAdoptionPendingRef.current) return
    event.preventDefault()
    event.stopPropagation()
  }, [])
  // Dedupes the hover console line to ONE event per hovered-feature CHANGE (not
  // one per pointermove frame) -- same ref-guard shape the extrude-target and
  // base-plane picks use for the identical contextual-feedback rule.
  const defeatureHoverAnnouncedRef = useRef<string | null>(null)
  // Tracks the prior dialog.kind so leaving the Defeature dialog (and ONLY that
  // transition) tears down the pick highlight -- a blanket dialog.kind !==
  // 'defeature' effect would wrongly wipe a toolbar-armed dress-up/resize-hole
  // selection whenever dialog.kind is 'none'.
  const prevDialogKindRef = useRef<DialogState['kind']>('none')

  useEffect(() => {
    defeatureSelectedKeysRef.current = defeatureSelectedKeys
  }, [defeatureSelectedKeys])

  useEffect(() => {
    if (dialog.kind === 'defeature') {
      defeatureVerdictsRef.current = dialog.verdicts
      defeatureRecognizeBodyIdRef.current = dialog.recognizeBodyId
    } else {
      defeatureVerdictsRef.current = []
      defeatureRecognizeBodyIdRef.current = null
    }
  }, [dialog])

  // Repaint the PERSISTENT selected-state tint: selectMany the union of every
  // selected verdict's own faces (SelectionState precedence keeps selected faces
  // 'selected' even while hovered). Hover is painted separately via setHoverSet
  // in the hover handlers below.
  useEffect(() => {
    if (dialog.kind !== 'defeature') return
    const union: string[] = []
    for (const verdict of dialog.verdicts) {
      if (defeatureSelectedKeys.has(verdict.featureKey)) union.push(...verdict.faceIds)
    }
    pickHighlightSelectionRef.current.selectMany(union)
    bumpUi4Repaint()
  }, [dialog, defeatureSelectedKeys])

  // Tear the pick highlight down on the defeature -> anything transition only.
  useEffect(() => {
    if (prevDialogKindRef.current === 'defeature' && dialog.kind !== 'defeature') {
      pickHighlightSelectionRef.current.clearSelection()
      pickHighlightSelectionRef.current.setHover(null)
      setDefeatureHoverKey(null)
      defeatureHoverAnnouncedRef.current = null
      bumpUi4Repaint()
    }
    prevDialogKindRef.current = dialog.kind
  }, [dialog.kind])

  // One place both hover paths (viewport raycast + dialog row) funnel through:
  // updates the highlighted row state, paints the hovered feature's face set,
  // and posts the change-dedup'd console line naming the feature.
  const updateDefeatureHover = useCallback((featureKey: string | null, verdict: FeatureVerdict | undefined): void => {
    setDefeatureHoverKey(featureKey)
    pickHighlightSelectionRef.current.setHoverSet(featureKey !== null && verdict !== undefined ? verdict.faceIds : null)
    bumpUi4Repaint()
    if (featureKey !== defeatureHoverAnnouncedRef.current) {
      defeatureHoverAnnouncedRef.current = featureKey
      if (featureKey !== null && verdict !== undefined) {
        const included = defeatureSelectedKeysRef.current.has(featureKey)
        useCamStore.getState().addConsoleEvent({
          severity: 'info', source: 'workbench',
          message: workbenchText('SolidsWorkbenchPage.clickToRemoval', { value1: String(defeatureVerdictLabel(verdict)), value2: String(included ? workbenchText('SolidsWorkbenchPage.excludeFrom') : workbenchText('SolidsWorkbenchPage.includeIn')) }),
        })
      }
    }
  }, [])

  // Toggle the accept mask -- shared by a viewport face-click AND a list-row
  // click (dialog's onToggleKey), so both paths drive exactly one mask.
  const handleDefeatureToggleKey = useCallback((featureKey: string): void => {
    if (defeatureAdoptionPendingRef.current) return
    const verdict = defeatureVerdictsRef.current.find((candidate) => candidate.featureKey === featureKey)
    if (verdict !== undefined && !verdict.removable) return
    // Compute next OUTSIDE the setState updater (off the current-value ref) so
    // the console side effect never runs inside React's render phase -- posting
    // from a state updater triggers "update a component while rendering" and
    // double-fires under StrictMode.
    const current = defeatureSelectedKeysRef.current
    const nowIncluded = !current.has(featureKey)
    const next = new Set(current)
    if (nowIncluded) next.add(featureKey)
    else next.delete(featureKey)
    // Mirror the ref SYNCHRONOUSLY (not just via the [defeatureSelectedKeys]
    // effect below) -- see the identical comment at handleDefeatureClick's
    // seed site for why a deferred-effect-only mirror is a real race.
    defeatureSelectedKeysRef.current = next
    setDefeatureSelectedKeys(next)
    setDefeaturePreviewFeedback(next.size === 0
      ? { kind: 'idle', message: workbenchText('SolidsWorkbenchPage.selectAFaceToPreviewItsHealedRemoval') }
      : { kind: 'building', message: workbenchText('SolidsWorkbenchPage.buildingHealedPreviewForSelectedFaceGroupS', { size: String(next.size) }) })
    if (verdict !== undefined) {
      useCamStore.getState().addConsoleEvent({
        severity: 'info', source: 'workbench',
        message: workbenchText('SolidsWorkbenchPage.theRemovalSelected', { value1: String(nowIncluded ? workbenchText('SolidsWorkbenchPage.included') : workbenchText('SolidsWorkbenchPage.excluded')), value2: String(defeatureVerdictLabel(verdict)), value3: String(nowIncluded ? 'in' : 'from'), size: String(next.size) }),
      })
    }
  }, [])

  // A list-row hover (dialog's onRowHover) -> highlight its faces in the viewport.
  const handleDefeatureRowHover = useCallback((featureKey: string | null): void => {
    const verdict = featureKey !== null ? defeatureVerdictsRef.current.find((candidate) => candidate.featureKey === featureKey) : undefined
    const removable = verdict !== undefined && verdict.removable
    updateDefeatureHover(removable ? featureKey : null, removable ? verdict : undefined)
  }, [updateDefeatureHover])

  // WO UI-58: true while the per-body recognizeFeatures fetch feeding
  // resizeHoleVerdictsRef is in flight -- drives the armed hint's
  // "recognizing..." message and the toolbar button's busy title.
  const [resizeHoleRecognizing, setResizeHoleRecognizing] = useState(false)
  // WO UI-58: re-render trigger bumped every time resizeHoleVerdictsRef is
  // repopulated -- same "ref holds the data, a tick state forces the
  // dependent render" shape as ui4RepaintTick, since the verdict cache
  // itself must be a ref (handlePickHover reads it synchronously on every
  // pointer move; it cannot await a fetch mid-hover).
  const [resizeHoleVerdictsTick, setResizeHoleVerdictsTick] = useState(0)
  // WO UI-58: per-body recognizeFeatures cache for the armed resize-hole
  // pick, keyed by live bodyId. Populated (and RE-populated) by the effect
  // below whenever resizeHolePickMode arms and whenever dagVersion moves
  // while it stays armed -- the WO's own stale-cache control: an Apply that
  // lands while STAYING armed must never leave a hover/click reading the
  // pre-apply diameter back out of this cache.
  const resizeHoleVerdictsRef = useRef<Map<string, FeatureVerdict[]>>(new Map())
  // WO UI-58: the dagVersion this cache was last built for -- the guard that
  // makes the fetch effect a no-op on a render that changed neither the
  // armed state nor the dag (e.g. a camera-only re-render).
  //
  // WO UI-58-R1 (blocker): ALSO the read gate every hover/click/list-select
  // consumer of resizeHoleVerdictsRef checks against the CURRENT dagVersion
  // before trusting the map -- see the fetch effect's own comment below for
  // why a version MISMATCH (not just "map exists") is what "stale" means
  // here.
  const resizeHoleVerdictsDagVersionRef = useRef<number>(-1)
  // WO UI-58-R1 (major 2, ADR-0003): per-body recognizeFeatures failure
  // reasons, populated by the SAME fetch effect below whenever a body's own
  // recognizeFeatures call throws. Cleared/rebuilt every refresh alongside
  // resizeHoleVerdictsRef so a body that starts failing (or recovers) is
  // never reported against a stale prior refresh. A body present here is
  // ABSENT from resizeHoleVerdictsRef's own eligible-verdict count for the
  // SAME refresh -- the two maps never disagree about which bodies
  // contribute holes vs. failures.
  const resizeHoleRecognitionFailuresRef = useRef<Map<string, string>>(new Map())
  // WO-3202 (WO-3170 Slice B): the shared recognition results the verdict
  // cache above was read from, by the SAME lineage key and refreshed in the
  // same pass (resizeHoleVerdictsRef holds each one's verdicts). A Setup Bore
  // pick of the same body revision reads these very results from the
  // session's memo instead of recognizing the body again.
  const resizeHoleResultsRef = useRef<Map<string, ModelBodyFeatureResult>>(new Map())
  // WO-3202: the binding behind the current selection (hooks seam).
  const resizeHoleFeatureSelectionRef = useRef<FeatureResultSelection | null>(null)

  // WO UI-23 (C3): "N" -> one-shot normal-to-face pick. A plain boolean (not
  // a bigger union like PushPullMode/DressUpPickMode) -- there is only one
  // state transition that matters here: armed, then disarmed by EITHER a
  // successful pick or a cancel path. No dialog, no gesture token, no
  // kernel round-trip (the camera move only needs a raycast hit point +
  // face normal, never a persistent faceId/classifyFace call).
  const [nPickArmed, setNPickArmed] = useState(false)

  /** WO UI-15 (B1/B3), WO-197: hover+persistent-selected highlight state for the armed pick paths
   *  above (push-pull, dress-up, sketch-on-face, offset-plane) -- a DEDICATED SelectionState so
   *  this never contends with the UI-4 bridge session's own selection (bridgeSessionRef's own
   *  `.selection`, read by repaintUi4Overlays below). The two are mutually exclusive by construction
   *  (the onClick/onPointerMove gates further down never let a UI-4 tool and one of these modes
   *  be armed at once), so repaintUi4Overlays picks WHICHEVER one is live per repaint rather than
   *  running two independent paint passes over the same color attribute -- see its own comment for
   *  why (a second unconditional pass would silently stomp the first's paint every time, which is
   *  exactly the "no double-painting" charter item 10 gate-premise warns against). */
  const pickHighlightSelectionRef = useRef(new SelectionState())
  /** The StableId + owning body currently under the cursor while one of the three modes above is
   *  armed -- drives both the hover paint (pickHighlightSelectionRef.setHover, called directly from
   *  handlePickHover below) and the readout text rendered in each mode's own hint bar. null whenever
   *  nothing is armed, nothing is hovered, or the mode was just left (cleared by the effect below). */
  const [pickHoverInfo, setPickHoverInfo] = useState<{ kind: 'face' | 'edge'; id: StableId; ownerId: string } | null>(null)
  /** Pick preview (owner 11-05): the vertex a click would pick right now, shown as a snap marker
   *  (pickPreview.ts). Faces and edges preview through pickHighlightSelectionRef instead. */
  const [pickVertexHover, setPickVertexHover] = useState<{ x: number; y: number; z: number } | null>(null)

  /** One fail-closed exit for Cancel, Escape, tool switching, success and
   *  unmount. The synchronous token is retired before any React updates so a
   *  queued callback carrying an older render's handler cannot create a
   *  sketch after ownership has ended. */
  // B-22: the "Pick a plane or a flat face" line ends with the pick, so the console pill stops
  // asking for a plane once one is picked or the pick is cancelled (the card keeps it as history).
  const basePlaneHintIdRef = useRef<number | null>(null)
  const cancelBasePlanePick = useCallback((): void => {
    const roots = ambientGenesisGlyphsRef.current
    if (!roots.basePlanePickActive) return
    roots.basePlanePickActive = false
    if (basePlaneHintIdRef.current !== null) endToolHint(basePlaneHintIdRef.current)
    basePlaneHintIdRef.current = null
    lastHoverPlaneConsoleRef.current = null
    setHoveredBasePlaneNodeId(null)
    setPlanePickStatus(null)
    // SKETCH-ON-FACE-FIX: clear the unified pick's face-hover chrome (crosshair + viewport highlight)
    // together with the plane-hover chrome.
    setBasePlanePickFaceHover(false)
    pickHighlightSelectionRef.current.setHover(null)
    setPickHoverInfo(null)
    setSketchMode((mode) => mode.kind === 'pick-base-plane' ? { kind: 'none' } : mode)
    // a picture waiting for its plane waits no more (Escape, another tool, success)
    clearPlaneTarget()
  }, [])

  /** `message`: what the pick is for (owner 11-05: a reference image's target says so). */
  const armBasePlanePick = useCallback((message?: string): void => {
    // a New sketch never hands its plane to a picture still waiting from before
    clearPlaneTarget()
    const roots = ambientGenesisGlyphsRef.current
    roots.basePlanePickActive = true
    lastHoverPlaneConsoleRef.current = null
    setHoveredBasePlaneNodeId(null)
    setPlanePickStatus(null)
    setBasePlanePickFaceHover(false)
    pickHighlightSelectionRef.current.setHover(null)
    setPickHoverInfo(null)
    setSketchMode({ kind: 'pick-base-plane' })
    // Contextual-feedback rule (Operator 2026-07-25): plain-words console line naming what is armed.
    // The pick accepts every visible plane sheet OR a flat body face, so the line says both.
    useCamStore.getState().addConsoleEvent({
      severity: 'info',
      source: 'workbench',
      message: message ?? workbenchText('SolidsWorkbenchPage.pickAPlaneOrAFlatFaceForThe'),
    })
    const events = useCamStore.getState().consoleEvents
    basePlaneHintIdRef.current = events.length > 0 ? events[events.length - 1].id : null
  }, [])

  // Owner 11-05: the reference image's target pick is this same plane-and-face pick
  useEffect(() => {
    setPlaneTargetControls({ arm: (message) => armBasePlanePick(message), cancel: cancelBasePlanePick })
    return () => setPlaneTargetControls(null)
  }, [armBasePlanePick, cancelBasePlanePick])

  const startProfilePick = useCallback<StartProfilePick>((request) => {
    const mode = { request, selected: [], hoveredKey: null }
    request.onSelectionChange?.([])
    setProfilePickMode(mode)
    let stopped = false
    const stop = () => {
      if (stopped) return
      stopped = true
      request.onCancel()
      setProfilePickMode((current) => current?.request === request ? null : current)
    }
    stop.done = (results = []): void => {
      if (stopped) return
      const complete = request.maxPicks === 'many'
        ? results.length > 0
        : results.length === request.maxPicks
      if (!complete) return
      stopped = true
      request.onDone([...results])
      setProfilePickMode(null)
    }
    return stop
  }, [])

  const cancelProfilePick = useCallback((): void => {
    if (profilePickMode === null) return
    profilePickMode.request.onCancel()
    setProfilePickMode(null)
  }, [profilePickMode])

  /** Opening, closing, or replacing a command is a tool switch. Retire any
   *  viewport picker first so an unmounted palette cannot keep stealing input. */
  // The open dialog, read by setDialog without making it a dependency: setDialog's identity must not
  // change when the dialog does, or an effect that depends on it and sets a dialog runs forever
  // (wo3300: "Maximum update depth exceeded" in the sketch suspend effect).
  const dialogNowRef = useRef(dialog)
  useLayoutEffect(() => { dialogNowRef.current = dialog }, [dialog])
  const setDialog = useCallback((next: DialogState): void => {
    const nextOffsetPlaneFacePickArmed = next.kind === 'offset-plane' && next.mode === 'create'
    if (offsetPlaneFacePickArmed !== nextOffsetPlaneFacePickArmed) {
      pickHighlightSelectionRef.current.clearSelection()
      pickHighlightSelectionRef.current.setHover(null)
      setPickHoverInfo(null)
    }
    if (next.kind !== 'offset-plane' || next.mode !== 'create') {
      offsetPlaneFaceProbeGenerationRef.current += 1
    }
    // Pick preview: a new command starts with no snap marker from the last one. The face/edge hover
    // is cleared only when a datum palette's preview starts or ends (the same rule as the offset-plane
    // pick above): the other tools snapshot the operator's hover when they open and restore it exactly
    // on cancel (UI-38, UI-58), so clearing it here first would lose it.
    setPickVertexHover(null)
    if (datumPickArmed(dialogNowRef.current) || datumPickArmed(next)) {
      pickHighlightSelectionRef.current.setHover(null)
      setPickHoverInfo(null)
    }
    if (next.kind !== 'none') cancelBasePlanePick()
    cancelProfilePick()
    setProfilePickPreview(null)
    // WO-1470: every setDialog caller passes a complete fresh DialogState
    // literal (no call spreads a carried pick), so a pick a caller explicitly
    // supplies -- the Create tools' open-time tree preselection -- must reach
    // the dialog. One-shot consumption is enforced by the dialogs' nonce gate
    // plus handleTreeSketchPickConsumed, not by stripping the prop here.
    setDialogState(next)
  }, [cancelBasePlanePick, cancelProfilePick, offsetPlaneFacePickArmed])

  const handleTreeSketchPickConsumed = useCallback((nonce: number): void => {
    setDialogState((current) => {
      if (current.kind !== 'extrude' && current.kind !== 'revolve' && current.kind !== 'sweep' && current.kind !== 'loft') return current
      if (current.treeSketchPick?.nonce !== nonce) return current
      return { ...current, treeSketchPick: undefined }
    })
  }, [])
  return {
    pushPullMode, setPushPullMode, pushPullModeRef, pushPullRefusal, setPushPullRefusal, pushPullDraftText,
    setPushPullDraftText, dressUpPickMode, setDressUpPickMode, resizeHolePickMode, setResizeHolePickMode,
    resizeHoleEditRequest, setResizeHoleEditRequest, resizeHoleEditResolveRef, booleanBodyPickRole,
    setBooleanBodyPickRole, booleanBodySelection, setBooleanBodySelection, booleanBodyHoverId,
    setBooleanBodyHoverId, booleanBodyPickRequestRef, cancelBooleanBodyPick, requestBooleanBodyPick,
    extrudeTargetPickArmed, setExtrudeTargetPickArmed, extrudeTargetHoverId, setExtrudeTargetHoverId,
    extrudeTargetPickRequestRef, extrudeTargetHoverAnnouncedRef, cancelExtrudeTargetPick,
    requestExtrudeTargetPick, extrudeEndTargetPickKind, setExtrudeEndTargetPickKind,
    extrudeEndTargetHoverBodyId, setExtrudeEndTargetHoverBodyId, extrudeEndTargetPickRef,
    cancelExtrudeEndTargetPick, requestExtrudeEndTargetPick, defeatureSelectedKeys, setDefeatureSelectedKeys,
    defeatureHoverKey, setDefeatureHoverKey, defeaturePreviewFeedback, setDefeaturePreviewFeedback,
    defeatureSelectedKeysRef, defeatureVerdictsRef, defeatureRecognizeBodyIdRef, defeaturePreviewSessionRef,
    defeaturePreviewIntentRef, defeaturePreviewSourceBodyIdRef, defeaturePreviewSelectionSourceBodyIdRef,
    defeaturePreviewPageGenerationRef, defeatureAdoptionPendingRef, defeaturePreviewGhostRef,
    draftPreviewSessionRef, draftPreviewIntentRef, draftPreviewSourceBodyIdRef, draftPreviewPageGenerationRef,
    draftPreviewGhostRef, draftPreviewState, setDraftPreviewState, filletPreviewSessionRef,
    filletPreviewIntentRef, filletPreviewSourceBodyIdRef, filletPreviewPageGenerationRef,
    filletPreviewGhostRef, filletPreviewSelectionRestoreRef, filletEditPickPresentationRestoreRef,
    skipNextDressUpSelectionClearRef, filletPreviewState, setFilletPreviewState, filletPreviewShownRef, chamferPreviewSessionRef,
    chamferPreviewIntentRef, chamferPreviewSourceBodyIdRef, chamferPreviewPageGenerationRef,
    chamferAdoptionPendingRef, chamferDownstreamReplayProbeRef, chamferPreviewGhostRef,
    chamferPreviewSelectionRestoreRef, chamferEditPickPresentationRestoreRef, chamferPreviewState,
    setChamferPreviewState, chamferPreviewShownRef, chamferAdoptionPending, setChamferAdoptionPending, shellPreviewSessionRef,
    shellPreviewIntentRef, shellPreviewSourceBodyIdRef, shellPreviewPageGenerationRef,
    shellPreviewPresentedRef, shellAdoptionPendingRef, shellDownstreamReplayProbeRef, shellPreviewGhostRef,
    shellPreviewSelectionRestoreRef, shellEditPickPresentationRestoreRef, shellPreviewState,
    setShellPreviewState, shellAdoptionPending, setShellAdoptionPending, resizeHolePreviewSessionRef,
    resizeHolePreviewIntentRef, resizeHolePreviewPendingRef, resizeHolePreviewSourceBodyIdRef,
    resizeHolePreviewPageGenerationRef, resizeHolePreviewPresentedRef, resizeHolePreviewGhostRef,
    resizeHoleSelectionRestoreRef, resizeHoleAdoptionPendingRef, resizeHoleDownstreamReplayProbeRef,
    offsetPlanePreviewSessionRef, offsetPlanePreviewIntentRef, offsetPlanePreviewPageGenerationRef,
    offsetPlanePreviewGhostRef, offsetPlanePreviewState, setOffsetPlanePreviewState, extrudePreviewSessionRef,
    extrudePreviewIntentRef, extrudePreviewPendingRef, extrudePreviewPageGenerationRef,
    extrudePreviewSourceIdRef, extrudePreviewState, setExtrudePreviewState, extrudePreviewShownRef, revolvePreviewSessionRef,
    revolvePreviewIntentRef, revolvePreviewPendingRef, revolvePreviewPageGenerationRef,
    revolvePreviewSourceIdRef, revolvePreviewState, setRevolvePreviewState, revolveAxisHighlightRef,
    holePreviewSessionRef, holePreviewIntentRef, holePreviewPendingRef, holePreviewPageGenerationRef,
    holePreviewSourceIdRef, holePreviewState, setHolePreviewState, holePreviewSeed, setHolePreviewSeed,
    holeSeedHighlightRef, holePreviewFaceOverlayRef, holeEditSelectionRestoreRef, resizeHoleAdoptionPending,
    featureAdoptionPending, blockWorkbenchInteractionDuringFeatureAdoption, defeatureHoverAnnouncedRef,
    prevDialogKindRef, updateDefeatureHover, handleDefeatureToggleKey, handleDefeatureRowHover,
    resizeHoleRecognizing, setResizeHoleRecognizing, resizeHoleVerdictsTick, setResizeHoleVerdictsTick,
    resizeHoleVerdictsRef, resizeHoleVerdictsDagVersionRef, resizeHoleRecognitionFailuresRef,
    resizeHoleResultsRef, resizeHoleFeatureSelectionRef, nPickArmed, setNPickArmed, pickHighlightSelectionRef,
    pickHoverInfo, setPickHoverInfo, pickVertexHover, setPickVertexHover, cancelBasePlanePick, armBasePlanePick, startProfilePick,
    cancelProfilePick, setDialog, handleTreeSketchPickConsumed,
  }
}
