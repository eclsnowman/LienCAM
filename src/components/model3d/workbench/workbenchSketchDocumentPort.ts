// WO SKC-15B (S3), item 1: the DAG-backed `SketchDocumentPort` -- all 33 members (SKC-46 added the
// staged-size memory pair, 27 -> 29; SKC-BLOCKS Stage 4 added the optional block-edit-in-place
// quartet -- getBlockEditId/beginBlockEdit/finishBlockEdit/cancelBlockEdit -- 29 -> 33).
//
// The twin of `camSketchDocumentPort` (src/store/index.ts, frozen). Where CAM's implementation
// reads/writes a zustand slice and posts to a solver WORKER, this one reads/writes a `FeatureDag`
// node payload and solves SYNCHRONOUSLY in-process on a `GcsWrapper`. Neither history type leaks
// into the package (plan R3): CAM pushes a snapshot onto `sketchHistory`, the workbench pushes a
// `Command` onto `CommandHistory`, and the package knows about neither.
//
// Everything here is a READ of data the host owns, a semantic COMMIT, or a presentation sink. There
// is no branch on the armed tool anywhere below -- that is what makes a second version of the felt
// behavior impossible to write here.
//
// ---- THE PAYLOAD (the SKC-15 report's data-loss trap) ----------------------------------------
//
// The workbench DAG has always stored a `Sketch3dDocument`. THE Sketcher edits a CAM `Sketch`. A
// forward converter exists (solveBridge.ts:198) but there is NO reverse one, and CAM's model is the
// SUPERSET -- round-tripping would silently drop splines, text, ellipses and elliptical arcs. So a
// package-authored sketch node carries a NEW payload field, `sketch`, ALONGSIDE the old `document`
// field. Nothing converts. The executor branches on which is present:
//   * `payload.sketch`   -> this mount wrote it. Profile via workbench/sketchProfile.ts.
//   * `payload.document` -> the old sketch3d path wrote it. Untouched by this WO (S5 deletes it).
//   * `payload.profile`  -> written by BOTH, read by extrude/revolve/sweep/loft unchanged.
//
// ---- THE UNDO ADAPTER (ports.ts:98, "the constraint that decides whether S3 can land at all") ---
//
// The package guarantees ONE undo step per gesture: it latches `SketchUndoSink.beginGesture()` into
// the first mutation of a gesture and swallows the rest; non-gesture commits call `beginStep()`.
// Both land on `openStep()` below, and each such call is exactly one gesture.
//
// The subtlety is that `CommandHistory.execute(cmd)` RUNS `cmd.do(dag)`. We cannot execute at the
// start of a gesture (we do not yet know the final payload) and we cannot construct an
// `EditFeaturePayloadCommand` at the END of one (its `do()` captures the CURRENT payload as the
// undo target -- which by then is the already-dragged state, so undo would restore the drag).
//
// So: `openStep()` snapshots `before`. The FIRST mutation of the step builds a `SketchStepCommand`
// carrying that `before`, and hands it to `history.execute()`; the command's first `do()` is a
// deliberate no-op because the mutation has ALREADY landed in the dag. Every LATER mutation of the
// same gesture (each `dragMove`, each `moveDimLabel` of a label drag) updates that command's
// `after` in place. Result: one command per gesture, `undo()` lands at pre-gesture, `redo()`
// re-applies the gesture's FINAL state. A gesture that mutates nothing never opens a step and never
// costs the user a wasted Ctrl+Z.
import { textFor } from '../../../i18n'
const workbenchText = textFor('sketch-and-model-workbench')
import type { Command, FeatureDag } from '../../../doc'
import type { PlaneFrame } from '../../../sketch3d/planeMath'
import type { SketchDocumentPort, SketchNoticeSeverity } from '../../../lib/sketch/sketcher'
import type {
  Sketch, SketchConstraint, SketchEntity, Vec2,
} from '../../../lib/sketch/sketcher'
import type { SketchTextEntity, TextPathAlign } from '../../../lib/sketch/types'
import { isDegenerateText } from '../../../lib/sketch/text'
import { DEFAULT_FONT_FAMILY } from '../../../lib/sketch/textOutline'
import { operatorText } from '../../../i18n/locales/en/console-and-operator-messages'
// B-03: the Text tool's options (height, angle, font, mirror, spacing) are set on the sketch card,
// which is the one sketch environment's card and keeps them on the CAM store. Placement reads them
// there, exactly like CAM's placeSketchTextEntity.
import { useCamStore } from '../../../store'
import type { ToolCommit } from '../../../lib/sketch/tools/toolMachine'
import { toggleConstructionFlags } from '../../../lib/sketch/tools/toolMachine'
import type { SketchDocTransform } from '../../../lib/sketch/tools/trimTool'
import { deleteFromSketch } from '../../../lib/sketch/deleteSelection'
import { carryEntityLayers, lockedLayerTouched } from '../../../lib/sketch/layers'
import { applySketchParamConsumes } from './sketchParameters'
import {
  beginBlockEdit as beginBlockEditPure, finishBlockEdit as finishBlockEditPure,
} from '../../../lib/sketch/blocks'
import { appendDragSnapConstraint } from '../../../lib/sketch/dragSnap'
import { splineControlPointDragTarget } from '../../../lib/sketch/spline'
import { solveSketchOnWrapper, type DragRequest, type DragTarget } from '../../../lib/sketch/solver/gcsMapping'
import {
  remeasureReferenceDimensions, angleLabelDragValueOverride,
} from '../../../lib/sketch/tools/dimTool'
import type { Units } from '../../../lib/ui/unitFormat'
// SKC-46: staged-size memory shares CAM's uiPrefs persist surface (sketcher parity: one memory,
// both hosts) -- the same file the workbench already reads for camera projection / panel prefs.
import { useUiPrefs } from '../../../store/uiPrefs'
import { sketchSessionStore, type SketchSessionDeps } from './sketchSessionStore'
import { resolveSolverAvailability, unsolvedDocumentNotice } from './solverAvailability'
import {
  injectWorkbenchOrigin,
  stripWorkbenchOrigin,
  isInjectedSketchAnchorId,
} from './workbenchOriginAnchor'

// ---- The undoable step -------------------------------------------------------------------------

/**
 * ONE gesture's worth of sketch payload change, as a `Command`.
 *
 * `alreadyApplied` starts true because the mutation that built this command has already written the
 * dag (the package mutates first, then we record). `CommandHistory.execute()` calls `do()` once,
 * immediately -- that call is the no-op. A later `redo()` calls `do()` again, and by then the flag
 * is false, so it really applies `after`.
 */
