// WO-3310: the one seam between the New UI's Model screens and the Model runtime. The screens
// (switcher, Features, Bodies, Parameters, history chips, feature card) read a ModelSnapshot and
// call ModelActions; they never reach into the page. Until WO-3300 lifts the page's handlers into
// registry commands, the port reads the live dag and history through window.__solidsWorkbenchHooks
// and offers no actions (a row draws read-only; a control with no action behind it is not drawn).
// The runtime replaces it with `setModelPort`.
import { useSyncExternalStore } from 'react'
import { featureDisplayName } from '../../lib/operatorLabels'
import { isGenesisNodeId, shownFeatureStatus, type DagNodeKind, type RollbackMarker } from '../../doc'
import { useModelSelectionBridge } from '../../store/modelSelectionBridge'
import type { MessageKey } from '../../notices/types'
import type { Quantity, UnitPrefs } from '../../lib/units/types'
import type { IconId } from '../../commands/types'
import type { ViewPreset } from '../../components/kit'
import type { ShadingMode } from '../../types'
import type { SavedCamera } from '../../types/designDoc'
import type { HandleSpec } from '../../components/model3d/inview/handleSpec'

export interface FeatureRow {
  readonly id: string
  readonly kind: DagNodeKind
  readonly name: string
  /** This feature's own suppress flag. */
  readonly suppressed: boolean
  /** Suppressed by a feature it consumes. */
  readonly inheritedSuppressed: boolean
  readonly rolledBack: boolean
  readonly hidden: boolean
  readonly degraded: boolean
  /** An origin datum the document always has; the 'start' marker sits below these. */
  readonly genesis: boolean
  /** One short word at the row's right (a sketch's plane: "base", "top face"). */
  readonly meta?: string
  /** The tool's icon id (extrude, fillet, ...), for its history chip; else the kind's. */
  readonly icon?: IconId
  /** M3-B6: the folder the row is filed in (the shipped tree's feature folders), or none. */
  readonly folderId?: string
  /** M3-B6: a reference image whose scale can be calibrated now (its scale is not locked). */
  readonly calibrate?: boolean
  /** M3-B6: a feature that makes a body the Export window can take. */
  readonly exportable?: boolean
  /** M3-B6: a sketch or plane whose face is gone, which Reattach puts on a picked face. */
  readonly reattach?: boolean
  /** Part configurations: the steps this one uses (a step switched off takes it with it). */
  readonly consumes?: readonly string[]
}

export interface BodyRow {
  readonly id: string
  readonly name: string
  readonly visible: boolean
  /** One short word at the row's right (the body's material). */
  readonly meta?: string
  /** M3-B6: the body has a row in the CAM workspaces (Show in CAM can select it there). */
  readonly inCam?: boolean
  /** M3-B6: the body's display colour (#rrggbb), when the runtime gives one. */
  readonly color?: string
}

/** M3-B6: one of the model's feature folders. */
export interface FolderRow {
  readonly id: string
  readonly name: string
}

export interface ParameterRow {
  readonly name: string
  readonly expression: string | undefined
  readonly value: number | undefined
}

/** One value of a running feature, as the card draws it. The runtime lists the fields of the tool
 *  (Extrude: Profile, Direction, Up to, Type, Distance, ...) and takes edits through `setField`.
 *  A pick field (`reference`) is active (waiting for picks now), filled or empty (spec 6.5); only
 *  one is active at a time, and pressing a filled one makes it active (`activateField`). */
export type CardField =
  | { readonly kind: 'reference'; readonly id: string; readonly label: string; readonly value: string | null; readonly placeholder: string; readonly count?: number; readonly active?: boolean }
  | { readonly kind: 'choice'; readonly id: string; readonly label: string; readonly value: string; readonly options: readonly { readonly value: string; readonly label: string }[] }
  | { readonly kind: 'select'; readonly id: string; readonly label: string; readonly value: string; readonly options: readonly { readonly value: string; readonly label: string }[] }
  | {
    readonly kind: 'number'; readonly id: string; readonly label: string; readonly value: number | null; readonly quantity: Quantity; readonly precision?: number; readonly unitPrefs?: UnitPrefs
    /** B-04: the field also takes a parameter name or a formula (`setFieldFormula`). */
    readonly drivable?: boolean
    /** B-04: the formula that drives the value now, if any. */
    readonly expression?: string
  }
  | { readonly kind: 'toggle'; readonly id: string; readonly label: string; readonly on: boolean }

