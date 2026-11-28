// WO-3300 (UI M2 W2-7a): the sketch session (begin, finish, cancel) and tool arming.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { CompositeCommand } from '../../../../doc'
import { stableStringify } from '../../../../doc/persist/stable-json'
import { createBlankSketch } from '../../../../lib/sketch/blankSketch'
import { sketchHasUserContent } from '../../../../lib/sketch/sketchAnchors'
import { type Sketch as CamSketch, Sketcher, sketcherMenuPort, sketcherTools } from '../../../../lib/sketch/sketcher'
import { rendererDpr } from '../../../../lib/ui/zoomDpr'
import { isReferenceImageCommand } from '../../../../referenceImage/referenceImage'
import { sketch3dNodeId, isOffsetPlaneDatumPayload } from '../../../../sketch3d'
import { useCamStore } from '../../../../store'
import { featureLabel } from '../../bodyLineage'
import { createFeatureCommand } from '../../dialogs/createFeatureCommand'
import { BASE_PLANE_BY_NODE_ID, BASE_PLANE_LABELS, basePlaneFrame } from '../../workbench/basePlanes'
import { sketchSessionStore } from '../../workbench/sketchSessionStore'
import { sweepPathCandidatesForSketch } from '../../workbench/sweepPathPicker'
import { createWorkbenchOverlaySurface } from '../../workbench/workbenchOverlaysPort'
import { resolveOpenSketch, workbenchSketchDocumentPort, syncSketchSessionFromDag } from '../../workbench/workbenchSketchDocumentPort'
import { makePlaneFrameGroup, createWorkbenchSketcherHost } from '../../workbench/workbenchSketcherHost'
import { findModelBodyGeometryRow } from '../camModelLink'
import { takePlaneTarget } from '../planeTarget'
import type { WorkbenchScope16 } from '../scope'
import { type PackageSketchEntry, isFinitePlaneFrame, DEFAULT_SKETCH_SIZE_HINT_MM, sketchGridSizeMm, sweepPathText, bodyColorFromHex, bodyColorToHex, isUnresolvedPlaneStatus } from '../workbenchBasics'
import { useCallback, useRef, useEffect } from 'react'