class SketchStepCommand implements Command {
  readonly label = 'editSketchStep'
  private readonly id: string
  private readonly before: Record<string, unknown>
  private after: Record<string, unknown>
  private alreadyApplied = true
  /** B-04 slice 2: consumes before/after, only when a named dimension changed them. */
  private consumesBefore: readonly string[] | undefined
  private consumesAfter: readonly string[] | undefined

  constructor(id: string, before: Record<string, unknown>, after: Record<string, unknown>) {
    this.id = id
    this.before = before
    this.after = after
  }

  /** Later mutations inside the SAME gesture extend this step rather than opening a new one. */
  extend(after: Record<string, unknown>): void {
    this.after = after
  }

  recordConsumes(before: readonly string[], after: readonly string[]): void {
    this.consumesBefore ??= before // the first `before` of the gesture wins
    this.consumesAfter = after
  }

  do(dag: FeatureDag): void {
    if (this.alreadyApplied) {
      // The very first execute(): the gesture's write is already in the dag. Re-writing it here
      // would be harmless but pointless; skipping keeps `execute()` free of a redundant payload
      // churn that would invalidate the node's regen state for no reason.
      this.alreadyApplied = false
      return
    }
    if (this.consumesAfter !== undefined) dag.setConsumes(this.id, [...this.consumesAfter])
    dag.setPayload(this.id, this.after)
  }

  undo(dag: FeatureDag): void {
    if (this.consumesBefore !== undefined) dag.setConsumes(this.id, [...this.consumesBefore])
    dag.setPayload(this.id, this.before)
    // A subsequent redo() must APPLY, not skip.
    this.alreadyApplied = false
  }

  serialize(): unknown {
    return { type: 'editSketchStep', id: this.id }
  }
}

/** The step currently open, or null between gestures. */
interface OpenStep {
  nodeId: string
  before: Record<string, unknown>
  cmd: SketchStepCommand | null
}
let openStep: OpenStep | null = null

// WO-3133: preview the measured dimension in the document, but publish its undo
// command only when initial entry accepts (or Escape keeps the measurement).
// This also keeps the page's parallel touched-id stack paired with history.
let dimensionPlacement: {
  dimId: string
  step: OpenStep
  before: Sketch
  after: Record<string, unknown>
  owner: SketchSessionDeps
} | null = null

export function hasWorkbenchDimensionPlacement(dimId: string): boolean {
  return dimensionPlacement?.dimId === dimId && openStep === dimensionPlacement.step &&
    deps() === dimensionPlacement.owner &&
    sketchSessionStore.getState().sketchNodeId === dimensionPlacement.step.nodeId
}

export function settleWorkbenchDimensionPlacement(dimId: string, accept: boolean): void {
  if (!dimensionPlacement || dimensionPlacement.dimId !== dimId ||
    openStep !== dimensionPlacement.step || deps() !== dimensionPlacement.owner) return
  const placement = dimensionPlacement!
  dimensionPlacement = null
  if (accept) {
    const cmd = new SketchStepCommand(placement.step.nodeId, placement.step.before, placement.after)
    placement.step.cmd = cmd
    placement.owner.history.execute(cmd)
    placement.owner.onHistoryStep(placement.step.nodeId)
  } else {
    openStep = null
    commitSketch(solved(placement.before))
    sketchSessionStore.setState({ dimEditor: null })
  }
}

// B-03: an open text edit does not outlive its session (cancel / unmount end it without a commit).
sketchSessionStore.subscribe(() => {
  if (textEdit !== null && !sketchSessionStore.getState().active) textEdit = null
})

// Closing the editor, including leaving the session, keeps the measurement.
// No document write here: the payload already contains that accepted value.
sketchSessionStore.subscribe(() => {
  if (dimensionPlacement && sketchSessionStore.getState().dimEditor?.dimId !== dimensionPlacement.dimId) {
    settleWorkbenchDimensionPlacement(dimensionPlacement.dimId, true)
  }
})

/** B-03: the open text edit. `before` is the payload the edit started on (for a fresh placement,
 *  the payload WITHOUT the new text), so commit records one undo step from there. `original` is the
 *  pre-edit entity Esc restores (null for a fresh placement). */
let textEdit: {
  id: string
  nodeId: string
  isNew: boolean
  before: Record<string, unknown>
  original: SketchTextEntity | null
} | null = null

/** A live text-edit write: lands in the document and the view, records no undo step (commit
 *  records the one step for the whole edit). */
function writeTextLive(next: Sketch): void {
  if (dimensionPlacement) settleWorkbenchDimensionPlacement(dimensionPlacement.dimId, true)
  openStep = null
  commitSketch(next)
}

/** Patch the text under edit (the typed string, an anchor-pill change). */
export function patchWorkbenchTextEdit(patch: Partial<SketchTextEntity>): void {
  const st = sketchSessionStore.getState()
  const id = st.textEditId
  if (id === null || st.sketch === null) return
  writeTextLive({
    ...st.sketch,
    entities: st.sketch.entities.map((e) => (e.id === id && e.kind === 'text' ? { ...e, ...patch } : e)),
  })
}

/** Repaint the sketch layer after a view-only change (edit tint, caret) -- the layer only re-reads
 *  view state when the page's onDocumentChanged hands it a fresh one. */
export function repaintTextEdit(): void {
  const { sketchNodeId } = sketchSessionStore.getState()
  if (sketchNodeId !== null) deps()?.onDocumentChanged(sketchNodeId)
}

/** Test seam ONLY: the module-level step latch must not leak between tests. */
export function __resetSketchDocumentPort(): void {
  openStep = null
  dimensionPlacement = null
  textEdit = null
  dragPlan = null
}

// ---- Small helpers -----------------------------------------------------------------------------

function deps(): SketchSessionDeps | null {
  return sketchSessionStore.getDeps()
}

/** The live payload of the session's sketch node, or null when there is no session. */
function currentPayload(): Record<string, unknown> | null {
  const d = deps()
  const { sketchNodeId } = sketchSessionStore.getState()
  if (d === null || sketchNodeId === null) return null
  return d.dag.getNode(sketchNodeId)?.payload ?? null
}

