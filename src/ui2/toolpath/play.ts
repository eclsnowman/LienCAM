// M3 B7: Simulate folds into Toolpath as Play mode (the ruling, 10-30: one click on the
// operation being edited plays it in place; Play mode runs the whole job). Play is the simulate
// workspace, which the Toolpath tab covers, so the one SimulationPanel clock plays it: the engine
// plays the selected operation, or every enabled one when nothing is selected
// (selectEnabledOperations). This file remembers what is playing and starts playback once the
// strip's frames are what was asked for.
import { textFor } from '../../i18n'
import { useCamStore } from '../../store'
import type { Operation } from '../../types'
import { getSimSnapshot, simActions, subscribeSim, useSimSnapshot } from '../../components/simulation/simController'
import { enterWorkspace } from '../shell/workspaces'
import { selectOperation } from './actions'

/** What Play is playing: one operation (its card stays open), or the whole job (the selection it
 *  cleared comes back on exit). */
type PlayScope =
  | { readonly kind: 'operation'; readonly opId: string }
  | { readonly kind: 'job'; readonly restoreOpId: string | null }

let scope: PlayScope | null = null
let stopWaiting: (() => void) | null = null

function setScope(next: PlayScope | null): void {
  scope = next
}

export function getPlayScope(): PlayScope | null { return scope }

/** How long playback waits for the frames to be built before leaving the press to the operator. */
const PLAY_WAIT_MS = 30_000

/** What the engine plays (selectEnabledOperations, which a screen may not import): the enabled
 *  operations, or only the selected one. */
function playedOperations(operations: readonly Operation[], activeId: string | null): readonly Operation[] {
  const enabled = operations.filter(op => op.enabled)
  return activeId ? enabled.filter(op => op.id === activeId) : enabled
}

/** The operations the engine will play for the active setup, in order: the ones that have moves. */
function expectedIds(): readonly string[] | null {
  const { project } = useCamStore.getState()
  const setup = project.setups.find(s => s.id === project.activeSetupId)
  if (!setup) return []
  const played = playedOperations(setup.operations, project.activeOperationId)
  // one still being generated would rebuild the frames and send the clock back to the start
  if (played.some(op => op.status === 'computing' || op.status === 'pending')) return null
  return played.filter(op => (op.toolpathMoves?.length ?? 0) > 0).map(op => op.id)
}

function framesMatch(): boolean {
  const sim = getSimSnapshot()
  if (!sim.armed || sim.idle) return false
  const want = expectedIds()
  return want !== null && want.length > 0 && sim.ops.length === want.length && sim.ops.every((seg, i) => seg.id === want[i])
}

/** Rewind and play as soon as the strip's frames are the asked-for operations; a later press
 *  replaces an earlier wait. */
function playWhenReady(): void {
  stopWaiting?.()
  const start = () => {
    if (!framesMatch()) return false
    const act = simActions()
    if (!act) return false
    act.rewind()
    act.play()
    return true
  }
  // the store settles first (selection, generation), then the panel rebuilds its frames
  const unsubSim = subscribeSim(() => { if (start()) done() })
  const unsubStore = useCamStore.subscribe(() => { if (start()) done() })
  const timer = setTimeout(() => done(), PLAY_WAIT_MS)
  function done(): void {
    unsubSim()
    unsubStore()
    clearTimeout(timer)
    if (stopWaiting === done) stopWaiting = null
  }
  stopWaiting = done
  queueMicrotask(() => { if (stopWaiting === done && start()) done() })
}

/** Play shows the cut (first-time-user review): stock removal comes on as Play starts, unless the
 *  operator turned it off in Play this session. */
let stockOffByOperator = false
function showStockRemoval(): void {
  const store = useCamStore.getState()
  if (!stockOffByOperator && !store.viewer.stockSimEnabled) store.setStockSimEnabled(true)
}

/** An operation never generated is generated first (rule 11: Play can do that, so it does);
 *  outdated ones the panel already regenerates before it plays (WO-3153). */
function generatePending(setupId: string, ids: readonly string[]): void {
  const store = useCamStore.getState()
  const setup = store.project.setups.find(s => s.id === setupId)
  for (const op of setup?.operations ?? []) {
    if (ids.includes(op.id) && op.status === 'pending') void store.computeOperationToolpath(setupId, op.id)
  }
}

/** The one click on the operation being edited: select it, generate it if it never was, and play
 *  it in place (its card stays; the strip becomes playback). */
