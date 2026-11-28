// WO-3300 (UI M2 W2-7a): undo, redo, tree actions and the selection facts tools read.
// Moved verbatim from the Model workbench page (SolidsWorkbenchPage.tsx) by the scene runtime split.

import { SetSuppressedCommand, CompositeCommand, isGenesisNodeId, SetHiddenCommand, type RollbackMarker, SetRollbackMarkerCommand, ReorderNodeCommand, folderSuppressCommand, RemoveNodeCommand, RenameNodeCommand } from '../../../doc'
import { parseBodyTransformPayload } from '../../../doc/features/bodyTransform'
import { bodyCopiesCommand, parseBodyCopiesPayload } from '../../../doc/features/bodyCopies'
import { parseFeaturePatternPayload } from '../../../doc/features/featurePattern'
import { useFormStore } from '../../../form/formStore'
import { isTypingTarget } from '../../../lib/sketch/tools/shortcuts'
import { publishPartWorkspaceHistory } from '../../../lib/workspace/activeWorkspaceHistory'
import { isReferenceImagePayload } from '../../../referenceImage/referenceImage'
import { isOffsetPlaneDatumPayload, isAxisDatumPayload, isPointDatumPayload } from '../../../sketch3d'
import { useCamStore } from '../../../store'
import { closeModelEditor } from '../../../ui2/model/editorFirst'
import { drawingOwnsHistoryKeys } from '../drawing/drawingModePort'
import { featureLabel, bodyFeatureIds, liveBodyFeatureIds, lineageIdOf } from '../bodyLineage'
import { eligibleResizeHoleVerdicts } from '../dialogs/ResizeHoleDialog'
import { planFeatureDelete } from '../tree'
import type { AbandonableGeomClient } from './geometryBoot'
import { type TreeSketchPick, nextTreeSketchPickNonce } from './previewTypes'
import type { WorkbenchScope25, WorkbenchLate } from './scope'
import type { PackageSketchEntrySnapshot } from './workbenchBasics'
import { failedOnlyUpstream, regenDiagnosticsReason, nextFolderId, sketchIds } from './workbenchDiagnostics'
import { useCallback, useEffect, useRef, useMemo } from 'react'

/** The editor's selection after an Undo or Redo: kept while its feature is still in the tree,
 *  else nothing (undo audit #476, finding 6). */
export function selectionAfterHistoryStep(selectedId: string | null, dag: { has(id: string): boolean }): string | null {
  return selectedId !== null && !dag.has(selectedId) ? null : selectedId
}

/** P7-16: the history length an open sketch on a model plane or face undoes back to and no
 *  further: the length when it opened, plus the step that made a new sketch. Undo inside the sketch
 *  steps its own lines; at its start the model behind it stays as it is (removing the sketch under
 *  its open editor left the editor stuck on a sketch that was gone). */
export function sketchUndoFloor(entry: Pick<PackageSketchEntrySnapshot, 'created' | 'history'>): number {
  return entry.history.past.length + (entry.created ? 1 : 0)
}