/**
 * THE single write path. Mirrors the new `sketch` into BOTH the session store (what the overlays and
 * the interaction layer read) and the dag node payload (the document of record), records the write
 * into the open undo step if one is open, and tells the page to re-run regen.
 */
function commitSketch(next: Sketch, opts?: { clearSelection?: boolean }): void {
  const d = deps()
  const { sketchNodeId, frame } = sketchSessionStore.getState()
  if (d === null || sketchNodeId === null) return
  if (frame === null) {
    d.notice(workbenchText('workbenchSketchDocumentPort.sketchEditRefusedTheActiveWorkbenchSketchHasNo'), 'error')
    return
  }

  const prior = d.dag.getNode(sketchNodeId)?.payload
  if (prior === undefined) return
  // WO-3357 in the part editor: what a tool or paste adds lands on the current layer, an entity keeps
  // the layer it is on, and an edit that changes a LOCKED layer is refused with its reason (the CAM
  // store's guardingSketchLayerEdits rule, here for the one sketch environment). The origin anchors
  // are the workbench's own and belong to no layer.
  const live = sketchSessionStore.getState().sketch
  const liveDoc = live === null ? null : stripWorkbenchOrigin(live)
  const doc = stripWorkbenchOrigin(next)
  const layered = Array.isArray(doc.layers) && doc.layers.length > 0 && liveDoc !== null ? carryEntityLayers(liveDoc, doc) : doc
  if (liveDoc !== null && Array.isArray(layered.layers)) {
    const locked = lockedLayerTouched(liveDoc, layered)
    if (locked !== null) {
      d.notice(workbenchText('workbenchSketchDocumentPort.layerIsLocked', { name: locked.name }), 'warning')
      return
    }
  }
  const sessionNext = injectWorkbenchOrigin(layered, frame)
  const nextPayload: Record<string, unknown> = { ...prior, sketch: stripWorkbenchOrigin(sessionNext) }
  const consumesMoved = applySketchParamConsumes(d.dag, sketchNodeId, sessionNext) // B-04 slice 2
  d.dag.setPayload(sketchNodeId, nextPayload)

  sketchSessionStore.setState({
    sketch: sessionNext,
    ...(opts?.clearSelection ? { selectedIds: [] } : {}),
  })

  if (openStep !== null && openStep.nodeId === sketchNodeId) {
    if (dimensionPlacement?.step === openStep) {
      dimensionPlacement.after = nextPayload
    } else if (openStep.cmd === null) {
      openStep.cmd = new SketchStepCommand(sketchNodeId, openStep.before, nextPayload)
      if (consumesMoved) openStep.cmd.recordConsumes(consumesMoved.before, consumesMoved.after)
      d.history.execute(openStep.cmd) // first do() is a no-op; the write above already landed
      // WO SKC-15C-R1 (B2): tell the page a package undo step just entered `history`, so its parallel
      // touched-id stack stays in lockstep. Fired EXACTLY here -- the ONE place per gesture where a
      // Command is actually pushed (later mutations of the SAME gesture call `extend`, which pushes
      // nothing). Without this, `handleUndo` popped an empty parallel stack, `history.undo()` reverted
      // the DAG payload, and nothing resynced the live document (the S3 gate blocker).
      d.onHistoryStep(sketchNodeId)
    } else {
      openStep.cmd.extend(nextPayload)
      if (consumesMoved) openStep.cmd.recordConsumes(consumesMoved.before, consumesMoved.after)
    }
  }

  d.onDocumentChanged(sketchNodeId)
}

/**
 * Open ONE undoable step. Called exactly once per gesture (the package latches it) and once per
 * non-gesture commit. Opening a new step FINALIZES the previous one implicitly -- its command is
 * already in history with its final `after`, so there is nothing to flush.
 */
/** One undo step that writes `next` (a layer edit from the sketch's Layers list). */
export function commitWorkbenchSketchEdit(next: Sketch): void {
  openStepNow()
  commitSketch(next)
}

function openStepNow(): void {
  if (dimensionPlacement) settleWorkbenchDimensionPlacement(dimensionPlacement.dimId, true)
  const { sketchNodeId } = sketchSessionStore.getState()
  const payload = currentPayload()
  if (sketchNodeId === null || payload === null) return
  openStep = { nodeId: sketchNodeId, before: payload, cmd: null }
}

/**
 * Solve `sketch` in-process and return the settled document.
 *
 * REFUSES BY NAME rather than crashing when the wasm solver has not booted (`wrapper === null`):
 * the geometry the user drew is kept exactly as drawn,
 * `solveStatus` stays null (UNKNOWN, which every downstream gate already handles -- see CAM's
 * `beginSketchDrag`: "status null = never solved (UNKNOWN): the gate must not refuse off a status
 * that doesn't exist"), and the user is told once. Never NaN, never a throw.
 *
 * NOT exported: every caller below hands it a sketch that already carries the injected workbench
 * origin/axis anchors (`sketchSessionStore.getState().sketch`, or -- for the SKC-78 open path --
 * `resolveOpenSketch`'s own inject step). Solving WITHOUT them would either mis-map any origin/axis-
 * referencing dimension (their target entity ids would not exist) or under-constrain a sketch that
 * depends on them. `resolveOpenSketch` is the one seam a caller outside this module needs.
 */
function solved(sketch: Sketch, drag?: DragRequest): Sketch {
  const d = deps()
  if (d === null) return { ...sketch, solveStatus: null }
  if (d.wrapper === null) {
    // WO-120: WHICH null is this? 'loading' and 'unavailable' are different
    // facts and the user needs the difference: one is worth waiting for and the
    // other never will be. Severity stays 'warning' in both cases -- a
    // solverless workbench is DEGRADED, not broken (everything still works,
    // sketches just commit as drawn), and the same reasoning picked
    // var(--warning) over danger red on the status strip.
    d.notice(unsolvedDocumentNotice(resolveSolverAvailability(d)), 'warning')
    return { ...sketch, solveStatus: null }
  }
  let outcome
  try {
    outcome = solveSketchOnWrapper(d.wrapper, sketch, drag)
  } catch (err) {
    // A mapping error in the solver is a bug, not a user error -- but it must not take the sketch
    // session down with it. Named, surfaced, geometry preserved as drawn, and
    // the failed verdict replaces any stale successful status (WO-201).
    const failureMessage = err instanceof Error ? err.message : String(err)
    d.notice(workbenchText('workbenchSketchDocumentPort.theConstraintSolverFailed', { failureMessage: String(failureMessage) }), 'error')
    return {
      ...sketch,
      solveStatus: {
        dof: 0,
        conflicting: [],
        redundant: [],
        fullyDefinedEntities: sketch.solveStatus?.fullyDefinedEntities,
        solveFailed: true,
        failureMessage,
      },
    }
  }
  if (!outcome.ok) {
    d.notice(outcome.message, outcome.reason === 'conflicting' ? 'warning' : 'error')
    return { ...sketch, solveStatus: outcome.status }
  }
  return {
    ...sketch,
    entities: outcome.entities,
    dimensions: remeasureReferenceDimensions(outcome.entities, sketch.dimensions, sketch.constraints),
    solveStatus: outcome.status,
  }
}