export function playOperation(setupId: string, opId: string): void {
  selectOperation(setupId, opId)
  const store = useCamStore.getState()
  const op = store.project.setups.find(s => s.id === setupId)?.operations.find(o => o.id === opId)
  if (!op) return
  setScope({ kind: 'operation', opId })
  showStockRemoval()
  enterWorkspace('simulate')
  generatePending(setupId, [opId])
  playWhenReady()
}

/** Play mode: the whole job of the active setup, from the start. */
export function enterPlayMode(): void { startPlayMode(true) }

/** M3 B12: the Toolpaths | Simulate switch enters Play mode at the start without playing; Play
 *  (the ribbon's, the strip's) runs it. */
export function enterPlayModePaused(): void { startPlayMode(false) }

function startPlayMode(play: boolean): void {
  const store = useCamStore.getState()
  setScope({ kind: 'job', restoreOpId: store.project.activeOperationId })
  store.setActiveOperation(null)
  showStockRemoval()
  enterWorkspace('simulate')
  const setup = store.project.setups.find(s => s.id === store.project.activeSetupId)
  if (setup) generatePending(setup.id, playedOperations(setup.operations, null).map(op => op.id))
  if (play) playWhenReady()
}

/** Back to Toolpath: playback pauses and a selection Play mode cleared comes back. */
export function exitPlayMode(): void {
  stopWaiting?.()
  if (getSimSnapshot().playing) simActions()?.pause()
  const was = scope
  setScope(null)
  enterWorkspace('toolpath')
  if (was?.kind === 'job' && was.restoreOpId !== null) {
    const store = useCamStore.getState()
    const setup = store.project.setups.find(s => s.id === store.project.activeSetupId)
    if (setup?.operations.some(o => o.id === was.restoreOpId)) store.setActiveOperation(was.restoreOpId)
  }
}

/** Leaving Play another way (a tab, a key) forgets what was playing; stock removal turned off or
 *  on in Play is the operator's choice for the next Play. */
useCamStore.subscribe((state, prev) => {
  if (state.viewer.mode === 'simulation' && prev.viewer.mode === 'simulation' && state.viewer.stockSimEnabled !== prev.viewer.stockSimEnabled) {
    stockOffByOperator = !state.viewer.stockSimEnabled
  }
  if (scope !== null && prev.viewer.mode === 'simulation' && state.viewer.mode !== 'simulation') {
    stopWaiting?.()
    setScope(null)
  }
})

/** A play time as the M1 Play tree writes it: m:ss, or h:mm:ss from an hour. */
export function formatPlayTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** An operation row of the tree in Play (M1 5-simulate): its cut time; the one under the playhead
 *  shows how far it is ("2:19 / 4:12"); one the playhead has passed is marked done. Null outside
 *  Play, where the row keeps its tool. */
export function usePlayRow(op: Operation): { readonly meta: string; readonly done: boolean } | null {
  const inPlay = useCamStore(s => s.viewer.mode === 'simulation')
  const sim = useSimSnapshot()
  if (!inPlay) return null
  if (op.estimatedCutTimeMsError) return { meta: textFor('app-shell-settings-menus')('DesignTree.unavailable'), done: false }
  const seg = sim.ops.find(o => o.id === op.id)
  if (seg && sim.positionMs > seg.startMs && sim.positionMs < seg.endMs) {
    return { meta: `${formatPlayTime(sim.positionMs - seg.startMs)} / ${formatPlayTime(seg.endMs - seg.startMs)}`, done: false }
  }
  const ms = seg ? seg.endMs - seg.startMs : op.estimatedCutTimeMs ?? 0
  return { meta: formatPlayTime(ms), done: seg !== undefined && sim.positionMs >= seg.endMs }
}

/** A setup row in Play: the job's cut time, null outside Play. */
export function usePlaySetupMeta(operations: readonly Operation[]): string | null {
  const inPlay = useCamStore(s => s.viewer.mode === 'simulation')
  const segments = useSimSnapshot().ops
  if (!inPlay) return null
  if (operations.some(o => o.enabled && o.estimatedCutTimeMsError)) return textFor('app-shell-settings-menus')('DesignTree.unavailable')
  // the played time where the strip has it, so the row and the strip agree; else the estimate
  return formatPlayTime(operations.reduce((sum, o) => {
    if (!o.enabled) return sum
    const seg = segments.find(x => x.id === o.id)
    return sum + (seg ? seg.endMs - seg.startMs : o.estimatedCutTimeMs ?? 0)
  }, 0))
}