export interface CardSection {
  readonly id: string
  readonly caption: string
  /** One line of the section's values, shown open or closed ("distance, one side"). */
  readonly summary?: string
  readonly open?: boolean
  readonly fields: readonly CardField[]
}

/** The feature being made or edited now; it replaces the Properties card until OK or Cancel. */
export interface RunningFeature {
  readonly kind: string
  readonly mode: 'create' | 'edit'
  /** The feature being edited (its history chip is the current one). */
  readonly featureId?: string
  readonly titleKey: MessageKey
  /** What the tool waits for now ("Pick a face"), drawn in the one prompt bar at the top centre of
   *  the view; absent while the tool waits for nothing. */
  readonly prompt?: string
  readonly step?: { readonly index: number; readonly count: number }
  /** The tool's fields in sections, from the runtime's opschema; none before the runtime lists them. */
  readonly sections?: readonly CardSection[]
  /** The tool's icon id from the LienCAM icon source. */
  readonly icon?: IconId
  /** The card's overflow (⋯) menu: the runtime's own commands for this feature, run by `cardMenu`. */
  readonly menu?: readonly { readonly id: string; readonly label: string }[]
  /** Why OK cannot run now: a reason the app already gives (rule 11), never a new one. Absent = OK is ready. */
  readonly applyBlocked?: MessageKey
  /** In-view handles (components/model3d/inview): the values the view lets the operator drag or type
   *  beside the geometry; the same values as the card's fields. Optional: absent = none. */
  readonly handles?: readonly HandleSpec[]
}

/** How the runtime draws the Model view now: the Show card's Look and view aids read it. */
export interface ModelDisplay {
  readonly mode: ShadingMode
  /** Reflection stripes on the bodies (display only). */
  readonly zebra?: boolean
  /** Curvature colours on the bodies (display only). */
  readonly curvature?: boolean
  /** What hide and isolate can act on now: the selected faces and bodies, whether an isolate is on,
   *  and whether anything is hidden or isolated (Show all brings it back). */
  readonly visibility?: { readonly faces: number; readonly bodies: number; readonly isolate: boolean; readonly hidden: boolean }
}

export interface ModelSnapshot {
  /** The view's display state; absent until a runtime publishes one. */
  readonly display?: ModelDisplay
  readonly features: readonly FeatureRow[]
  readonly marker: RollbackMarker
  readonly bodies: readonly BodyRow[]
  readonly parameters: readonly ParameterRow[]
  /** M3-B6: the feature folders, in the shipped tree's order (absent before a runtime lists them). */
  readonly folders?: readonly FolderRow[]
  readonly selectedId: string | null
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly running: RunningFeature | null
  /** M3-B6 (audit A11): the model is still opening (no runtime yet, its geometry kernel booting, or
   *  an opened project's first rebuild running), so empty lists are not yet known to be empty. */
  readonly loading?: boolean
}

/** Everything a Model screen may ask the runtime to do. Each is optional: the runtime supplies
 *  the ones it has, and a screen draws the control only when its action exists. */
/** Why a step cannot move there: it would go above a step it uses, below a step that uses it, or
 *  above the start of the history. */
export type StepMoveBlock = { readonly kind: 'uses' | 'usedBy'; readonly name: string } | { readonly kind: 'start' }