export function useHistoryAndTree(scope: Pick<WorkbenchScope25, 'addConsoleEvent' | 'bodyHandlesRef' | 'bootOwnershipEpochRef' | 'chamferAdoptionPendingRef' | 'clientRef' | 'collapsedFoldersRef' | 'dag' | 'describeHistoryStep' | 'dialog' | 'disposeFeatureBody' | 'dressUpPickMode' | 'featureAdoptionPending' | 'folders' | 'form' | 'fullResync' | 'handleParamChanged' | 'history' | 'kernelCancelEpochRef' | 'kernelRestartRef' | 'keyOwnershipRef' | 'lastFinishedSketchIdRef' | 'nPickArmed' | 'notify' | 'packageSketchEntrySnapshotRef' | 'pendingImportCacheEvictionRef' | 'pushPullMode' | 'reattachTargetDatumId' | 'releaseKeyboardOwnership' | 'reportHistoryStep' | 'resizeHoleAdoptionPendingRef' | 'resizeHoleRecognitionFailuresRef' | 'resizeHoleVerdictsRef' | 'resizeHoleVerdictsTick' | 'scheduler' | 'selectedId' | 'session' | 'setFoldersVersion' | 'setSelectedId' | 'shellAdoptionPendingRef' | 'sketchMode' | 'suspended' | 'touchedFutureRef' | 'touchedPastRef' | 'workbenchText'>, late: WorkbenchLate) {
  const {
    addConsoleEvent, bodyHandlesRef, bootOwnershipEpochRef, chamferAdoptionPendingRef, clientRef,
    collapsedFoldersRef, dag, describeHistoryStep, dialog, disposeFeatureBody, dressUpPickMode,
    featureAdoptionPending, folders, form, fullResync, handleParamChanged, history, kernelCancelEpochRef,
    kernelRestartRef, keyOwnershipRef, lastFinishedSketchIdRef, nPickArmed, notify, packageSketchEntrySnapshotRef, pendingImportCacheEvictionRef, pushPullMode,
    reattachTargetDatumId, releaseKeyboardOwnership, reportHistoryStep, resizeHoleAdoptionPendingRef,
    resizeHoleRecognitionFailuresRef, resizeHoleVerdictsRef, resizeHoleVerdictsTick, scheduler, selectedId,
    session, setFoldersVersion, setSelectedId, shellAdoptionPendingRef, sketchMode, suspended,
    touchedFutureRef, touchedPastRef, workbenchText
  } = scope
  const handleUndo = useCallback(async (): Promise<void> => {
    if (useFormStore.getState().active) return void useFormStore.getState().undo()
    // P7-16 (ui2/shell/editorFirst): Undo with a feature card or its pick open closes it, as Esc
    // does, and undoes nothing behind it; the next Undo undoes the last change
    if (closeModelEditor()) return
    // an open sketch undoes its own lines, never past its start into the model behind it
    const sketchEntry = sketchMode.kind === 'package' ? packageSketchEntrySnapshotRef.current : null
    if (sketchEntry !== null && history.size() <= sketchUndoFloor(sketchEntry)) return
    if (chamferAdoptionPendingRef.current || shellAdoptionPendingRef.current || resizeHoleAdoptionPendingRef.current) return
    // WO-2879: name the entry BEFORE the undo -- a genesis undo removes its feature.
    const undoneLabel = describeHistoryStep(history.lastAppliedCommand())
    // WO-2978: the history pop, the touched-stack lockstep and the rebuild roots
    // are the session's undoStep() (src/doc/modelSession.ts), the same code a
    // headless caller runs. Roots: the step's touched ids that still exist, and
    // for an id this undo removed (a genesis InsertNodeCommand), the consumers
    // captured just before it -- mirrors params/table.ts's undo() genesis-undo
    // comment; WO UI-7: a set, since a rollback-marker move touches many.
    const step = session.undoStep()
    if (step === undefined) return
    // undo audit (#476, finding 6): Undo of a selected new feature takes it out of the tree, so the
    // editor's selection lets go of it, as Delete does (a feature Undo keeps stays selected)
    setSelectedId(current => selectionAfterHistoryStep(current, dag))
    const epoch = bootOwnershipEpochRef.current
    // WO SKC-15C-R1 (B2): ALWAYS resync after a successful undo -- never only when a parallel entry
    // existed. `fullResync` bumps `dagVersion`, which the active-session effect below keys on to pull
    // the reverted `payload.sketch` back into `sketchSessionStore` and the live Sketcher (a package
    // sketch step's own resync path). A command with a known touched set re-dirties exactly those
    // roots; anything else still gets a resync pass (roots=[]) so no undo can leave the viewport, the
    // session store, or the next gesture reading a stale document.
    // WO-2879: the console's latest line says what was undone, so it never keeps reading
    // "Shell F4 applied" after that Shell is gone. Fix round 2: written only AFTER the resync
    // (finally: the undo happened even if the rebuild rejects), never inside the transition.
    try {
      await fullResync(step.roots)
    } finally {
      reportHistoryStep(epoch, undoneLabel === undefined ? workbenchText('SolidsWorkbenchPage.undidAChange') : workbenchText('SolidsWorkbenchPage.undidFeature', { value1: undoneLabel }))
    }
  }, [session, history, fullResync, describeHistoryStep, reportHistoryStep, dag, setSelectedId, sketchMode, packageSketchEntrySnapshotRef])

  const handleRedo = useCallback(async (): Promise<void> => {
    if (useFormStore.getState().active) return void useFormStore.getState().redo()
    if (chamferAdoptionPendingRef.current || shellAdoptionPendingRef.current || resizeHoleAdoptionPendingRef.current) return
    // WO-2978: history pop + touched-stack lockstep are the session's redoStep().
    const step = session.redoStep()
    if (step === undefined) return
    // the same for Redo of a delete
    setSelectedId(current => selectionAfterHistoryStep(current, dag))
    const epoch = bootOwnershipEpochRef.current
    // WO-2879: same latest-line contract as handleUndo; named AFTER redo() re-inserts the feature
    // (the redone entry is now the undo tail), before the resync can change the document again.
    const redoneLabel = describeHistoryStep(history.lastAppliedCommand())
    // WO SKC-15C-R1 (B2): same always-resync contract as handleUndo -- a redone package step must pull
    // its re-applied document back into the live session, not just re-run the DAG command.
    try {
      await fullResync(step.roots)
    } finally {
      reportHistoryStep(epoch, redoneLabel === undefined ? workbenchText('SolidsWorkbenchPage.redidAChange') : workbenchText('SolidsWorkbenchPage.redidFeature', { value1: redoneLabel }))
    }
  }, [session, history, fullResync, describeHistoryStep, reportHistoryStep, dag, setSelectedId])

  // WO-3000: the agent's model.undo / model.redo (src/lib/agent/registry.ts) obey the SAME guards as
  // the buttons above: while a Chamfer / Shell / Resize Hole adoption is pending, the History is not
  // touched. The sentences are the page's own for that state (featureEditing... in editEntryFor).
  useEffect(() => {
    session.setHistoryGuard(() => {
      if (chamferAdoptionPendingRef.current) return `${workbenchText('SolidsWorkbenchPage.featureEditingIsUnavailableWhileTheAcceptedChamferIs')}.`
      if (shellAdoptionPendingRef.current) return `${workbenchText('SolidsWorkbenchPage.featureEditingIsUnavailableWhileTheAcceptedShellIs')}.`
      if (resizeHoleAdoptionPendingRef.current) return `${workbenchText('SolidsWorkbenchPage.featureEditingIsUnavailableWhileTheAcceptedResizeHole')}.`
      return null
    })
    return () => session.setHistoryGuard(null)
  }, [session])

  // WO-3000: an agent edit (ModelSession.execute / undo / redo) rebuilt the scheduler with no viewport,
  // so repaint like any page edit would: the Parameters table, tree and Bodies list, and the viewport
  // through the page's own fullResync on the step's roots. Errors are the resync's own; this only
  // follows the model.
  useEffect(() => session.subscribe((notice) => {
    handleParamChanged()
    void fullResync(notice.roots).catch(() => undefined)
  }), [session, handleParamChanged, fullResync])

  /** WO-2121: true while the rebuild after a Cancel runs -- a second Cancel
   *  then suppresses whatever is stuck instead of undoing another change. */
  const kernelRestartingRef = useRef(false)
  /** WO-2121: the status strip's Cancel for a geometry operation that does
   *  not finish. The model goes back as it was: the change whose rebuild is
   *  running is undone (a Shell just applied is removed; an edit that set an
   *  old feature rebuilding is reverted). With nothing to undo -- an opened
   *  project, or the rebuild after an earlier Cancel -- the stuck feature is
   *  suppressed instead (one undoable step). A dialog preview or Apply still
   *  in flight commits nothing, so nothing is changed for it; its own call
   *  fails and its own path unwinds. Then a fresh worker replaces the stuck
   *  one and the whole model is rebuilt from its history. */
  const handleKernelCancel = useCallback(async (): Promise<void> => {
    const restart = kernelRestartRef.current
    if (restart === null) return
    const running = dag.nodeIds().filter((id) => scheduler.statusOf(id) === 'running')
    const names = running.map((id) => featureLabel(dag, id)).join(', ')
    let change = ''
    const adoptionPending = chamferAdoptionPendingRef.current || shellAdoptionPendingRef.current || resizeHoleAdoptionPendingRef.current
    if (running.length > 0 && !adoptionPending) {
      if (!kernelRestartingRef.current && history.canUndo()) {
        const ids = touchedPastRef.current.pop()
        if (history.undo()) {
          if (ids !== undefined) touchedFutureRef.current.push(ids)
          change = workbenchText('SolidsWorkbenchPage.undidTheLastChange')
        }
      } else {
        history.execute(running.length === 1
          ? new SetSuppressedCommand(running[0], true)
          : new CompositeCommand(running.map((id) => new SetSuppressedCommand(id, true)), 'suppress'))
        touchedPastRef.current.push(running)
        touchedFutureRef.current = []
        change = workbenchText('SolidsWorkbenchPage.suppressed', { names: String(names) })
      }
    }
    const swap = restart(workbenchText('SolidsWorkbenchPage.theOperationWasCancelled'))
    if (swap === null) return
    kernelCancelEpochRef.current++
    kernelRestartingRef.current = true
    try {
      // Every body handle lives in the worker being killed; the rebuild makes
      // new ones. Forget them without a kernel call; drop removed bodies' meshes.
      const removed = [...bodyHandlesRef.current.keys()].filter((id) => !dag.has(id))
      bodyHandlesRef.current.clear()
      for (const id of removed) void disposeFeatureBody(id)
      // Queue the rebuild BEFORE the old calls are rejected: RegenScheduler.run
      // marks the stuck pass cancelled synchronously, so its rejected call
      // unwinds as a cancelled chunk (no failure recorded) and this pass
      // replays everything on the fresh worker.
      const rebuilt = fullResync(dag.nodeIds())
      swap.abandonOld()
      const booted = await swap.booted
      await rebuilt
      if (booted) {
        useCamStore.getState().addConsoleEvent({
          severity: 'info', source: 'workbench',
          message: workbenchText('SolidsWorkbenchPage.cancelledRestartedTheGeometryKernelAndRebuiltTheModel', { value1: String(names === '' ? workbenchText('SolidsWorkbenchPage.theRunningGeometryOperation') : names), change: String(change) }),
        })
      }
    } finally {
      kernelRestartingRef.current = false
    }
  }, [dag, scheduler, history, fullResync, disposeFeatureBody])
  late.handleKernelCancel = handleKernelCancel
  const kernelBusySince = useCallback((): number | null => {
    const client = clientRef.current as Partial<AbandonableGeomClient> | null
    return client?.busySince?.() ?? null
  }, [])

  /**
   * WO SKC-15C-R1 (B2): the WORKBENCH owns Ctrl+Z / Ctrl+Y while this page is mounted.
   *
   * THE DEFECT THIS FIXES. The only global Ctrl+Z listener was TopToolbar's (src/components/toolbar/
   * TopToolbar.tsx), which calls the CAM store's `undo()`. The workbench had a visible Undo BUTTON
   * (`handleUndo`) but NO keyboard route, so a user pressing Ctrl+Z mid-sketch silently undid a CAM
   * project step, never the workbench command in front of them. The package's own key handler ignores
   * modifier chords (`shortcutToolForKeyEvent` falls through on ctrl/meta), so nothing else claimed it.
   *
   * Registered in the CAPTURE phase on `window`: a capture-phase window listener runs before EVERY
   * bubble-phase window listener (TopToolbar's and the package's are both bubble), so this fires first
   * for the chord. `stopImmediatePropagation` then guarantees the global CAM handler does not ALSO fire
   * on the same keystroke -- the double-fire the audit flagged. Every non-undo key falls straight
   * through untouched (Escape, tool shortcuts, Delete stay the package's), and a chord struck while a
   * text field is focused is left to that field's native undo.
   */
  /** The live handlers, read by the listener at EVENT time rather than closed over at
   *  registration time. This is not a micro-optimisation: `suspended` must be the ONLY thing
   *  that adds or removes this listener, or "is a listener attached?" stops being a faithful
   *  answer to "does this host own the keyboard?" -- and AC2 asks exactly that question. With
   *  handleUndo/handleRedo closed over, every change to their identity (they are useCallbacks
   *  over `dag`, `history`, `fullResync`) would silently tear down and re-add the listener,
   *  making the registration churn on document edits instead of on workspace activeness. */
  const undoRef = useRef(handleUndo)
  const redoRef = useRef(handleRedo)
  useEffect(() => {
    undoRef.current = handleUndo
    redoRef.current = handleRedo
  })

  /** Spec 3.2 step 3's inverse: take keyboard ownership. Idempotent -- an already-owning host
   *  keeps the listener it has, so a re-render can never leave two registered (which would
   *  double-undo on one keystroke). */
  const acquireKeyboardOwnership = useCallback((): void => {
    if (keyOwnershipRef.current !== null) return
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey)) return
      // D5.3 RULE 1 -- native text editing always wins, in both workspaces. This is the one
      // rule that holds regardless of which workspace is active, and it must survive this
      // rewrite unchanged (spec lines 1172-1175); the census records it as text-input-native
      // so dropping it turns that gate RED.
      if (isTypingTarget(e.target)) return
      const k = e.key.toLowerCase()
      const isUndo = k === 'z' && !e.shiftKey
      const isRedo = k === 'y' || (k === 'z' && e.shiftKey)
      if (!isUndo && !isRedo) return
      // An open drawing in the New UI owns these chords: let them pass to the shell's one listener,
      // which steps the drawing's own Undo/Redo (ui2/shell/standardKeys takeDrawingHistoryKey).
      if (drawingOwnsHistoryKeys()) return
      // D5.3 RULE 2 -- the ACTIVE workspace's history owner claims the chord: prevent the
      // browser default AND stop TopToolbar's bubble-phase CAM handler (and the package's own)
      // from also acting on it.
      e.preventDefault()
      e.stopImmediatePropagation()
      if (isUndo) undoRef.current()
      else redoRef.current()
    }
    keyOwnershipRef.current = onKey
    window.addEventListener('keydown', onKey, true)
  }, [])

  /**
   * WO INT-13C (D5.2): the claim predicate changes from MOUNTED to ACTIVE.
   *
   * THE DEFECT THIS FIXES -- face (b) of the D5.3 mirror defect. The comment this replaced
   * claimed "this mount is the ONE owner of workbench undo/redo", and that was correct only
   * because mounting the workbench used to mean owning the entire page. INT-13A dissolved that
   * premise: the host is now RETAINED and merely hidden when the operator returns to CAM. An
   * unconditionally-registered capture listener would therefore hijack Ctrl+Z while the user is
   * in the CAM workspace -- clicking in the CAM viewport, the op tree, the setup panel -- and
   * TopToolbar's `defaultPrevented` guard would dutifully stand down, so CAM project undo would
   * become unreachable by keyboard for the rest of the session (spec 5.1).
   *
   * Gated on `suspended`, NOT on `workspace === 'part'` directly, and that distinction is
   * load-bearing: `suspended` is `embedded && workspace !== 'part'` (:3878). The standalone
   * ?lab3d=1&workbench=1 route mounts this page with no App and no workspace axis, where
   * `workspace` sits at its 'cam' default forever -- gating on the store value alone would leave
   * that route's undo permanently dead. INT-13B derived that predicate for exactly this reason;
   * this listener rides it rather than re-deriving a second, subtly different one.
   */
  useEffect(() => {
    if (suspended) {
      releaseKeyboardOwnership()
      return
    }
    acquireKeyboardOwnership()
    return releaseKeyboardOwnership
  }, [suspended, acquireKeyboardOwnership, releaseKeyboardOwnership])

  /** This MOUNT's identity in the D5.4 publisher slot. Per-mount, so the release path can
   *  refuse to blank a slot a newer mount already claimed (see publishPartWorkspaceHistory's
   *  own doc: React mounts the replacement before unmounting the outgoing one). */
  const historyPublisherToken = useRef(Symbol('part-workspace-history')).current

  /**
   * WO INT-13C (D5.4): publish this host's history so TopToolbar's Undo/Redo BUTTONS reach it
   * while the Model workspace is active. Without this, D5.2 alone would ship a workspace where
   * Ctrl+Z undoes the workbench command in front of the operator and the Undo button directly
   * above it undoes a CAM project step -- two paths to one value, doing different things.
   *
   * NO DEPENDENCY ARRAY ON PURPOSE: `history.canUndo()` / `canRedo()` are METHOD CALLS on a
   * mutable CommandHistory, not reactive state, so there is no dependency that changes when the
   * stack does -- the page itself re-reads them on every render for its own rail
   * (:6330-6331) and this must track the same values. The publisher dedupes by shallow equality,
   * so re-publishing the same facade every render costs one comparison and notifies nobody.
   *
   * A suspended host publishes NOTHING (same predicate as the listener above): it owns no
   * keyboard, so it must not own the buttons either.
   */
  useEffect(() => {
    if (suspended) {
      publishPartWorkspaceHistory(historyPublisherToken, null)
      return
    }
    publishPartWorkspaceHistory(historyPublisherToken, {
      undo: handleUndo,
      redo: handleRedo,
      canUndo: form.active ? form.canUndo : !featureAdoptionPending && history.canUndo(),
      canRedo: form.active ? form.canRedo : !featureAdoptionPending && history.canRedo(),
    })
  })

  /** The cleanup tail (charter rule 5): unmount releases the slot too, not just suspend. The
   *  standalone route never suspends, so without this its history would outlive its mount. */
  useEffect(() => () => publishPartWorkspaceHistory(historyPublisherToken, null), [historyPublisherToken])

  /**
   * WO UI-6 (BK-39, mission #3): suppress/unsuppress is a CommandHistory
   * command (undo/redo round-trip for free, same contract as every dialog's
   * Apply). `fullResync([id])` marks `id` dirty -- RegenScheduler.markDirty
   * expands that to id's own downstream closure (regen/scheduler.ts), so
   * every cascade-suppressed dependent is re-visited by the SAME pass and
   * skipped too (mission #1's cascade), with no extra bookkeeping here.
   */
  const handleToggleSuppress = useCallback(
    (id: string) => {
      const node = dag.getNode(id)
      if (node === undefined) return
      // WO SKC-15: no suppress for Origin/base planes -- it would strand every sketch on them.
      if (isGenesisNodeId(id)) return
      // WO-3246: a linear copy's suppress toggles its slot in the copies group.
      const member = parseBodyTransformPayload(node.payload)
      const groupId = member?.transform.kind === 'linearMember' ? member.transform.groupId : undefined
      const group = groupId ? parseBodyCopiesPayload(dag.getNode(groupId)?.payload ?? {}) : undefined
      if (group && groupId && member?.transform.kind === 'linearMember') {
        const slot = member.transform.slot
        const suppressedSlots = node.suppressed ? group.suppressedSlots.filter(s => s !== slot) : [...group.suppressedSlots, slot]
        history.execute(bodyCopiesCommand(dag, groupId, { ...group, suppressedSlots }))
      } else history.execute(new SetSuppressedCommand(id, !node.suppressed))
      touchedPastRef.current.push([id])
      touchedFutureRef.current = []
      // feature tree audit (11-04): Switch off and on say so (the status line kept the last one)
      notify('info', workbenchText(node.suppressed ? 'SolidsWorkbenchPage.switchedOnLine' : 'SolidsWorkbenchPage.switchedOffLine', { value1: featureLabel(dag, id) }))
      void fullResync([id])
    },
    [dag, history, fullResync, notify, workbenchText],
  )

  /** WO UI-53 / WO-215: persisted sketch and construction-plane visibility
   *  is undoable but display-only.
   *  Empty touched/root arrays keep CommandHistory in lockstep while making
   *  toggle, undo, and redo run the display resync without dirtying or
   *  regenerating the node or any downstream feature. */
  const handleToggleHidden = useCallback(
    (id: string) => {
      const node = dag.getNode(id)
      if (
        node === undefined ||
        (node.kind !== 'sketch' && !(node.kind === 'datum' && (isOffsetPlaneDatumPayload(node.payload) || isReferenceImagePayload(node.payload))))
      ) return
      history.execute(new SetHiddenCommand(id, !node.hidden))
      touchedPastRef.current.push([])
      touchedFutureRef.current = []
      void fullResync([])
    },
    [dag, history, fullResync],
  )

  /** Feature tree rename (the owner 11-04, 5:24 PM CT): one undo step that only changes the name the
   *  step shows; nothing is dirtied or rebuilt (the outline resync repaints the labels). The tree
   *  refuses an empty or duplicate name before it calls this (rule 11). */
  const handleRenameStep = useCallback(
    (id: string, name: string) => {
      const node = dag.getNode(id)
      if (node === undefined || isGenesisNodeId(id) || featureLabel(dag, id) === name) return
      history.execute(new RenameNodeCommand(id, name))
      touchedPastRef.current.push([])
      touchedFutureRef.current = []
      notify('info', workbenchText('SolidsWorkbenchPage.renamedLine', { value1: name }))
      void fullResync([])
    },
    [dag, history, fullResync, notify, workbenchText],
  )

  /** WO UI-56 (Operator finding, T-UI53 card step 2): the Bodies-panel eye-icon
   *  checkbox is a body-scoped sibling of handleToggleHidden above -- same
   *  persisted/undoable SetHiddenCommand contract (WO UI-53 machinery,
   *  reused kind-agnostically per that WO's own design), just wired from a
   *  DIFFERENT UI surface (BodyListPanel's onToggleVisibility, not
   *  FeatureTree's sketch-only `hide` prop). fullResync([]) re-derives every
   *  body's mesh visibility from node.hidden (this reset's new formula,
   *  see the :3178-area comment) without dirtying or regenerating anything,
   *  same "outline resync only" contract handleToggleHidden documents. */
  const handleToggleBodyVisible = useCallback(
    (id: string) => {
      const node = dag.getNode(id)
      if (node === undefined) return
      history.execute(new SetHiddenCommand(id, !node.hidden))
      touchedPastRef.current.push([])
      touchedFutureRef.current = []
      void fullResync([])
    },
    [dag, history, fullResync],
  )
  late.handleToggleBodyVisible = handleToggleBodyVisible

  /**
   * WO UI-7 (BK-40, mission #2/#4): moving the rollback marker is a
   * CommandHistory command (undo/redo round-trip for free). Unlike suppress
   * (which cascades from a single touched id's downstream closure), a marker
   * move can flip MANY unrelated nodes' rolled-back status in one step, so
   * the affected set is computed directly (before/after symmetric
   * difference of dag.rolledBackIds()) rather than derived from a single
   * id's closure -- fullResync([...affected]) re-dirties exactly the nodes
   * whose absent/present state actually changed (newly rolled-back nodes get
   * skipped for zero cost; newly-restored ones replay their kernel op).
   */
  const handleMoveMarker = useCallback(
    (marker: RollbackMarker) => {
      const before = new Set(dag.rolledBackIds())
      history.execute(new SetRollbackMarkerCommand(marker))
      const after = new Set(dag.rolledBackIds())
      const affected = dag.nodeIds().filter((id) => before.has(id) !== after.has(id))
      touchedPastRef.current.push(affected)
      touchedFutureRef.current = []
      // WO-2868 (sweep H2): rolling forward onto a feature that cannot rebuild
      // used to log nothing - the only trace was a code in a tooltip. Each
      // restored row that fails for its own reason gets one refused line, the
      // same words handleDialogApplied writes; rows failing only because of it
      // carry its reason and are not repeated.
      const restored = affected.filter((id) => before.has(id))
      void fullResync(affected).then(() => {
        try {
          for (const id of restored) {
            if (!dag.has(id)) continue
            const status = scheduler.statusOf(id)
            const diagnostics = scheduler.diagnosticsOf(id)
            if ((status !== 'failed' && status !== 'degraded') || failedOnlyUpstream(diagnostics)) continue
            addConsoleEvent({ severity: 'error', source: 'workbench', message: workbenchText('SolidsWorkbenchPage.refused', { value1: String(featureLabel(dag, id)), value2: String(regenDiagnosticsReason(diagnostics)) }) })
          }
        } catch {
          /* best-effort logging only -- never let it break the marker move */
        }
      })
    },
    [dag, history, fullResync, scheduler, addConsoleEvent],
  )

  /**
   * WO UI-9 (BK-41, mission #1/#3): drag-reorder is a CommandHistory command
   * (undo/redo round-trip for free). FeatureTree itself refuses an illegal
   * drop before ever calling this (its own checkReorder pre-check, mission
   * #2's "explain-before-drop") -- ReorderNodeCommand's do() re-checks via
   * FeatureDag.reorderNode regardless (fail loud, never trust the caller),
   * so a stale/illegal call still throws rather than corrupting the
   * timeline. Re-dirtying mirrors handleMoveMarker exactly: a reorder can
   * flip MANY nodes' rolled-back status if it crosses the marker (mission
   * #3), so the affected set is the before/after symmetric difference of
   * dag.rolledBackIds(), not just the moved id's own closure.
   */
  const handleReorder = useCallback(
    (id: string, targetIndex: number) => {
      // WO SKC-15: Origin/base planes never move, and nothing moves above them. FeatureTree's rows
      // are not draggable and its checkReorder pre-check already refuses; this is the middle guard.
      if (isGenesisNodeId(id) || dag.checkReorder(id, targetIndex)?.reason === 'genesis') return
      const before = new Set(dag.rolledBackIds())
      history.execute(new ReorderNodeCommand(id, targetIndex))
      const after = new Set(dag.rolledBackIds())
      const affected = dag.nodeIds().filter((nid) => before.has(nid) !== after.has(nid))
      const touched = affected.includes(id) ? affected : [id, ...affected]
      touchedPastRef.current.push(touched)
      touchedFutureRef.current = []
      // feature tree audit (11-04): a move says so (the status line kept the last one)
      notify('info', workbenchText('SolidsWorkbenchPage.movedLine', { value1: featureLabel(dag, id) }))
      void fullResync(touched)
    },
    [dag, history, fullResync, notify, workbenchText],
  )

  /** WO UI-8 (BK-42, mission #2): folder CRUD/membership -- NOT undo-tracked
   *  (see foldersRef's comment above), so these mutate `folders` directly and
   *  bump `foldersVersion` to force a re-render, the same shape
   *  setFeatureVisible/onIsolate (WO UI-4) already use for untracked view
   *  state. */
  const handleCreateFolder = useCallback(
    (name: string) => {
      folders.createFolder(nextFolderId(folders), name)
      setFoldersVersion((v) => v + 1)
    },
    [folders, setFoldersVersion],
  )

  const handleRenameFolder = useCallback(
    (folderId: string, name: string) => {
      folders.renameFolder(folderId, name)
      setFoldersVersion((v) => v + 1)
    },
    [folders, setFoldersVersion],
  )

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      folders.removeFolder(folderId)
      collapsedFoldersRef.current.delete(folderId)
      setFoldersVersion((v) => v + 1)
    },
    [folders, setFoldersVersion],
  )

  const handleMoveToFolder = useCallback(
    (nodeId: string, folderId: string | null) => {
      folders.setMembership(nodeId, folderId)
      setFoldersVersion((v) => v + 1)
    },
    [folders, setFoldersVersion],
  )

  const handleToggleFolderCollapse = useCallback((folderId: string) => {
    const collapsed = collapsedFoldersRef.current
    if (collapsed.has(folderId)) collapsed.delete(folderId)
    else collapsed.add(folderId)
    setFoldersVersion((v) => v + 1)
  }, [setFoldersVersion])

  /**
   * WO UI-8 (mission #2): "Folder suppress = suppress every member (rides
   * the UI-6 cascade machinery)" -- UNLIKE the other folder handlers above,
   * this DOES go through CommandHistory (one CompositeCommand, one undo
   * step), because it mutates `dag` (each member's own suppress flag), not
   * `folders`. Re-dirties every member so cascade-suppressed dependents are
   * revisited by the same fullResync pass, mirroring handleToggleSuppress.
   */
  const handleToggleFolderSuppress = useCallback(
    (folderId: string) => {
      const memberIds = folders.membersOf(folderId)
      if (memberIds.length === 0) return
      history.execute(folderSuppressCommand(dag, folders, folderId))
      touchedPastRef.current.push(memberIds)
      touchedFutureRef.current = []
      void fullResync(memberIds)
    },
    [dag, folders, history, fullResync],
  )

  /**
   * WO UI-12 (BK-73, mission #4): feature/sketch delete, wired behind the
   * transitive-consumer dependency guard -- FeatureTree.tsx's DeleteConfirm
   * dialog has already asked the user (naming every consumer) by the time
   * this fires; this handler is JUST the command-history wiring, mirroring
   * handleToggleSuppress/handleMoveMarker's own shape exactly. `idsToRemove`
   * is `id`'s FULL transitive-consumer closure plus `id` itself -- deleting a
   * sketch consumed by a feature follows the identical guard/closure, no
   * separate code path.
   *
   * Removal order (leaf-first: deepest consumer removed first, `id` itself
   * last) means CompositeCommand's own reverse-order undo restores producer
   * before consumer -- the same "do() effects undo in reverse order"
   * convention InsertAtMarkerCommand already established, so undo replays as
   * a normal insert-order sequence rather than restoring a consumer before
   * the producer it depends on.
   */
  const handleDelete = useCallback(
    (id: string) => {
      if (!dag.has(id)) return
      // WO SKC-15 (criterion 1): refused BY NAME, before the removal order is even computed.
      // FeatureTree offers no Delete affordance on a genesis row, and dag.removeNode would throw --
      // this is the middle guard, so a programmatic caller (a test hook, a future command palette)
      // gets a quiet no-op rather than an exception that unwinds a CompositeCommand mid-flight.
      if (isGenesisNodeId(id)) return
      const plan = planFeatureDelete(dag, id)
      if (!plan.ok) {
        notify(
          'error',
          workbenchText('SolidsWorkbenchPage.cannotDeleteItsReferencePlaneIsStillUsedBy', { value1: String(featureLabel(dag, id)), value2: String(plan.retainedConsumerIds
            .map((consumerId) => featureLabel(dag, consumerId))
            .join(', ')) }),
        )
        return
      }
      const { removalOrder } = plan
      const idsToRemove = new Set(plan.idsToRemove)
      const deletingNode = dag.getNode(id)!
      if (isReferenceImagePayload(deletingNode.payload) && deletingNode.payload.planeNodeId === `datum:${id}`) {
        idsToRemove.add(deletingNode.payload.planeNodeId)
        removalOrder.push(deletingNode.payload.planeNodeId)
      }
      // WO INT-6A-R1 (audit major, INT-6A.audit.json findings[2]): capture
      // which of the removed ids are STEP imports, and their cacheKey, BEFORE
      // the command runs (their node/payload is gone afterward) -- but do NOT
      // evict yet. Bytes stay in IndexedDB until pendingImportCacheEvictionRef's
      // doc-close flush (see that ref's own comment): Undo must genuinely
      // restore a deleted import, and it can only do that while its bytes are
      // still cached.
      const importIdsBeingRemoved = [...idsToRemove]
        .filter((nid) => dag.getNode(nid)?.kind === 'import')
        .map((nid) => ({ nid, cacheKey: (dag.getNode(nid)?.payload.cacheKey as string | undefined) ?? nid }))
      // feature tree audit (11-04): Delete says what it removed (named before the nodes go)
      const deletedName = featureLabel(dag, id)
      const withNames = removalOrder.filter((nid) => nid !== id && !nid.startsWith('datum:')).map((nid) => featureLabel(dag, nid))
      const cmd =
        removalOrder.length > 1
          ? new CompositeCommand(removalOrder.map((nid) => new RemoveNodeCommand(nid)), 'deleteFeature')
          : new RemoveNodeCommand(id)
      history.execute(cmd)
      notify('info', withNames.length === 0
        ? workbenchText('SolidsWorkbenchPage.deletedLine', { value1: deletedName })
        : workbenchText('SolidsWorkbenchPage.deletedWithLine', { value1: deletedName, value2: withNames.join(', ') }))
      for (const { nid, cacheKey } of importIdsBeingRemoved) pendingImportCacheEvictionRef.current.set(nid, cacheKey)
      if (selectedId !== null && idsToRemove.has(selectedId)) setSelectedId(null)
      touchedPastRef.current.push(removalOrder)
      touchedFutureRef.current = []
      void fullResync([])
    },
    [dag, history, fullResync, notify, selectedId, workbenchText],
  )

  const availableSketches = sketchIds(dag).map((id) => ({ id, label: featureLabel(dag, id) }))
  // WO-1470: the Create tools open their dialogs in create mode. Without a
  // treeSketchPick the dialog falls through to its `sketches[0]` fallback even
  // when the operator had just selected another sketch. When `selectedId`
  // (the authored tree/edit identity) names an eligible sketch option, route
  // it through the dialogs' existing nonce-gated treeSketchPick channel; when
  // it does not (a body, a datum, nothing) open unchanged.
  const treeSketchPickForCreate = (): TreeSketchPick | undefined => {
    // A selected sketch wins; else the sketch just finished (P1-84), while it still exists.
    const available = (id: string | null): id is string => id !== null && availableSketches.some((option) => option.id === id)
    const sketchId = available(selectedId) ? selectedId : available(lastFinishedSketchIdRef.current) ? lastFinishedSketchIdRef.current : null
    return sketchId === null ? undefined : { sketchId, nonce: nextTreeSketchPickNonce() }
  }
  const availableBodies = bodyFeatureIds(dag).map((id) => ({ id, label: featureLabel(dag, id) }))
  const currentLiveBodyIds = liveBodyFeatureIds(dag, (id) => bodyHandlesRef.current.has(id))
  // Unified New Sketch temporarily reveals every base plane, without mutating persisted eye prefs,
  // so its target instructions never need a hidden-plane dead-state branch.
  const basePlanePickHintMessage = availableBodies.length > 0
    ? workbenchText('SolidsWorkbenchPage.clickABasePlaneVisibleConstructionPlaneOrFlat')
    : workbenchText('SolidsWorkbenchPage.clickABasePlaneXYXZOrYZOr')
  // WO UI-51A-R1 (audit MAJOR 1): the extrude target picker must offer only
  // LIVE bodies -- bodyFeatureIds(dag)/availableBodies above is the raw
  // superset that deliberately still contains superseded ancestors with
  // retained undo handles (see liveBodyFeatureIds' own header comment), so a
  // consumed body stayed selectable and pickable there. currentLiveBodyIds is
  // the SAME live-set source the design tree's live/superseded rendering and
  // every pick-candidate call site already use (bodyHandlesRef.current.has as
  // the liveness probe) -- reuse it here rather than inventing a second
  // liveness notion for extrude alone.
  const liveBodyOptions = currentLiveBodyIds.map((id) => ({ id, label: featureLabel(dag, id) }))
  const extrudeBodyOptions = (() => {
    if (dialog.kind !== 'extrude' || dialog.mode !== 'edit' || dialog.featureId === undefined) return liveBodyOptions
    const currentTarget = dag.getNode(dialog.featureId)?.payload.targetFeatureId
    const options = liveBodyOptions.filter((option) => option.id !== dialog.featureId)
    if (
      typeof currentTarget === 'string' &&
      !options.some((option) => option.id === currentTarget)
    ) {
      const existing = availableBodies.find((option) => option.id === currentTarget)
      if (existing !== undefined) options.push(existing)
    }
    return options
  })()
  const booleanBodyOptions = (() => {
    if (dialog.kind !== 'boolean' || dialog.mode !== 'edit') return liveBodyOptions
    const node = dag.getNode(dialog.featureId)
    const order = dag.featureOrder()
    const featureIndex = order.indexOf(dialog.featureId)
    const options = liveBodyOptions.filter((option) => {
      const index = order.indexOf(option.id)
      return index >= 0 && index < featureIndex
    })
    for (const candidate of [node?.payload.targetFeatureId, node?.payload.toolFeatureId]) {
      if (typeof candidate !== 'string' || options.some((option) => option.id === candidate)) continue
      const index = order.indexOf(candidate)
      const existing = availableBodies.find((option) => option.id === candidate)
      if (existing !== undefined && index >= 0 && index < featureIndex) options.push(existing)
    }
    return options
  })()
  // WO-3244: the bodies a Mirror may take - the live ones; when editing, the
  // ones upstream of it plus the body it already mirrors.
  // WO-3246: an edit lists every body (its own source may sit under it); a new group, the live ones.
  const bodyCopiesBodyOptions = dialog.kind === 'body-copies' && dialog.mode === 'edit' ? availableBodies : liveBodyOptions
  const mirrorBodyOptions = (() => {
    if (dialog.kind !== 'mirror' || dialog.mode !== 'edit') return liveBodyOptions
    const order = dag.featureOrder()
    const featureIndex = order.indexOf(dialog.featureId)
    const upstream = (id: string): boolean => { const i = order.indexOf(id); return i >= 0 && i < featureIndex }
    const options = liveBodyOptions.filter((option) => upstream(option.id))
    const current = parseBodyTransformPayload(dag.getNode(dialog.featureId)?.payload ?? {})?.sourceBodyId
    const existing = current === undefined ? undefined : availableBodies.find((option) => option.id === current)
    if (existing !== undefined && upstream(existing.id) && !options.some((option) => option.id === existing.id)) options.push(existing)
    return options
  })()
  // WO-3247: the bodies a Feature Pattern may cut into - the live ones; when
  // editing, also its current target (superseded by the pattern itself).
  const featurePatternBodyOptions = (() => {
    if (dialog.kind !== 'feature-pattern' || dialog.mode !== 'edit') return liveBodyOptions
    const current = parseFeaturePatternPayload(dag.getNode(dialog.featureId)?.payload ?? {})?.targetBodyId
    const existing = current === undefined ? undefined : availableBodies.find((option) => option.id === current)
    return existing !== undefined && !liveBodyOptions.some((option) => option.id === existing.id) ? [...liveBodyOptions, existing] : liveBodyOptions
  })()
  // Merge UI-6X (defeature) + UI-6Y (resize hole): both derive from the same
  // live-body set; share the one computation.
  // WO UI-58 (P5): resize-hole no longer needs a single RESOLVED owner to
  // arm -- the viewport pick supplies the owner from the hit. Arming only
  // needs >=1 live body to exist at all.
  const resizeHoleLiveBodyIds = currentLiveBodyIds
  const resizeHoleAnyLiveBody = resizeHoleLiveBodyIds.length >= 1
  // WO UI-58: the one derivation of resizeHoleVerdictsRef's per-body contents
  // both the armed hint (eligible count for the empty-state message) and the
  // supplement list dialog read -- recomputed whenever the cache is
  // repopulated (resizeHoleVerdictsTick, the ref-holds-data/tick-forces-
  // render pair every consumer of that ref reads through).
  const resizeHoleVerdictsByBody = useMemo(() => {
    // SR-2: cache is keyed by lineageId (see lineageIdOf/the fetch effect
    // above), so a live leaf that just moved (a resize-hole/push-pull apply
    // superseding its owner with a new node id) still finds its warm entry
    // immediately instead of reading empty until the next async refresh lands.
    const census = bodyFeatureIds(dag)
    return resizeHoleLiveBodyIds.map((id) => ({
      ownerId: id,
      ownerLabel: featureLabel(dag, id),
      verdicts: resizeHoleVerdictsRef.current.get(lineageIdOf(dag, census, id)) ?? [],
    }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resizeHoleLiveBodyIds, resizeHoleVerdictsTick, dag])
  const resizeHoleEligibleCount = useMemo(
    () => resizeHoleVerdictsByBody.reduce((sum, b) => sum + eligibleResizeHoleVerdicts(b.verdicts).length, 0),
    [resizeHoleVerdictsByBody],
  )
  // WO UI-58-R1 (major 2, ADR-0003): named per-body recognition failures for
  // the CURRENT refresh -- same tick/dag deps as resizeHoleVerdictsByBody
  // (both read off the SAME fetch-effect completion), so a failure here
  // always describes the SAME refresh whose eligible count is shown
  // alongside it, never a stale prior attempt.
  const resizeHoleFailuresByBody = useMemo(
    () => {
      // SR-2: same lineageId keying as resizeHoleVerdictsByBody above.
      const census = bodyFeatureIds(dag)
      return resizeHoleLiveBodyIds
        .map((id) => ({ ownerId: id, ownerLabel: featureLabel(dag, id), reason: resizeHoleRecognitionFailuresRef.current.get(lineageIdOf(dag, census, id)) }))
        .filter((entry): entry is { ownerId: string; ownerLabel: string; reason: string } => entry.reason !== undefined)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resizeHoleLiveBodyIds, resizeHoleVerdictsTick, dag],
  )
  // Every OTHER armed pick mode, excluding resize-hole's own -- gates the
  // resize-hole toolbar button's disabled state without disabling it against
  // ITS OWN armed state (which would break the re-click-to-disarm toggle,
  // same reasoning as push-pull's own button below never referencing
  // pushPullMode.kind in its disabled test).
  const otherPickModeArmed = sketchMode.kind !== 'none' || pushPullMode.kind !== 'none' || dressUpPickMode.kind !== 'none' || nPickArmed
  const selectedNode = selectedId !== null ? dag.getNode(selectedId) : undefined
  const selectedOpType = selectedNode?.kind === 'feature' ? (selectedNode.payload.opType as string | undefined) : undefined
  const reattachTarget = reattachTargetDatumId(selectedId)
  // WO SKC-8 (BK-71): the Edit button ALSO enables for a selected DRAWABLE sketch node.
  // WO SKC-15C: "drawable" now means `payload.sketch` (a CAM `Sketch`) -- what every sketch this
  // page creates carries. A rectangle-payload sketch has no `sketch` field and stays outside this,
  // so Edit keeps opening its dialog. See handleEditSketch's own header comment.
  const selectedIsPackageSketch =
    selectedNode?.kind === 'sketch' && typeof selectedNode.payload.sketch === 'object' && selectedNode.payload.sketch !== null
  const selectedIsOffsetPlane = selectedNode?.kind === 'datum' && isOffsetPlaneDatumPayload(selectedNode.payload)
  const selectedIsAxis = selectedNode?.kind === 'datum' && isAxisDatumPayload(selectedNode.payload)
  const selectedIsPoint = selectedNode?.kind === 'datum' && isPointDatumPayload(selectedNode.payload)
  return {
    handleUndo, handleRedo, kernelRestartingRef, handleKernelCancel, kernelBusySince, undoRef, redoRef,
    acquireKeyboardOwnership, historyPublisherToken, handleToggleSuppress, handleToggleHidden,
    handleToggleBodyVisible, handleMoveMarker, handleReorder, handleRenameStep, handleCreateFolder, handleRenameFolder,
    handleDeleteFolder, handleMoveToFolder, handleToggleFolderCollapse, handleToggleFolderSuppress,
    handleDelete, availableSketches, treeSketchPickForCreate, availableBodies, currentLiveBodyIds,
    basePlanePickHintMessage, liveBodyOptions, extrudeBodyOptions, booleanBodyOptions, mirrorBodyOptions, bodyCopiesBodyOptions,
    featurePatternBodyOptions,
    resizeHoleLiveBodyIds, resizeHoleAnyLiveBody, resizeHoleVerdictsByBody, resizeHoleEligibleCount,
    resizeHoleFailuresByBody, otherPickModeArmed, selectedNode, selectedOpType, reattachTarget,
    selectedIsPackageSketch, selectedIsOffsetPlane, selectedIsAxis, selectedIsPoint,
  }
}