/**
 * SKC-78: force a fresh solve of a sketch node's PERSISTED (raw, un-injected) payload, for the
 * host's open path -- `SolidsWorkbenchPage.beginPackageSketch` calls this before
 * `sketchSessionStore.begin()` even opens a session, so the status chip is never seeded from a
 * stale/wrong persisted `solveStatus` (SKC-77's after-capture: a document saved mid-bug kept
 * showing its stale DoF count until the user's first edit happened to trigger a solve; CAM's own
 * `setActiveSketch`, src/store/index.ts:8907, already makes this guarantee on every document open).
 *
 * Runs the EXACT inject -> solve -> strip round trip `commitSketch` runs on every live edit
 * (`sessionNext = injectWorkbenchOrigin(next, frame)`, `solved(...)`, `stripWorkbenchOrigin(...)`
 * before the result reaches the dag payload) -- the raw payload never carries the origin/axis
 * anchors (`commitSketch` always strips them before persisting), so solving it directly, unijected,
 * would mis-map any dimension/constraint that references them. Returns a value in the SAME shape
 * `node.payload.sketch` is always stored in (stripped), so a caller can write the result straight
 * back with no further conversion. Requires `sketchSessionStore`'s deps to already be bound (reads
 * the wrapper/notice sink through `deps()`, same as every other member here).
 */
export function resolveOpenSketch(rawSketch: Sketch, frame: PlaneFrame): Sketch {
  const resolved = stripWorkbenchOrigin(solved(injectWorkbenchOrigin(rawSketch, frame)))
  // WO-108: if the solver was not there, `solved()` warned and handed the sketch
  // straight back -- INCLUDING the persisted solveStatus this function exists to
  // distrust. Displaying that number claims a verification that never happened,
  // which is SKC-78's own defect wearing a different hat.
  //
  // This became reachable in normal use when WO-108 stopped gating Ready on the
  // constraint solver: a workbench is now usable in the window before the solver
  // lands, so a sketch really can be opened with `wrapper === null`. Null is the
  // UNKNOWN every downstream gate already handles (see solved()'s header), so the
  // chip reads "not solved" instead of a stale, confident, wrong DoF count.
  if (deps()?.wrapper == null && resolved.solveStatus !== null) {
    return { ...resolved, solveStatus: null }
  }
  return resolved
}

/**
 * WO-1864: solve a sketch node's persisted (raw) payload after the regen pass rewrote its linked
 * projected pieces to follow the model, so everything constrained to them moves in the SAME pass.
 * The same inject -> solve -> strip round trip as `resolveOpenSketch`, with the wrapper handed in
 * by the host (the regen pass runs with or without a live session) and NO notices: this runs on
 * every model change, and a solve that does not converge is reported through the persisted
 * `solveStatus` the sketch already shows, never a toast per resync. Geometry is never lost -- a
 * missing solver or a failed solve keeps the rewritten pieces where the model put them.
 */
export function solveRelinkedSketch(
  rawSketch: Sketch,
  frame: PlaneFrame,
  wrapper: SketchSessionDeps['wrapper'],
): Sketch {
  if (wrapper === null) return { ...rawSketch, solveStatus: null }
  const injected = injectWorkbenchOrigin(rawSketch, frame)
  try {
    const outcome = solveSketchOnWrapper(wrapper, injected)
    if (!outcome.ok) return stripWorkbenchOrigin({ ...injected, solveStatus: outcome.status })
    return stripWorkbenchOrigin({
      ...injected,
      entities: outcome.entities,
      dimensions: remeasureReferenceDimensions(outcome.entities, injected.dimensions, injected.constraints),
      solveStatus: outcome.status,
    })
  } catch (err) {
    const failureMessage = err instanceof Error ? err.message : String(err)
    return {
      ...rawSketch,
      solveStatus: {
        dof: 0, conflicting: [], redundant: [],
        fullyDefinedEntities: rawSketch.solveStatus?.fullyDefinedEntities,
        solveFailed: true, failureMessage,
      },
    }
  }
}

// ---- The select-tool drag ----------------------------------------------------------------------

/** The pinned point sites and the grab origin, for the life of one drag gesture. */
interface DragPlan {
  targets: Array<{ point: DragTarget['point']; orig: Vec2 }>
  grab: Vec2
}
let dragPlan: DragPlan | null = null

/** Which point sites a grab on `e` pins. Mirrors CAM's `beginSketchDrag`. */
function dragTargetsFor(e: SketchEntity, grab: Vec2, tolWorld: number): DragPlan['targets'] | null {
  if (e.kind === 'point') return [{ point: { entityId: e.id, site: 'self' }, orig: e.at }]
  if (e.kind === 'line') {
    const dStart = Math.hypot(grab.x - e.start.x, grab.y - e.start.y)
    const dEnd = Math.hypot(grab.x - e.end.x, grab.y - e.end.y)
    // Grab near an endpoint drags that endpoint alone; grabbing the body drags the line rigidly.
    if (dStart <= tolWorld && dStart <= dEnd) return [{ point: { entityId: e.id, site: 'start' }, orig: e.start }]
    if (dEnd <= tolWorld) return [{ point: { entityId: e.id, site: 'end' }, orig: e.end }]
    return [
      { point: { entityId: e.id, site: 'start' }, orig: e.start },
      { point: { entityId: e.id, site: 'end' }, orig: e.end },
    ]
  }
  if (e.kind === 'circle' || e.kind === 'arc' ||
      e.kind === 'ellipse' || e.kind === 'elliptical-arc') {
    return [{ point: { entityId: e.id, site: 'center' }, orig: e.center }]
  }
  // WO-1861: a grab on a control point of a control-point spline drags that
  // point alone (CAM's beginSketchDrag does the same).
  if (e.kind === 'spline') {
    const target = splineControlPointDragTarget(e, grab, tolWorld)
    if (target) return [target]
  }
  // Spline bodies / text have no canonical center and no whole-shape drag
  // contract here. Refusing by name beats streaming a silent no-op undo step.
  return null
}