export interface ModelActions {
  select?(id: string): void
  clearSelection?(): void
  /** Exit the current tool/pick, returning whether an action owned this exit. */
  cancelAction?(): boolean
  toggleSuppress?(id: string): void
  toggleHidden?(id: string): void
  moveMarker?(marker: RollbackMarker): void
  editFeature?(id: string): void
  toggleBodyVisible?(id: string): void
  undo?(): void
  redo?(): void
  apply?(): void
  cancel?(): void
  /** Edit one field of the running feature; the value is a string, a number, a boolean or null (cleared). */
  setField?(id: string, value: string | number | boolean | null): void
  /** B-04: bind a parameter name or formula to a number field (null clears it, keeping the value).
   *  Returns null when taken, or the sentence that says why not. */
  setFieldFormula?(id: string, text: string | null): string | null
  /** Make a pick field the active one (it waits for picks). */
  activateField?(id: string): void
  /** Show the result in the view before OK (the card footer's Preview). */
  preview?(): void
  /** Run one item of the card's overflow menu. */
  cardMenu?(id: string): void
  /** The view: turn the camera to a standard view, read its orientation (camera to world, [x, y, z, w]),
   *  frame the bodies shown, and change how the view draws. */
  setCameraView?(view: ViewPreset): void
  cameraQuaternion?(): readonly [number, number, number, number] | null
  fitView?(): void
  /** Design tree (11-01): the camera as it is now, for a named view; and put a saved one back. */
  cameraState?(): SavedCamera | null
  setCameraState?(camera: SavedCamera): void
  setDisplay?(change: Partial<Pick<ModelDisplay, 'mode' | 'zebra' | 'curvature'>>): void
  /** Hide the selected faces; isolate the selection (or end the isolate); show everything again. */
  hideSelectedFaces?(): void
  isolateSelection?(): void
  showAll?(): void
  /** M3-B6: the actions the shipped feature tree's and Bodies list's row menus had. A feature: the
   *  names of the features that consume it (removed with it), delete it with them, file it in a
   *  folder (null takes it out), make a folder (its id), calibrate a reference image. A body: select
   *  its row in CAM and go there, open the Export window on the model, set its colour, dispose it,
   *  isolate it. */
  dependentsOf?(id: string): readonly string[]
  deleteFeature?(id: string): void
  /** Feature tree audit (11-04): move a step to just before or after another step, in one undo
   *  step; and whether that move is allowed (null) or what stops it (a step it uses or that uses it,
   *  or the start of the history). */
  moveStep?(id: string, nextTo: string, side: 'before' | 'after'): void
  moveStepCheck?(id: string, nextTo: string, side: 'before' | 'after'): StepMoveBlock | null
  /** Feature tree rename (the owner 11-04): the name a step shows; the caller has refused an empty or
   *  duplicate name (stepNameRefusal). */
  renameStep?(id: string, name: string): void
  moveToFolder?(id: string, folderId: string | null): void
  createFolder?(name: string): string | undefined
  /** Design redo step 5: a folder's own menu in the Steps tree and the timeline: rename it, remove it
   *  (its steps stay, out of any folder), switch all its steps off or on (one undo step). */
  renameFolder?(folderId: string, name: string): void
  deleteFolder?(folderId: string): void
  toggleFolderSuppress?(folderId: string): void
  calibrate?(id: string): void
  reattachFace?(id: string): void
  /** More than one way in (11-02): Extrude, opened on this sketch (its right-click; the ribbon is the other way). */
  extrudeSketch?(id: string): void
  showBodyInCam?(id: string): void
  exportModel?(): void
  setBodyColor?(id: string, color: string): void
  disposeBody?(id: string): void
  isolateBody?(id: string): void
}

export interface ModelPort {
  snapshot(): ModelSnapshot
  subscribe(listener: () => void): () => void
  readonly actions: ModelActions
}

export const EMPTY_SNAPSHOT: ModelSnapshot = Object.freeze<ModelSnapshot>({
  features: [], marker: { kind: 'end' }, bodies: [], parameters: [], selectedId: null, canUndo: false, canRedo: false, running: null,
})

const OPENING_SNAPSHOT: ModelSnapshot = Object.freeze<ModelSnapshot>({ ...EMPTY_SNAPSHOT, loading: true })

/** Where the rollback marker sits among the rows: the number of rows above it (0..rows). One
 *  definition for the Features list and the history chips, matching markerInsertIndex in the doc. */
export function markerIndex(rows: readonly Pick<FeatureRow, 'id' | 'genesis'>[], marker: RollbackMarker): number {
  if (marker.kind === 'end') return rows.length
  if (marker.kind === 'start') {
    let n = 0
    while (n < rows.length && rows[n].genesis) n++
    return n
  }
  const at = rows.findIndex(r => r.id === marker.nodeId)
  return at === -1 ? rows.length : at + 1
}

/** The marker that rolls back to just after row `index` (the last row is the end, never 'after' it). */
export function markerAfterRow(rows: readonly Pick<FeatureRow, 'id'>[], index: number): RollbackMarker {
  return index >= rows.length - 1 ? { kind: 'end' } : { kind: 'after', nodeId: rows[index].id }
}