export function usePackageSketch(scope: Pick<WorkbenchScope16, 'appearanceStoreRef' | 'bindSketchSessionDeps' | 'bodies' | 'bridgeSessionRef' | 'cancelBasePlanePick' | 'canvasRef' | 'dag' | 'dagVersion' | 'drawSketchOutline' | 'embedded' | 'finishChamferInteraction' | 'finishFilletInteraction' | 'finishResizeHoleInteraction' | 'fullResync' | 'gridSpacing' | 'gridSpacingRef' | 'history' | 'modelItemId' | 'nextPlaneSketchId' | 'notify' | 'overlayRootRef' | 'packageSketchEntrySnapshotRef' | 'recomputeSketchProfile' | 'removeSketchOutline' | 'runtimeRef' | 'scheduler' | 'selectedFacePickRef' | 'setDagVersion' | 'setDialog' | 'setDressUpPickMode' | 'setNPickArmed' | 'setPlanePickStatus' | 'setPushPullMode' | 'setPushPullRefusal' | 'setSelectedId' | 'setSketchMode' | 'sketchFrameRef' | 'sketchMode' | 'sketchSizeHintRef' | 'sketcherRef' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchText'>) {
  const {
    appearanceStoreRef, bindSketchSessionDeps, bodies, bridgeSessionRef, cancelBasePlanePick, canvasRef, dag,
    dagVersion, drawSketchOutline, embedded, finishChamferInteraction, finishFilletInteraction, finishResizeHoleInteraction,
    fullResync, gridSpacing, gridSpacingRef, history, modelItemId, nextPlaneSketchId, notify, overlayRootRef,
    packageSketchEntrySnapshotRef, recomputeSketchProfile, removeSketchOutline, runtimeRef, scheduler,
    selectedFacePickRef, setDagVersion, setDialog, setDressUpPickMode, setNPickArmed, setPlanePickStatus,
    setPushPullMode, setPushPullRefusal, setSelectedId, setSketchMode, sketchFrameRef, sketchMode,
    sketchSizeHintRef, sketcherRef, touchedFutureRef, touchedPastRef, workbenchText
  } = scope
  const showGrid = useCamStore(s => s.viewer.showGrid)
  /** P1-84: the sketch the operator last finished (Extrude and Revolve start on it). */
  const lastFinishedSketchIdRef = useRef<string | null>(null)
  /**
   * THE ENTRY -- the single function that opens a package sketch session. Every way into a sketch in
   * this page funnels through it:
   *
   *   'New sketch' -> pick XY/XZ/YZ or a face, then `create` on the corresponding plane node,
   *                   blank by default.
   *   'Edit' on a selected sketch      `reopen` on the node that already exists.
   *
   * Returns false (having opened nothing) when the page is not mounted enough to host a session,
   * when one is already live, or when the caller's plane has no usable frame. Never throws, never
   * half-opens: the caller's own refusal message is the honest thing to show. The `create` branch
   * inserts the node BEFORE the frame check cannot fail (isFinitePlaneFrame runs first), so a
   * refused entry never leaves an orphan sketch node behind.
   */
  const beginPackageSketch = useCallback(
    (entry: PackageSketchEntry): boolean => {
      const runtime = runtimeRef.current
      const canvas = canvasRef.current
      const container = canvas?.parentElement ?? null
      if (runtime === null || canvas === null || container === null) return false
      if (sketcherRef.current !== null) return false // a session is already live
      const { frame } = entry
      // Charter item 3: a plane whose frame carries a NaN (a degenerate face normal) would place
      // every sketch coordinate at NaN, and `NaN > tol` is false in BOTH directions, so nothing
      // downstream would ever complain. Refuse here, at the accept point.
      if (!isFinitePlaneFrame(frame)) return false
      // A picked plane goes to whoever armed the pick for it (Insert > Image), not to a new sketch.
      if (entry.mode === 'create') {
        const taken = takePlaneTarget({ planeNodeId: entry.planeNodeId, frame, datumInput: entry.datumInput })
        if (taken !== undefined) return taken
      }

      // One editor at a time (knob walk 11-02): a feature's edit or create (its card, its pick and
      // its command strip) closes as the sketch opens, as it does when the workspace is left (spec
      // 3.2 steps 1-2). Both are pre-commit, so nothing applied is lost. sketchMode is left alone:
      // a plane or face pick is how this entry was reached, and the session sets it below.
      setPushPullMode({ kind: 'none' })
      setPushPullRefusal(null)
      finishFilletInteraction()
      finishChamferInteraction()
      setDressUpPickMode({ kind: 'none' })
      finishResizeHoleInteraction()
      setNPickArmed(false)
      setDialog({ kind: 'none' })

      const historyCheckpoint = history.checkpoint()
      let nodeId: string
      if (entry.mode === 'create') {
        nodeId = sketch3dNodeId(entry.rawSketchId)
        const sketch: CamSketch = {
          ...createBlankSketch(entry.layerId),
          entities: entry.seed?.entities ?? [],
          constraints: entry.seed?.constraints ?? [],
        }
        // The sketch structurally CONSUMES its plane (the SKC-5 shape): that edge is what makes
        // RegenScheduler.downstreamClosure re-run the sketch if the plane ever moves, and it is the
        // whole reason the base planes are real DAG nodes rather than synthetic tree rows.
        //
        // The payload is a CAM `Sketch`, NOT a Sketch3dDocument. Nothing round-trips between them --
        // CAM's model is the superset and there is no reverse converter (SKC-15's data-loss trap).
        // The regen executor skips a 'sketch' node with no `document`, exactly as it does for the
        // rectangle dialog's nodes, so this needs zero regen changes.
        // WO SKETCH-PLANE-INWORKSPACE (contextual-feedback rule): a base-plane sketch carries its
        // plane in its NAME, so the feature-tree row / properties readout state which plane it was
        // started on after creation (featureLabel reads payload.name). Face sketches keep the default
        // SKn identity -- their plane is a face datum, not one of the three named base planes.
        const basePlaneKind = BASE_PLANE_BY_NODE_ID[entry.planeNodeId]
        const input = {
          id: nodeId,
          kind: 'sketch' as const,
          consumes: [entry.planeNodeId],
          refs: [],
          payload: {
            sketch,
            planeNodeId: entry.planeNodeId,
            externalRefs: entry.externalRefs ?? [],
            dimensionDiagnostics: [],
            ...(basePlaneKind !== undefined ? { name: workbenchText('SolidsWorkbenchPage.sketchOn', { value1: String(BASE_PLANE_LABELS[basePlaneKind]) }) } : {}),
          },
        }
        // See `PackageSketchEntry.undoable` for why these two entries differ.
        if (entry.undoable && entry.datumInput !== undefined) {
          // WO UI-16 (Q-14): a fresh sketch-on-face entry -- bundle the datum's own insert with the
          // sketch's into ONE CompositeCommand, so Ctrl+Z removes both together (datum-first do()
          // order, matching handleCanvasClick's own "datum exists before sketch consumes it" order;
          // CompositeCommand's reverse-order undo() then removes the sketch before the datum it
          // depended on, never leaving a dangling consumes edge mid-undo).
          const datumInput = entry.datumInput
          history.execute(new CompositeCommand([createFeatureCommand(dag, datumInput), createFeatureCommand(dag, input)], 'sketchOnFace'))
          // WO UI-16 (Q-14 bugfix): InsertNodeCommand.do() replays `datumInput` VERBATIM -- it has no
          // lastGoodFrame (that field is only ever written by a REGEN pass, datumPlane.ts's own
          // makeDatumPlaneExecutor, and no regen pass runs between this insert and the sketch session
          // opening a few lines below). Without this, the freshly (re)created datum node would sit
          // healthy (no degraded ref) but with NO resolved frame at all -- caught by a Hole-dialog snap
          // test reading it immediately after Finish. Write the ALREADY-KNOWN-GOOD `entry.frame`
          // directly (the SAME frame handleCanvasClick resolved for this exact sketch) -- honest
          // because it IS the frame this pick resolved, not a guess, and
          // matches every other regen-derived write in this codebase (always a direct setPayload,
          // never a Command -- see datumPlane.ts's own header comment). A later Undo+Redo of this
          // composite re-derives the frame fresh via fullResync's own regen pass (handleRedo marks
          // this datum dirty), so this direct write only needs to cover the FIRST creation.
          const datumNode = dag.getNode(datumInput.id)
          if (datumNode !== undefined) dag.setPayload(datumInput.id, { ...datumNode.payload, lastGoodFrame: entry.frame })
          touchedPastRef.current.push([datumInput.id, nodeId])
          touchedFutureRef.current = []
        } else if (entry.undoable) {
          history.execute(createFeatureCommand(dag, input))
          // WO SKC-15C-R1 (B2): the create Command entered `history`; record its node in the parallel
          // touched-id stack (and clear the redo tail) so Undo of this create resyncs like any other
          // command. The `else dag.insertNode(input)` branch is DELIBERATELY not recorded: it bypasses
          // `history` entirely (a genesis-style non-undoable insert), so it has no undo entry to mirror.
          touchedPastRef.current.push([nodeId])
          touchedFutureRef.current = []
        } else {
          dag.insertNode(input)
        }
      } else {
        nodeId = entry.sketchNodeId
      }

      const node = dag.getNode(nodeId)
      const rawSketch = node?.payload.sketch as CamSketch | undefined
      if (rawSketch === undefined) return false

      // WO SKC-78 fix: deps must be bound BEFORE the re-solve below (`resolveOpenSketch` reads the
      // wrapper/notice sink through `sketchSessionStore.getDeps()`, same as every other
      // document-port member) -- moved ahead of its old spot (now just below) for that reason.
      bindSketchSessionDeps()

      // WO SKC-78: force a real solve on every open, the same guarantee CAM's `setActiveSketch`
      // (src/store/index.ts:8907, "Every document OPEN gets a real solve") already makes -- without
      // it, this host seeded the status chip straight from whatever `solveStatus` the document was
      // last PERSISTED with, so a file saved mid-bug (SKC-77's after-capture: Operator's saved SK1 read
      // a stale "8 DoF" on mere open) kept showing the wrong count until the user's first edit
      // happened to trigger a solve. Gated on user content -- the same predicate CAM's own gate and
      // this function's `armTool` call below already use -- so a genuinely blank sketch (a fresh
      // base-plane/face entry) pays no pointless solve dispatch. `resolveOpenSketch` runs the same
      // inject -> solve -> strip round trip every live edit runs (`workbenchSketchDocumentPort.ts`'s
      // own `commitSketch`) -- solving the raw payload directly, unijected, would mis-map any
      // origin/axis-referencing dimension the sketch depends on.
      //
      // DELIBERATELY DISPLAY-ONLY: `openSketch` feeds the live session (the chip, the painted
      // geometry, every edit's own starting point below) but is NEVER written back to the dag here.
      // `SolidsWorkbenchPage.sketchOnFaceDegrade.test.tsx`'s "archive-loaded CAM legacy refs reopen
      // byte-for-byte" case pins the opposite guarantee on purpose (WO SKC-5): reopening -- and
      // closing UNTOUCHED -- a saved sketch is not a migration/reprojection trigger, and must leave
      // `payload.sketch` byte-for-byte identical. A quiet payload rewrite here (tried, then reverted
      // when that test caught it) would silently violate that contract for any legacy document whose
      // frozen geometry no longer matches what a fresh solve would produce. The moment the user makes
      // a REAL edit, the normal `commitSketch` path persists the (already-corrected) status same as
      // always -- this fix only ever changes what is SHOWN, never what is saved, until an edit says
      // otherwise.
      const openSketch = sketchHasUserContent(rawSketch) ? resolveOpenSketch(rawSketch, frame) : rawSketch

      packageSketchEntrySnapshotRef.current = {
        nodeId,
        created: entry.mode === 'create',
        originalSketch: structuredClone(rawSketch),
        history: historyCheckpoint,
        datumNodeId: entry.mode === 'create' ? entry.datumInput?.id : undefined,
      }

      sketchFrameRef.current = frame
      sketchSizeHintRef.current = entry.sizeHintMm ?? DEFAULT_SKETCH_SIZE_HINT_MM
      // The pose is saved by `sketcher.enter()` via `host.saveCameraPose()`, and restored by
      // `sketcher.exit()` via `host.restoreCameraPose()`. The page keeps no copy: a second copy is
      // a second owner, and the two disagreed.

      const overlayRoot = makePlaneFrameGroup(frame)
      overlayRootRef.current = overlayRoot
      const host = createWorkbenchSketcherHost({
        canvas, container, runtime, overlayRoot,
        getFrame: () => sketchFrameRef.current,
        getSizeHint: () => sketchSizeHintRef.current,
      })
      const sketcher = new Sketcher(host)
      sketcherRef.current = sketcher

      // The package's own menu anchor; the page renders no sketch DOM of its own.
      sketcher.setMenuPort(sketcherMenuPort)
      sketcher.setDocumentPort(workbenchSketchDocumentPort)
      sketcher.setUndoSink({ beginGesture: () => { workbenchSketchDocumentPort.beginStep() } })
      sketchSessionStore.setSurface(createWorkbenchOverlaySurface({
        canvas, container, runtime,
        getFrame: () => sketchFrameRef.current,
        getLastCursor: () => sketcherRef.current?.getLastCursor() ?? null,
      }))

      sketchSessionStore.begin(nodeId, frame, openSketch)
      sketcher.enter() // saves the pose, frames normal-to-plane, attaches the package's listeners
      // WO SKC-17 (BK-123(2)): the view arg carries glyph visibility (a persisted preference; see
      // getViewState()) into this FRESH Sketcher/layer -- a new instance always starts at the
      // package's own EMPTY_VIEW default otherwise, forgetting a prior Hide.
      //
      // SKETCH-AXES-PARITY: the FIRST paint must feed the INJECTED session document
      // (sketchSessionStore.begin() set `sketch: injectWorkbenchOrigin(openSketch, frame)`), NOT the
      // raw `openSketch`. The shared SketchLayer paints the origin + X/Y axis lines from the entities
      // IN the sketch it is handed (sketchLayer.ts); it only re-synthesizes the origin POINT from
      // view.originAnchorEntity, never the axis LINES. Feeding the raw sketch here dropped both axes
      // at entry (the origin was masked by that synthetic-point rescue), so the Model workspace showed
      // no X/Y axes while CAM did -- CAM feeds its store-injected activeSketch (Viewport.tsx). This
      // matches the three other workbench updateSketch call sites, which already read the session sketch.
      sketcher.updateSketch(sketchSessionStore.getState().sketch, sketchSessionStore.getViewState())

      // WO UI-17 (criterion 4, the live-feedback root cause): while the session
      // is live, the MOUNT drives frames -- the exact contract CAM already
      // fulfills (CNCViewport.startRenderLoop calls sketcher.onFrame(worldPer
      // Pixel, wPx, hPx) then renders, every frame). Without this, the package's
      // overlay painter mutates the scene on every pointermove but the frame is
      // never drawn (Operator's symptom: DOM chrome updates, no geometry preview).
      // onFrame also does the housekeeping the mount owes per frame: screen-
      // constant line widths and stale-feedback clearing. Stopped at session
      // end -- the on-demand model stays for all non-sketch use.
      runtime.startSketchFrameDrive(() => {
        const sk = sketcherRef.current
        if (sk === null) return
        const dpr = runtime.getPixelRatio?.() ?? rendererDpr()
        const w = (canvas.clientWidth || 1) * dpr
        const h = (canvas.clientHeight || 1) * dpr
        sk.onFrame(host.worldPerPixel(), w, h)
      })
      // WO UI-17 (criterion 8): the sketch-plane grid, oriented by this
      // session's plane frame, shared gridSpacing notion, removed at end.
      runtime.setSketchGrid(useCamStore.getState().viewer.showGrid ? frame : null, gridSpacingRef.current, sketchGridSizeMm(entry.sizeHintMm))
      // WO UI-17 (Q-15, Operator-answered): right-DRAG orbits inside the session on
      // the liencnc-default preset only (right-CLICK below the package's drag
      // threshold still opens the sketch context menu).
      runtime.setSketchRightDragOrbit(true)
      // An EMPTY sketch with no armed tool is a dead canvas, so every fresh blank sketch arms LINE.
      // A sketch that already has geometry -- including a re-entry or a legacy saved face sketch --
      // arms SELECT, so the user's first click picks what is there rather than drawing over it.
      // WO SKC-49-R2: routed through the shared entities-OR-dimensions-OR-constraints predicate
      // (same rule as bakeActiveSketch's empty guard) -- raw entities.length alone under-counts a
      // dimension-only re-entry (e.g. a lone axis-referencing dim, zero entities) as blank.
      sketcherTools.armTool(sketchHasUserContent(openSketch) ? 'select' : 'line')

      // The finished-sketch outline this page painted would double up with the package's own live
      // layer for the whole session.
      removeSketchOutline(nodeId)

      setSelectedId(nodeId)
      setSketchMode({ kind: 'package', sketchNodeId: nodeId, planeNodeId: entry.planeNodeId })
      // Reopening is view state: publishing a document version would autosave
      // an untouched sketch and change the project's checkpoint revision.
      if (entry.mode === 'create') setDagVersion((v) => v + 1)
      runtime.requestRender()
      return true
    },
    [dag, history, bindSketchSessionDeps, removeSketchOutline, setPushPullMode, setPushPullRefusal, finishFilletInteraction,
      finishChamferInteraction, setDressUpPickMode, finishResizeHoleInteraction, setNPickArmed, setDialog],
  )

  /**
   * Finish a package sketch: write the validated `ProfileRegion` (or surface its NAMED refusal), tear
   * the session down, restore the camera.
   *
   * THE ACCEPT POINT (WO SKC-15B item 3). `extractSketchProfile` validates finite coordinates,
   * refuses unsupported entity kinds and degenerate/open loops BY NAME, and never lets a NaN reach
   * the kernel. A refusal is REPORTED and the sketch still saves -- the feature dialog then says "no
   * profile", which is the honest state, not a silent empty extrude.
   */
  const finishPackageSketch = useCallback(async (): Promise<void> => {
    if (sketchMode.kind !== 'package') return
    const runtime = runtimeRef.current
    const nodeId = sketchMode.sketchNodeId
    // B-03: a text still being typed is kept (Finish is a click-away, and the card's button takes
    // focus without the input committing it).
    if (sketchSessionStore.getState().textEditId !== null) workbenchSketchDocumentPort.commitTextEdit()
    // The document is read from the DAG, not from the session store: the port writes every commit
    // straight through to `payload.sketch`, so the DAG is already the authority by the time Finish
    // runs, and reading the store here would be a second source for the same bytes.

    // Tear down FIRST, so an exception below can never strand a live session with a dead sketcher.
    const sketcher = sketcherRef.current
    sketcherRef.current = null
    // WO UI-17: the session's frame drive, plane grid and right-drag-orbit
    // override end WITH the session -- the at-rest workbench must not keep a
    // rAF loop running (criterion 4's own boundary), show a sketch grid
    // (criterion 8), or keep the Q-15 remap outside a session.
    runtime?.stopSketchFrameDrive()
    runtime?.setSketchGrid(null)
    runtime?.setSketchRightDragOrbit(false)
    sketcher?.exit()
    sketcher?.setDocumentPort(null) // closes the menu anchor (a document switch, by definition)
    sketcher?.dispose()
    if (overlayRootRef.current !== null && runtime !== null) runtime.removeObject(overlayRootRef.current)
    overlayRootRef.current = null
    sketchSessionStore.setSurface(null)
    sketchSessionStore.end()
    packageSketchEntrySnapshotRef.current = null
    setSketchMode({ kind: 'none' })

    // THE ACCEPT POINT, delegated to the one writer. `recomputeSketchProfile` validates finite
    // coordinates, refuses unsupported entity kinds and degenerate/open loops BY NAME, deletes any
    // stale profile on a refusal, and never lets a NaN reach the kernel.
    //
    // Never silent: the sketch is KEPT (its entities are already in the payload); it simply has no
    // consumable profile, and the user is told which refusal fired and why. Regen reports the same
    // refusal as a warning DIAGNOSTIC on the node; the console line here is the one the user reads
    // at the moment they pressed Finish.
    const finishDiags = await recomputeSketchProfile(nodeId)
    for (const diag of finishDiags) {
      notify('warning', workbenchText('SolidsWorkbenchPage.sketchSavedWithoutAProfile', { value1: String(diag.params?.refusal ?? diag.code), value2: String(diag.params?.message ?? diag.params?.reason ?? '') }))
    }
    // WO-3230: an open path sketch is saved as what it is -- a path Sweep can follow, with no profile.
    const finished = dag.getNode(nodeId)
    if (finishDiags.length === 0 && finished !== undefined && finished.payload.regions === undefined &&
        sweepPathCandidatesForSketch(nodeId, (id) => dag.getNode(id)).candidates.length > 0) {
      notify('info', sweepPathText('savedAsPath'))
    }

    // NO camera restore here. `sketcher.exit()` above already restored the pose, through the ONE
    // owner of that decision: `workbenchSketcherHost.restoreCameraPose`, which honours
    // `hasUserOrbited()`. This function used to hold a SECOND, conditional restore over its own
    // `savedCameraPoseRef` copy of the pose -- and because the package's restore ran first and
    // unconditionally, the page's condition never got to decide anything. See the host for the
    // defect that hid behind those two owners.
    await fullResync([nodeId])
    // P1-84: the next Extrude or Revolve starts on the sketch just finished, not the first one.
    lastFinishedSketchIdRef.current = nodeId
  }, [sketchMode, dag, fullResync, recomputeSketchProfile, notify])

  /** Cancel a package sketch without baking. Reopened sketches restore their
   * entry document directly; a fresh sketch removes its single entry command
   * once, rather than replaying an arbitrary number of undo steps. */
  const cancelPackageSketch = useCallback(async (): Promise<void> => {
    if (sketchMode.kind !== 'package') return
    const runtime = runtimeRef.current
    const snapshot = packageSketchEntrySnapshotRef.current
    const originalNode = snapshot ? dag.getNode(snapshot.nodeId) : undefined
    const unchanged = snapshot !== null && !snapshot.created && originalNode !== undefined
      && stableStringify(originalNode.payload.sketch) === stableStringify(snapshot.originalSketch)
      && history.checkpoint().past.length === snapshot.history.past.length

    const sketcher = sketcherRef.current
    sketcherRef.current = null
    runtime?.stopSketchFrameDrive()
    runtime?.setSketchGrid(null)
    runtime?.setSketchRightDragOrbit(false)
    sketcher?.exit()
    sketcher?.setDocumentPort(null)
    sketcher?.dispose()
    if (overlayRootRef.current !== null && runtime !== null) runtime.removeObject(overlayRootRef.current)
    overlayRootRef.current = null
    sketchSessionStore.setSurface(null)
    sketchSessionStore.end()
    packageSketchEntrySnapshotRef.current = null
    sketcherTools.resetForDocumentSwitch()
    bridgeSessionRef.current?.selection.clearSelection()
    selectedFacePickRef.current = null
    setSelectedId(null)
    setSketchMode({ kind: 'none' })

    if (snapshot?.created) {
      // The entry node (and its face datum, if any) is removed directly, then
      // the pre-entry command stacks are restored as one checkpoint. This
      // avoids replaying the sketch's many edit steps as repeated Undo.
      if (dag.has(snapshot.nodeId)) dag.removeNode(snapshot.nodeId)
      if (snapshot.datumNodeId !== undefined && dag.has(snapshot.datumNodeId)) dag.removeNode(snapshot.datumNodeId)
    } else if (!unchanged && snapshot !== null && dag.has(snapshot.nodeId)) {
      const node = dag.getNode(snapshot.nodeId)!
      dag.setPayload(snapshot.nodeId, { ...node.payload, sketch: snapshot.originalSketch })
      scheduler.markDirty(snapshot.nodeId)
    }
    if (snapshot !== null) {
      // Pictures are independent Model items. Keep their already-applied transactions when
      // discarding sketch gestures, including insert, opacity/name, eye and delete commands.
      const current = history.checkpoint()
      const retained = current.past.slice(snapshot.history.past.length).flatMap((command, index) =>
        isReferenceImageCommand(command) ? [{ command, touched: touchedPastRef.current[snapshot.history.past.length + index] ?? [] }] : [])
      history.restoreCheckpoint({ past: [...snapshot.history.past, ...retained.map((entry) => entry.command)], future: retained.length ? [] : snapshot.history.future })
      touchedPastRef.current = [...touchedPastRef.current.slice(0, snapshot.history.past.length), ...retained.map((entry) => entry.touched)]
      touchedFutureRef.current = retained.length ? [] : touchedFutureRef.current.slice(0, snapshot.history.future.length)
    }

    if (unchanged) {
      // Only the editor's outline was hidden on entry. Restore its paint without
      // regenerating or dirtying a document that Cancel did not change.
      if (!originalNode!.hidden) drawSketchOutline(originalNode!)
      runtime?.requestRender()
    } else {
      await fullResync([])
    }
  }, [sketchMode, dag, history, scheduler, fullResync, drawSketchOutline])

  /** WO SKC-78: which package-sketch node this "undo/redo resync" effect below has already resynced
   *  for. `beginPackageSketch` changes `sketchMode` on OPEN (and `dagVersion` on creation, not just undo/
   *  redo), and that effect's dependency array cannot otherwise tell the two apart -- without this
   *  guard, its `syncSketchSessionFromDag()` re-read the dag's UNCORRECTED persisted payload on
   *  every open, one React commit after `beginPackageSketch` had already seeded the session with the
   *  freshly-solved (SKC-78-corrected) document, silently throwing the correction away before the
   *  chip ever painted it. */
  const undoRedoResyncedNodeRef = useRef<string | null>(null)

  /** Undo/redo write the dag through CommandHistory, bypassing the port's store mirror. Without this
   *  the viewport would keep painting the pre-undo geometry. */
  useEffect(() => {
    if (sketchMode.kind !== 'package') { undoRedoResyncedNodeRef.current = null; return }
    if (undoRedoResyncedNodeRef.current !== sketchMode.sketchNodeId) {
      // First observation of THIS session (a fresh open/reopen, not a resync): `beginPackageSketch`
      // already seeded `sketchSessionStore` with the authoritative document synchronously, before
      // this effect could ever run -- resyncing from the dag here would overwrite it with whatever
      // is still persisted (SKC-78: not necessarily the same bytes on purpose, see that call site).
      // Every LATER dagVersion bump while this same node stays open (a real undo/redo) still resyncs
      // below, unchanged.
      undoRedoResyncedNodeRef.current = sketchMode.sketchNodeId
      return
    }
    syncSketchSessionFromDag()
    // WO SKC-17 (BK-123(2)): carry the view state through the undo/redo resync too, so an Undo/Redo
    // repaint never drops back to the package's default (glyphs-always-on) view.
    sketcherRef.current?.updateSketch(sketchSessionStore.getState().sketch, sketchSessionStore.getViewState())
  }, [sketchMode, dagVersion])

  /** Selection is view state, not a document mutation. The package writes click/marquee selection
   *  synchronously through workbenchSketchDocumentPort into sketchSessionStore, so mirror only that
   *  slice into the live layer and request a frame. Do not route this through onDocumentChanged:
   *  that path dirties the sketch node and schedules a full regen for a paint-only change. */
  useEffect(() => {
    if (sketchMode.kind !== 'package') return
    let priorSelectedIds = sketchSessionStore.getState().selectedIds
    return sketchSessionStore.subscribe(() => {
      const state = sketchSessionStore.getState()
      if (state.selectedIds === priorSelectedIds) return
      priorSelectedIds = state.selectedIds
      if (!state.active) return
      sketcherRef.current?.updateSketch(state.sketch, sketchSessionStore.getViewState())
      runtimeRef.current?.requestRender()
    })
  }, [sketchMode])

  // WO-270: the effect that used to sit here re-ran SketchLayer.refreshGlow()
  // whenever the Settings > Display glow selector changed, so an OPEN sketch
  // session repainted its already-built entities. That switch no longer
  // exists: SKETCH_COLORS.selected/hover resolve one frozen pair, which the
  // session's own build already applied, so a refresh could not produce a
  // different colour than the one on screen. Deleted rather than left running
  // on a dependency that can never change.

  /** Last-resort teardown: a page unmount mid-session must not leak the session's listeners, its
   *  scene group, or the module-level port bindings (charter item 5, the cleanup tail).
   *  WO UI-17: the frame drive / grid / Q-15 remap join the same tail -- runtime.dispose() would
   *  also stop them, but the boot effect's cleanup order is not this effect's to assume. */
  useEffect(() => () => {
    runtimeRef.current?.stopSketchFrameDrive()
    runtimeRef.current?.setSketchGrid(null)
    runtimeRef.current?.setSketchRightDragOrbit(false)
    sketcherRef.current?.exit()
    sketcherRef.current?.setDocumentPort(null)
    sketcherRef.current?.dispose()
    sketcherRef.current = null
    sketchSessionStore.setSurface(null)
    sketchSessionStore.end()
    sketchSessionStore.bindDeps(null)
  }, [])

  // WO UI-17 (criterion 8): a grid-spacing settings change DURING a live
  // session re-derives the grid in place (same frame, new divisions) -- the
  // shared notion is live, not sampled once at entry.
  useEffect(() => {
    if (sketchMode.kind !== 'package') return
    runtimeRef.current?.setSketchGrid(showGrid ? sketchFrameRef.current : null, gridSpacing, sketchGridSizeMm(sketchSizeHintRef.current))
  }, [gridSpacing, sketchMode.kind, showGrid])

  // ---- WO INT-13B: the Part host's workspace suspend/resume region ----------
  //
  // Spec 3.2 (D3): when the operator leaves this workspace it QUIESCES -- it does
  // not unmount, bake, clear selection, reset the camera, or exit an open sketch.
  // Retention (D1) is what makes re-entry instant and lossless; suspension is
  // only about the work a hidden workspace has no business still doing.
  //
  // DISCLOSED DEVIATION from spec 3.2's letter ("setWorkspace invokes
  // onWorkspaceSuspend() on the outgoing host, then onWorkspaceResume() on the
  // incoming one, synchronously"): src/store/index.ts is NOT in this WO's
  // ownership manifest, so setWorkspace cannot be the invoker. Each host instead
  // self-drives off the `workspace` value setWorkspace writes. The observable
  // contract is identical; only the call site moves. What is genuinely given up
  // is the guaranteed suspend-before-resume ORDER across the two hosts (React
  // runs a child's effects before its parent's, so on cam->part the Part resume
  // effect here runs before App's CAM suspend effect). That is safe BY
  // CONSTRUCTION for this stage, not by luck: after step 3 (keyboard ownership)
  // was carved out to INT-13C, the two hosts' suspend/resume paths share no
  // contended resource at all -- D1.3 gave each cube its own camera prop, so even
  // the __cncViewport slot they used to race for is gone. The one ordering-
  // sensitive quantity left is the WebGL context count, and a brief 2-cube
  // overlap is exactly the "4 peak / 3 steady" D1.1 budget the B1 gate asserts.
  // INT-13C, which re-scopes keyboard ownership, is where a real arbiter (and
  // with it a real ordering guarantee) becomes load-bearing.
  const workspace = useCamStore((s) => s.workspace)
  // `embedded` is the honest test for "this page is a workspace inside App".
  // The standalone ?lab3d=1&workbench=1 route mounts this page with no App and no
  // workspace axis, where `workspace` sits at its 'cam' default forever -- reading
  // the store alone would suspend that route permanently, on boot, and render a
  // dead page. Gate on the prop that actually means co-mounted.
  const suspended = embedded && workspace !== 'part'

  // ImportedGeometry.color is the durable whole-body appearance authority
  // shared with CAM. Read it imperatively on each body refresh and whenever
  // the retained Model host becomes active again. This deliberately avoids a
  // project.geometry subscription: that large slice changes mid-regen and
  // previously caused unrelated workbench lifecycle races.
  useEffect(() => {
    if (suspended) return
    const geometry = useCamStore.getState().project.geometry
    const appearanceStore = appearanceStoreRef.current
    for (const body of bodies) {
      const row = findModelBodyGeometryRow(geometry, body.bodyId, modelItemId)
      if (row === undefined) continue
      const persisted = bodyColorFromHex(row.color)
      const projected = appearanceStore.bodyColor(body.bodyId)
      if (persisted === undefined) {
        if (projected !== undefined) appearanceStore.clearBodyColor(body.bodyId)
      } else if (projected === undefined || bodyColorToHex(projected) !== bodyColorToHex(persisted)) {
        appearanceStore.setBodyColor(body.bodyId, persisted)
      }
    }
  }, [bodies, modelItemId, suspended])

  /** The capture-phase Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z listener this host currently owns,
   *  or null when it owns none. The listener FUNCTION is the ownership token: `release`
   *  can only remove the exact object `acquire` added, and a null slot is the honest
   *  representation of "this host owns no keyboard right now" (spec D5.2: a suspended
   *  host has NO listener, not a listener that checks a flag). */
  const keyOwnershipRef = useRef<((e: KeyboardEvent) => void) | null>(null)

  /** Spec 3.2 step 3 (release keyboard ownership) -- INT-13C (D5.2/D5.3) FILLS THIS IN.
   *
   *  INT-13B built this hook as "a named seam to wire into" and left it a documented
   *  no-op, because the re-scope is only safe shipped together with its companion guard
   *  (TopToolbar's `workspace === 'cam'`, D5.3 rule 3) -- either half alone reproduces the
   *  mirror defect. Both halves are now in the tree, so the seam does real work: it is the
   *  step that makes the claim predicate ACTIVE rather than MOUNTED.
   *
   *  Removing the listener -- rather than teaching it to early-return on a flag -- is the
   *  whole point (spec D5.2, charter rule 5: "a listener that early-returns is still a
   *  listener, and it will be the thing a future reader forgets"). It is also what makes
   *  AC2 observable: with the Part workspace suspended, a constructed Ctrl+Z dispatch finds
   *  nothing of this host's on window at all.
   *
   *  Idempotent, so it is safe on both paths that reach it -- INT-13B's suspend sequence
   *  (step 3, in order, :3926) and the registration effect's own cleanup/unmount tail.
   *  Whichever runs first releases; the other no-ops. */
  const releaseKeyboardOwnership = useCallback((): void => {
    const listener = keyOwnershipRef.current
    if (listener === null) return
    window.removeEventListener('keydown', listener, true)
    keyOwnershipRef.current = null
  }, [])

  /** Spec 3.2 step 1: disarm the active tool.
   *
   *  Closed-domain derivation (charter rule 2 -- no hand list): the armed modes
   *  are exactly the five this page aggregates as `anyPickModeArmed` (:6117),
   *  which is the page's OWN enumeration of "a pick is armed", plus nothing else.
   *  Each is pre-commit by construction, so disarming loses no data -- an armed
   *  tool is a promise about what the NEXT click means, and that promise cannot
   *  survive a workspace switch.
   *
   *  The critical carve-out: sketchMode is overloaded. It carries the two ARMED
   *  pick states ('pick-base-plane', 'pick-face') AND the OPEN SESSION
   *  ('package'). Only the armed ones clear. Clearing 'package' here would exit
   *  the sketch -- precisely the data loss D3.2 forbids and B4 catches. */
  const disarmActiveTool = useCallback((): void => {
    cancelBasePlanePick()
    setSketchMode((mode) => (mode.kind === 'pick-face' ? { kind: 'none' } : mode))
    setPushPullMode({ kind: 'none' })
    setPushPullRefusal(null)
    finishFilletInteraction()
    finishChamferInteraction()
    setDressUpPickMode({ kind: 'none' })
    finishResizeHoleInteraction()
    setNPickArmed(false)
  }, [cancelBasePlanePick, finishChamferInteraction, finishFilletInteraction, finishResizeHoleInteraction])

  useEffect(() => {
    const runtime = runtimeRef.current
    if (suspended) {
      // onWorkspaceSuspend() -- quiesce, do not destroy (spec 3.2, in order).
      disarmActiveTool()                       // 1. armed tool + its hint bar
      setDialog({ kind: 'none' })              // 2. transient, pre-commit dialogs
      releaseKeyboardOwnership()               // 3. INT-13C: removes the Ctrl+Z owner
      sketcherRef.current?.suspend()           // 4. tool-overlay subscription only
      runtime?.suspendRender()                 // 5. render trigger + frame drive
      // 6. dispose the view cube's WebGL context -- done by NOT rendering
      //    <WorkbenchViewCube> below, which unmounts ViewCube and runs its own
      //    renderer.dispose() cleanup. Nothing imperative to do here.
      return
    }
    // onWorkspaceResume() -- the exact inverse, in reverse order. 6 (the cube)
    // remounts via the render branch; 3 (INT-13C) re-acquires the keyboard from its own
    // registration effect, which keys on the same `suspended` predicate this one does --
    // see acquireKeyboardOwnership. Not called here on purpose: acquire is idempotent, so
    // a call from here would be harmless, but it would make TWO places responsible for
    // registering one listener. The registration effect is the single owner; this
    // sequence's step 3 is its release half.
    runtime?.resumeRender()                    // 5.
    sketcherRef.current?.resume()              // 4.
    // 1 and 2 have no inverse ON PURPOSE: an armed tool and a pre-commit dialog
    // are discarded by suspend, not stashed. Restoring either would drop the
    // operator back into a mode they left, which is the "dialog reappearing over
    // a different workspace is incoherent" case spec 3.2 step 2 rules out (and
    // B3b asserts).
  }, [suspended, disarmActiveTool, setDialog, releaseKeyboardOwnership])

  /** Enter an EMPTY package sketch session on an existing plane node. Offset planes reuse their
   *  persisted identity and current resolved frame, so the sketch's consumes edge follows edits and
   *  replay. A degraded datum may retain a last-good display sheet; refuse that stale target by name
   *  rather than silently opening on the old frame or falling back to XY. */
  const beginPickedPlaneSketch = useCallback(
    (planeNodeId: string): void => {
      const planeKind = BASE_PLANE_BY_NODE_ID[planeNodeId]
      const planeNode = dag.getNode(planeNodeId)
      const offsetPlanePayload = planeNode !== undefined && isOffsetPlaneDatumPayload(planeNode.payload)
        ? planeNode.payload
        : undefined
      const planeStatus = scheduler.statusOf(planeNodeId)
      const frame = planeKind !== undefined
        ? basePlaneFrame(planeNodeId)
        : offsetPlanePayload !== undefined && planeNode?.degraded !== true && !isUnresolvedPlaneStatus(planeStatus)
          ? offsetPlanePayload.lastGoodFrame
          : undefined
      if (!isFinitePlaneFrame(frame)) {
        const label = offsetPlanePayload?.name ?? featureLabel(dag, planeNodeId)
        const message = workbenchText('SolidsWorkbenchPage.isUnresolvedAndCannotHostANewSketch', { label: String(label) })
        setPlanePickStatus(message)
        notify('warning', message)
        return
      }
      // Undoable: SKC-15B's behavior. Ctrl+Z immediately after 'New sketch' takes the sketch back
      // out, which is the intended persistence behavior and what `workbenchSketchMount.test.ts` pins.
      beginPackageSketch({
        mode: 'create', rawSketchId: nextPlaneSketchId(), planeNodeId, frame,
        layerId: planeKind === undefined ? `plane:${planeNodeId}` : `plane:${planeKind}`,
        undoable: true,
      })
    },
    [beginPackageSketch, dag, nextPlaneSketchId, notify, scheduler],
  )
  return {
    beginPackageSketch, finishPackageSketch, cancelPackageSketch, undoRedoResyncedNodeRef, workspace, lastFinishedSketchIdRef,
    suspended, keyOwnershipRef, releaseKeyboardOwnership, disarmActiveTool, beginPickedPlaneSketch,
  }
}