// ---- THE PORT ----------------------------------------------------------------------------------
//
// A MODULE CONST, not a per-render object (SKC-14C do-not-redo). Everything it needs arrives through
// `sketchSessionStore`'s deps slot, published once by the page's mount effect.

export const workbenchSketchDocumentPort: SketchDocumentPort = {
  // ==== (a) Reads: data the host owns ============================================================

  // 1
  getSketch: (): Sketch | null => sketchSessionStore.getState().sketch,

  // 2. A tool click must NEVER silently no-op (ADR-0003). The workbench always enters a session
  //    with a sketch node already created on a plane (a blank document needs a plane, and planes are
  //    the host's), so this returns the open document. It returns null -- rather than inventing a
  //    plane -- when there is no session: the package then treats the click as a no-op it can
  //    explain, instead of writing geometry into a document that has nowhere to live.
  ensureSketch: (): Sketch | null => sketchSessionStore.getState().sketch,

  // 3. WO-1485: the SAME live display-units preference CAM's viewport consumes
  //    (`appSettings.displayUnits`), reached through the deps slot the page publishes -- exactly the
  //    pattern used by `getGridSpacing` below. The document is always mm; this is presentation only.
  //    The fallback keeps isolated/tests hosts (and any host before bindDeps) at mm.
  getDisplayUnits: (): Units => deps()?.getDisplayUnits?.() ?? 'mm',

  // 4. The visible workbench plane grid and the snap engine must consume the
  //    same live pitch. The fallback keeps isolated/tests hosts compatible.
  getGridSpacing: (): number => deps()?.getGridSpacing?.() ?? 10,

  // 5. CAM's fallback source remains an empty 2D-layer list in the workbench. Model geometry is
  //    supplied through resolveProjectSource below, so the package keeps one pointer owner and one
  //    hover/click identity path rather than teaching this port a second gesture engine.
  getProjectCandidates: () => [],

  resolveProjectSource: (context) => {
    const resolver = deps()?.resolveProjectSource
    return resolver === undefined
      ? {
          ok: false,
          reason: 'workbench-project-resolver-unavailable',
          message: workbenchText('workbenchSketchDocumentPort.projectWorkbenchModelGeometryIsNotReady'),
        }
      : resolver(context)
  },

  // 6
  getSelection: (): readonly string[] => sketchSessionStore.getState().selectedIds,

  // 7
  setSelection: (ids: string[]): void => {
    sketchSessionStore.setState({ selectedIds: ids })
  },

  // ==== Staged-size memory (SKC-46) =============================================================
  // 7a. Shares CAM's `liencam-ui-prefs` persist surface -- sketcher parity: one memory, both hosts.
  //     `useUiPrefs` is a plain module-singleton store (the same category as `sketchSessionStore`
  //     this file already imports directly), not a per-session DAG resource, so it does not go
  //     through `SketchSessionDeps` (that slot is documented "nothing is persisted from here").
  getLastStagedSize: (kind: 'fillet' | 'chamfer'): number | null =>
    kind === 'fillet'
      ? useUiPrefs.getState().lastFilletRadius
      : useUiPrefs.getState().lastChamferSetback,
  // 7b
  setLastStagedSize: (kind: 'fillet' | 'chamfer', value: number): void => {
    if (kind === 'fillet') useUiPrefs.getState().setLastFilletRadius(value)
    else useUiPrefs.getState().setLastChamferSetback(value)
  },

  // ==== (c) Presentation ========================================================================

  // 8. Routed to the page's BottomConsole (already mounted). The package decides WHAT to say and
  //    WHEN; the host decides where it appears.
  notice: (message: string, severity: SketchNoticeSeverity = 'info'): void => {
    deps()?.notice(message, severity)
  },

  // ==== (b) Commits =============================================================================

  // 9. THE undo adapter. Non-gesture commits (the confirm overlay's Apply, a typed draw value,
  //    Enter-to-finish a spline) open their own step here. Pointer gestures never call this: they
  //    latch `SketchUndoSink.beginGesture` in the component, which lands on the same `openStepNow`.
  beginStep: (): void => {
    openStepNow()
  },

  // 10
  append: (
    commit: ToolCommit,
    inferred: SketchConstraint[],
    opts?: { openDimensionEditor?: boolean; clearSelection?: boolean },
  ): void => {
    const s = sketchSessionStore.getState().sketch
    if (s === null) return
    const next: Sketch = {
      ...s,
      entities: [...s.entities, ...commit.entities],
      constraints: [...s.constraints, ...commit.constraints, ...inferred],
      dimensions: [...s.dimensions, ...(commit.dimensions ?? [])],
    }
    const placedDim = opts?.openDimensionEditor ? commit.dimensions?.[0] : undefined
    const result = solved(next)
    // A failed measured placement cannot become a document or undo entry.
    if (placedDim && (result.solveStatus?.solveFailed || result.solveStatus?.conflicting.length)) return
    if (placedDim && (!openStep || openStep.cmd !== null || openStep.before !== currentPayload())) openStepNow()
    if (placedDim && openStep && openStep.cmd === null && deps()) {
      dimensionPlacement = { dimId: placedDim.id, step: openStep, before: s,
        after: currentPayload()!, owner: deps()! }
      sketchSessionStore.setState({ dimEditor: { dimId: placedDim.id, isNew: true } })
    }
    commitSketch(result, opts)
    if (placedDim && !dimensionPlacement) {
      sketchSessionStore.setState({ dimEditor: { dimId: placedDim.id, isNew: true } })
    }
  },

  // 11. MODIFY tools (trim / fillet / chamfer) hand back full replacement arrays.
  replace: (next: SketchDocTransform, opts?: { clearSelection?: boolean }): void => {
    const s = sketchSessionStore.getState().sketch
    if (s === null) return
    commitSketch(solved({ ...s, ...next, dimensions: next.dimensions }), opts)
  },

  // 12. Selected entities win: flip THEIR flags as one undo step. Construction affects rendering and
  //     the profile filter, never the constraint network -- no re-solve. Returning false (the
  //     selection matched no entity) hands the decision back to the package, which then toggles its
  //     own draw-as-construction MODE.
  toggleSelectionConstruction: (): boolean => {
    const { sketch, selectedIds } = sketchSessionStore.getState()
    if (sketch === null) return false
    const flipped = toggleConstructionFlags(sketch.entities, selectedIds)
    if (!flipped) return false
    const sel = new Set(selectedIds)
    const n = sketch.entities.filter((e) => sel.has(e.id)).length
    openStepNow()
    commitSketch({ ...sketch, entities: flipped })
    // NEVER silent: a flip on a possibly off-screen selection flashes what happened.
    deps()?.notice(workbenchText('workbenchSketchDocumentPort.toggledConstructionOn', { n: String(n), value2: String(n === 1 ? 'entity' : 'entities') }), 'info')
    return true
  },

  // 13. Delete / Backspace and the MODIFY panel's Delete button share this, so it owns its own step.
  deleteSelection: (): void => {
    const { sketch, selectedIds } = sketchSessionStore.getState()
    if (sketch === null || selectedIds.length === 0) return
    // WO SKC-49: the guard now excludes the origin AND both injected axis lines -- otherwise
    // Ctrl+A/Delete removes them, cascades away every axis-referencing dimension, and the anchor
    // silently resurrects (undefined-of-them) at the next re-inject with the dims gone.
    const anchorSelected = selectedIds.some(isInjectedSketchAnchorId)
    const deletableIds = selectedIds.filter((id) => !isInjectedSketchAnchorId(id))
    if (deletableIds.length === 0) {
      deps()?.notice(workbenchText('workbenchSketchDocumentPort.originAxisAnchorsCannotBeDeleted'), 'warning')
      return
    }
    if (anchorSelected) {
      deps()?.notice(workbenchText('workbenchSketchDocumentPort.originAxisAnchorsWereExcludedFromDelete'), 'info')
    }
    // THE one delete-cascade (src/lib/sketch/deleteSelection.ts) -- removes the entities and every
    // constraint/dimension that references them. Forking it here is exactly the divergence this
    // program keeps deleting.
    const r = deleteFromSketch(sketch, deletableIds)
    if (!r) {
      // Ids matched nothing in the document (a stale selection). Drop them from the selection and
      // open NO undo step -- a no-edit must not cost the user a Ctrl+Z.
      const stale = new Set(selectedIds)
      sketchSessionStore.setState({ selectedIds: selectedIds.filter((x) => !stale.has(x)) })
      return
    }
    openStepNow()
    const surviving = new Set<string>(r.entities.map((e) => e.id))
    commitSketch(solved({ ...sketch, ...r }))
    sketchSessionStore.setState({ selectedIds: selectedIds.filter((id) => surviving.has(id)) })
  },

  // ==== (b) Select-tool drag (the host solves via temporary constraints) =========================

  // 14. Returns false when the host refuses the drag; the component then ignores the gesture and
  //     `beforeMutate` never fires. Every refusal below is BY NAME.
  dragBegin: (entityId: string, grab: Vec2, tolWorld: number, beforeMutate: () => void): boolean => {
    const { sketch } = sketchSessionStore.getState()
    if (sketch === null) return false
    const e = sketch.entities.find((x) => x.id === entityId)
    if (e === undefined) return false

    // Grounded geometry is immovable by definition.
    const grounded = sketch.constraints.some(
      (c) => c.kind === 'fix' && (c.entityId === entityId || c.point?.entityId === entityId),
    )
    if (grounded) return false

    const status = sketch.solveStatus
    // status null = never solved (UNKNOWN). The gate must not refuse off a status that does not
    // exist -- the drag solve enforces the constraint network either way.
    if (status !== null && status.conflicting.length > 0) return false
    if (status !== null && status.solveFailed) return false
    if (status !== null && status.dof === 0) return false // fully defined: nothing to drag

    const targets = dragTargetsFor(e, grab, tolWorld)
    if (targets === null) return false // unsupported kind, refused by name (see dragTargetsFor)

    // ONE undo step for the whole gesture. Opened HERE, after every refusal gate has passed and
    // immediately before the first document write -- exactly the contract ports.ts describes.
    beforeMutate()
    dragPlan = { targets, grab }
    return true
  },

  // 15
  dragMove: (world: Vec2): void => {
    const plan = dragPlan
    const s = sketchSessionStore.getState().sketch
    if (plan === null || s === null) return
    const dx = world.x - plan.grab.x
    const dy = world.y - plan.grab.y
    const drag: DragRequest = {
      targets: plan.targets.map((t) => ({ point: t.point, to: { x: t.orig.x + dx, y: t.orig.y + dy } })),
    }
    // Synchronous. CAM debounces because its solve crosses a worker boundary; this one does not.
    commitSketch(solved(s, drag))
  },

  // 16. Settle on the document's own constraint network (drop = adopt), exactly like CAM's
  //     `endSketchDrag`: the temporary drag pins are soft (planegcs tag -1) and must not survive.
  dragEnd: (constraint): void => {
    const s = sketchSessionStore.getState().sketch
    if (dragPlan === null) return
    dragPlan = null
    if (s !== null) commitSketch(solved(constraint ? appendDragSnapConstraint(s, constraint) : s))
    openStep = null // the gesture is over; the next one snapshots afresh
  },

  // ==== (b) Dimension labels ====================================================================

  // 17. Pure display data for a plain move -- never a solve. The canvas leader-line drag and the DOM
  //     value-label drag share this; both are one gesture, so both extend the single open step.
  //     SKC-56: an angle dim's label crossing into a DIFFERENT sector is the one exception -- it
  //     re-derives the driven value too (same helper the CAM store's updateDimensionLabel uses, so
  //     the two hosts can never diverge) and runs a REAL solve so the geometry catches up (design
  //     point 3: "then solves"); a same-sector move or any non-angle dim stays labelAnchor-only.
  moveDimLabel: (dimId: string, anchor: Vec2): void => {
    const s = sketchSessionStore.getState().sketch
    if (s === null) return
    const dim = s.dimensions.find((d) => d.id === dimId)
    const valueOverride = dim ? angleLabelDragValueOverride(s.entities, dim, anchor) : null
    const next: Sketch = {
      ...s,
      dimensions: s.dimensions.map((d) =>
        d.id === dimId
          // SKC-58B: a sector crossing rewrites value AND the reversed-operand
          // orientation together (the far value is only no-motion with reverseB).
          ? { ...d, labelAnchor: anchor,
              ...(valueOverride !== null
                ? { value: valueOverride.value, reverseB: valueOverride.reverseB }
                : null) }
          : d
      ),
    }
    commitSketch(valueOverride !== null && dim?.driving ? solved(next) : next)
  },

  // 18
  openDimEditor: (dimId: string): void => {
    sketchSessionStore.setState({ dimEditor: { dimId, isNew: false } })
  },

  // ==== (a)/(b) Live text edit: a document cursor, not tool state ================================
  //
  // B-03: the part editor's Text tool. A click places an EMPTY text entity and opens the live
  // in-canvas edit; `SketchTextInput` mounts on `textEditId` and takes the keyboard, so letters type
  // into the text and never reach the shortcut map. Same semantics as CAM's placeSketchTextEntity /
  // commitSketchTextEdit / cancelSketchTextEdit (src/store/index.ts):
  //   * Enter or click-away commits. An empty fresh placement is removed, with a notice.
  //   * Esc on a fresh placement with typed text commits it (typed work is never thrown away);
  //     Esc on an untyped placement removes it; Esc on an existing text reverts it.
  //   * Place + type is ONE undo step; an edit that changes nothing costs no undo step.
  // Live keystrokes write the document through `commitSketch` with no step open (see writeTextLive);
  // the one undo step is recorded at commit, from the payload the edit started on.
  //
  // Attach-to-path PICKING stays NAMED INERT: the part editor's card has no "Attach to path" button,
  // so nothing ever arms a pick. Text placed ON a curve still binds at placement (placeText's onPath).

  // 19
  getTextEditId: (): string | null => sketchSessionStore.getState().textEditId,
  // 20
  getPickPathForTextId: (): string | null => null,
  // 21. Double-click a placed text: open its live edit, caret at the end.
  editText: (entityId: string): void => {
    const st = sketchSessionStore.getState()
    const ent = st.sketch?.entities.find((e) => e.id === entityId)
    const before = currentPayload()
    if (ent === undefined || ent.kind !== 'text' || before === null || st.sketchNodeId === null) return
    if (st.textEditId !== null && st.textEditId !== entityId) workbenchSketchDocumentPort.commitTextEdit()
    textEdit = { id: entityId, nodeId: st.sketchNodeId, isNew: false, before, original: ent }
    sketchSessionStore.setState({ textEditId: entityId, textCaretIndex: ent.text.length })
    repaintTextEdit()
  },
  // 22. Enter / click-away.
  commitTextEdit: (): void => {
    const te = textEdit
    const st = sketchSessionStore.getState()
    textEdit = null
    if (st.textEditId === null) return
    sketchSessionStore.setState({ textEditId: null, textCaretIndex: null })
    if (te === null || st.sketch === null || st.sketchNodeId !== te.nodeId) { repaintTextEdit(); return }
    const ent = st.sketch.entities.find((e) => e.id === te.id)
    if (te.isNew && (ent === undefined || ent.kind !== 'text' || isDegenerateText(ent.text, ent.height))) {
      // A fresh placement left empty: remove it. Nothing was recorded, so no undo step either.
      writeTextLive({ ...st.sketch, entities: st.sketch.entities.filter((e) => e.id !== te.id) })
      deps()?.notice(operatorText('index603'), 'info')
      return
    }
    if (!te.isNew && JSON.stringify(ent) === JSON.stringify(te.original)) { repaintTextEdit(); return }
    // ONE undo step from where the edit started to where it ended.
    if (dimensionPlacement) settleWorkbenchDimensionPlacement(dimensionPlacement.dimId, true)
    openStep = { nodeId: te.nodeId, before: te.before, cmd: null }
    commitSketch(st.sketch)
    openStep = null
  },
  // 23. Esc.
  cancelTextEdit: (): void => {
    const te = textEdit
    const st = sketchSessionStore.getState()
    if (st.textEditId === null) return
    if (te === null || st.sketch === null || st.sketchNodeId !== te.nodeId) {
      textEdit = null
      sketchSessionStore.setState({ textEditId: null, textCaretIndex: null })
      repaintTextEdit()
      return
    }
    const ent = st.sketch.entities.find((e) => e.id === te.id)
    if (te.isNew) {
      if (ent !== undefined && ent.kind === 'text' && !isDegenerateText(ent.text, ent.height)) {
        workbenchSketchDocumentPort.commitTextEdit() // typed work is kept
        return
      }
      textEdit = null
      sketchSessionStore.setState({ textEditId: null, textCaretIndex: null })
      writeTextLive({ ...st.sketch, entities: st.sketch.entities.filter((e) => e.id !== te.id) })
      deps()?.notice(operatorText('index603'), 'info')
      return
    }
    textEdit = null
    sketchSessionStore.setState({ textEditId: null, textCaretIndex: null })
    const orig = te.original
    writeTextLive(orig === null ? st.sketch
      : { ...st.sketch, entities: st.sketch.entities.map((e) => (e.id === orig.id ? orig : e)) })
  },
  // 24
  cancelPickTextPath: (): void => {},
  // 25. A Text-tool click: an EMPTY text at `at` (on `onPath` when the click was near a curve), its
  //     live edit open with the caret at 0. The tool card's options seed it.
  placeText: (
    at: Vec2, onPath: SketchEntity | null, pathOffsetMm: number, pathAlign: TextPathAlign,
    construction: boolean,
  ): void => {
    const st = sketchSessionStore.getState()
    const before = currentPayload()
    if (st.sketch === null || st.sketchNodeId === null || before === null) return
    if (st.textEditId !== null) workbenchSketchDocumentPort.commitTextEdit()
    const live = sketchSessionStore.getState().sketch
    const beforeNow = currentPayload()
    if (live === null || beforeNow === null) return
    const c = useCamStore.getState()
    const id = crypto.randomUUID()
    const entity: SketchTextEntity = {
      id,
      kind: 'text',
      construction,
      at: { x: at.x, y: at.y },
      text: '',
      height: c.sketchTextHeight,
      rotation: (c.sketchTextRotationDeg * Math.PI) / 180,
      fontStyle: c.sketchTextStyle,
      fontFamily: c.sketchTextStyle === 'outline' && c.sketchTextFontFamily !== DEFAULT_FONT_FAMILY
        ? c.sketchTextFontFamily : undefined,
      ...(c.sketchTextMirrored ? { mirrored: true } : {}),
      ...(c.sketchTextLetterSpacing ? { letterSpacingMm: c.sketchTextLetterSpacing } : {}),
      ...(onPath ? { pathId: onPath.id, pathOffsetMm, pathFlip: false, pathAlign } : {}),
    }
    textEdit = { id, nodeId: st.sketchNodeId, isNew: true, before: beforeNow, original: null }
    // the edit id goes first, so the very first paint already shows the text as being edited
    sketchSessionStore.setState({ textEditId: id, textCaretIndex: 0, selectedIds: [] })
    writeTextLive({ ...live, entities: [...live.entities, entity] })
  },
  // 26
  bindTextPath: (): void => {},

  // ==== (a)/(b) Block edit-in-place (SKC-BLOCKS Stage 4): a document cursor, mirrors live text edit
  // above -- and, like it, funnels through the SAME `commitSketch`/`openStepNow` write path every
  // other command in this file uses. Session bookkeeping (the reactive blockEditId + ghost-outerIds
  // pair, and the private meta/return-snapshot pair finish/cancel need) lives on
  // `sketchSessionStore` -- see its beginBlockEditSession/endBlockEditSession/getBlockEditMeta/
  // getBlockEditReturnSketch. Mirrors CAM's beginSketchBlockEdit/finishSketchBlockEdit/
  // cancelSketchBlockEdit (src/store/index.ts) member-for-member, adapted to this host's
  // synchronous single write path instead of a solver-worker round trip.

  // 27
  getBlockEditId: (): string | null => sketchSessionStore.getState().blockEditId,

  // 28. Double-click (or context-menu "Edit block"): detach the block into its world members as a
  //     live session, selecting the detached members. No-op for a non-block id (refused by name via
  //     a notice) or while a session is already open (mirrors CAM's own re-entry no-op: a second
  //     begin would clobber the captured return snapshot).
  beginBlockEdit: (entityId: string): void => {
    const s = sketchSessionStore.getState()
    if (s.sketch === null || s.blockEditId !== null) return
    const res = beginBlockEditPure(s.sketch, entityId)
    if (!res.ok) {
      deps()?.notice(res.message, 'warning')
      return
    }
    const returnSketch = s.sketch
    openStepNow()
    commitSketch(solved(res.sketch))
    sketchSessionStore.beginBlockEditSession(entityId, res.meta, returnSketch)
    sketchSessionStore.setState({ selectedIds: res.memberIds })
    deps()?.notice(
      workbenchText('workbenchSketchDocumentPort.editingBlockEditItsMembersThenFinish', { value1: String(res.meta.name ? ` "${res.meta.name}"` : '') }),
      'info',
    )
  },

  // 29. Finalize: re-group the CURRENT members (everything not in the captured outerIds -- so
  //     entities newly drawn in the session are absorbed too) back into ONE block with the SAME id
  //     and frame (no jump, no identity loss). Refuses by name (cross-boundary / nested), leaving
  //     the session OPEN so the user can fix the flagged constraint/dimension and try Finish again
  //     (ADR-0003 -- never silently discard the edit or force-close the session).
  finishBlockEdit: (): void => {
    const s = sketchSessionStore.getState()
    const meta = sketchSessionStore.getBlockEditMeta()
    if (s.blockEditId === null || meta === null || s.sketch === null) return
    const res = finishBlockEditPure(s.sketch, meta)
    if (!res.ok) {
      deps()?.notice(res.message, 'warning')
      return
    }
    openStepNow()
    commitSketch(solved(res.sketch))
    sketchSessionStore.endBlockEditSession()
    sketchSessionStore.setState({ selectedIds: res.deleted ? [] : [meta.blockId] })
  },

  // 30. Revert-and-finish (Esc / the banner's Cancel): restore the pre-edit block VERBATIM as ONE
  //     forward undo step -- never a history pop (the begin already opened its own step, and Undo
  //     must still be able to step back through it, exactly like cancelSketchTextEdit's in-place
  //     revert / CAM's cancelSketchBlockEdit).
  cancelBlockEdit: (): void => {
    const s = sketchSessionStore.getState()
    const meta = sketchSessionStore.getBlockEditMeta()
    if (s.blockEditId === null || s.sketch === null) return
    const ret = sketchSessionStore.getBlockEditReturnSketch()
    openStepNow()
    commitSketch(solved(ret ?? s.sketch))
    sketchSessionStore.endBlockEditSession()
    sketchSessionStore.setState({ selectedIds: meta ? [meta.blockId] : [] })
  },
}