type Hooks = NonNullable<typeof window.__solidsWorkbenchHooks>

/** Read the live dag, history, parameters and Bodies list of the hosted page; null with none mounted. */
export function readHostedSnapshot(hooks: Hooks | undefined, selectedId: string | null): ModelSnapshot {
  if (hooks === undefined) return EMPTY_SNAPSHOT
  const { dag, history, paramTable } = hooks
  const rolledBack = new Set(dag.rolledBackIds())
  const features: FeatureRow[] = []
  for (const id of dag.featureOrder()) {
    const node = dag.getNode(id)
    if (node === undefined || node.kind === 'parameter' || node.kind === 'body') continue
    features.push({
      id,
      kind: node.kind,
      name: featureDisplayName(id, node.payload),
      suppressed: dag.isSuppressed(id),
      inheritedSuppressed: dag.isEffectivelySuppressed(id) && !dag.isSuppressed(id),
      rolledBack: rolledBack.has(id),
      hidden: node.hidden,
      // P2-15 (owner 11-22, #1860): the needs-repair dot also marks a step the last regen could not
      // rebuild because a face or edge it uses is gone (and a step an earlier failure stranded).
      degraded: node.degraded || (hooks.scheduler !== undefined && shownFeatureStatus(hooks.scheduler.statusOf(id), hooks.scheduler.diagnosticsOf(id)) === 'degraded'),
      genesis: isGenesisNodeId(id),
      consumes: node.consumes,
    })
  }
  const bodies = (hooks.getExportBodies?.() ?? []).map(b => ({ id: b.id, name: b.name, visible: b.visible }))
  const parameters = paramTable.names().map(name => ({ name, expression: paramTable.expressionOf(name), value: paramTable.valueOf(name) }))
  return { features, marker: dag.getRollbackMarker(), bodies, parameters, selectedId, canUndo: history.canUndo(), canRedo: history.canRedo(), running: null }
}

const POLL_MS = 100

/** Today's page has no change signal for its dag, so the port polls (the shipped tree does the
 *  same). One poller serves every subscriber and tells all of them when the snapshot changed since
 *  the last tell; reading `snapshot()` only refreshes the cached snapshot and never swallows a change. */
export function createHostedModelPort(select: () => string | null): ModelPort {
  let last = EMPTY_SNAPSHOT
  let key = JSON.stringify(last)
  let told = key
  const read = () => {
    const hooks = window.__solidsWorkbenchHooks
    // M3-B6 (audit A11): no runtime has published its model yet, so the model is still opening
    const next = hooks === undefined ? OPENING_SNAPSHOT : readHostedSnapshot(hooks, select())
    const nextKey = JSON.stringify(next)
    if (nextKey !== key) { last = next; key = nextKey }
    return key
  }
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setInterval> | undefined
  const tick = () => {
    const now = read()
    if (now === told) return
    told = now
    for (const l of [...listeners]) l()
  }
  return {
    snapshot: () => { read(); return last },
    subscribe(listener) {
      listeners.add(listener)
      if (timer === undefined) { told = read(); timer = setInterval(tick, POLL_MS) }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && timer !== undefined) { clearInterval(timer); timer = undefined }
      }
    },
    actions: {},
  }
}

let current: ModelPort | undefined
const swaps = new Set<() => void>()

/** The runtime (WO-3300) installs its own port; returns the undo. */
export function setModelPort(port: ModelPort | undefined): () => void {
  const before = current
  current = port
  for (const l of [...swaps]) l()
  return () => { if (current === port) setModelPort(before) }
}

export function modelPort(): ModelPort {
  if (current === undefined) {
    current = createHostedModelPort(() => useModelSelectionBridge.getState().selectedBodyId)
  }
  return current
}

/** The model snapshot, re-read when the port says it changed. */
export function useModelSnapshot(): ModelSnapshot {
  return useSyncExternalStore(
    listener => {
      swaps.add(listener)
      const off = modelPort().subscribe(listener)
      return () => { swaps.delete(listener); off() }
    },
    () => modelPort().snapshot(),
  )
}

export function useModelActions(): ModelActions {
  useSyncExternalStore(
    listener => { swaps.add(listener); return () => { swaps.delete(listener) } },
    () => modelPort(),
  )
  return modelPort().actions
}