/** Re-read the session's sketch from the dag. Called by the page after undo/redo/regen, whose
 *  writes go through `CommandHistory` and therefore bypass `commitSketch`'s store mirror. Without
 *  this, Ctrl+Z would restore the payload and leave the viewport painting the pre-undo geometry. */
export function syncSketchSessionFromDag(): void {
  const d = deps()
  const { active, sketchNodeId, frame } = sketchSessionStore.getState()
  if (!active || d === null || sketchNodeId === null) return
  if (frame === null) {
    d.notice(workbenchText('workbenchSketchDocumentPort.sketchResyncRefusedTheActiveWorkbenchSketchHasNo'), 'error')
    return
  }
  const payload = d.dag.getNode(sketchNodeId)?.payload
  const sketch = payload?.sketch as Sketch | undefined
  if (sketch !== undefined) {
    sketchSessionStore.setState({ sketch: injectWorkbenchOrigin(sketch, frame) })
  }
}

// WO UI-50C-R3 MAJOR 2: SKETCH_DOCUMENT_PORT_MEMBER_COUNT (a hand-pinned `27`) was removed here --
// the binding contract forbids a pinned count or hand-listed member names as the completeness
// mechanism (a concurrent port-growing WO like SKC-46 guarantees a false conflict on the literal --
// this is that exact collision, hit and resolved per the contract at UI-50C-R6 assembly: SKC-46's
// substantive staged-size-memory feature (7a/7b above) merges in untouched, only the pinned-count
// bookkeeping is dropped). `workbenchSketchMount.test.ts` now derives
// `Object.keys(workbenchSketchDocumentPort)` at test runtime instead. Completeness for the
// DIMENSION-writing subset of members is independently proven by `dimensionWritePathCensus.test.ts`,
// which AST-sweeps this file for every `dimensions:` site and keys each hit to its real enclosing
// function name (== the live port member name, for a port-object property) -- a renamed or
// newly-added dimension-writing member fails THAT census by name, with no dependency on a count.
