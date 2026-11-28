// Design rethink step 1 (b): opening a part shows progress at once. Edit in Design and the Parts
// menu start a model open that can take seconds (the outgoing model is saved, the part's document is
// read, the kernel boots and replays its history) with nothing on screen until it is done. This
// keeps one "opening" fact the shell draws as a bar: set when the open is asked for, cleared when the
// part's model is open in the view and its first rebuild is finished, when the open is refused, or
// when the operator goes elsewhere. A backstop clears it after a minute so a lost signal never
// leaves a bar running.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { getModelRuntimeState, subscribeModelRuntime } from '../../components/model3d/runtime/modelRuntimeTools'
import { workbenchText } from '../../components/model3d/runtime/workbenchBasics'
import { modelPort, type ModelPort } from './modelPort'
import { noteOpenPartLoaded } from './partChanges'

/** Where an open is (11-03, so a long open never looks frozen): the editor is loading, its
 *  geometry kernel is starting, or the part's steps are rebuilding. Absent before the store has
 *  opened the part. */
export type PartOpeningPhase = 'editor' | 'geometry' | 'steps'

export interface PartOpening {
  /** The part's name, for the bar's words. */
  readonly name: string
  readonly phase?: PartOpeningPhase
}

let opening: PartOpening | null = null
let stopWatch: (() => void) | null = null
const listeners = new Set<() => void>()

function set(next: PartOpening | null): void {
  if (next === opening) return
  opening = next
  for (const l of [...listeners]) l()
}

export function partOpening(): PartOpening | null {
  return opening
}

export function usePartOpening(): PartOpening | null {
  return useSyncExternalStore(
    l => { listeners.add(l); return () => { listeners.delete(l) } },
    () => opening,
    () => opening,
  )
}

/** End the bar now (the open finished, was refused, or something else took over). */
export function endPartOpening(): void {
  stopWatch?.()
  stopWatch = null
  set(null)
}

const POLL_MS = 100
const BACKSTOP_MS = 60_000
const GRACE_MS = 5_000

/** Show the bar while model item `itemId` opens (`itemId` null: the id comes from `open`'s result).
 *  `open` starts the open; it may return a promise that settles when the store has done its part.
 *  Nothing shows when that model is already the one open in the view. */
/** Part editor audit (11-04): a flat part is its sketch. Opened, it goes straight into its last
 *  sketch with the drawing tools and keys live, the way a part with a solid opens ready to work.
 *  A part with a body, or one with no sketch yet (New part), opens as it did. */
export function enterFlatPartSketch(port: ModelPort = modelPort()): boolean {
  const snap = port.snapshot()
  if (snap.bodies.length > 0 || snap.running !== null || port.actions.editFeature === undefined) return false
  const last = [...snap.features].reverse().find(f => f.kind === 'sketch' && !f.genesis && !f.suppressed && !f.inheritedSuppressed && !f.rolledBack)
  if (last === undefined) return false
  port.actions.editFeature(last.id)
  return true
}

export function openModelWithProgress(
  name: string,
  itemId: string | null,
  open: () => void | Promise<{ ok?: boolean; itemId?: string } | void>,
): void {
  const s = useCamStore.getState()
  if (itemId !== null && s.workspace === 'part' && s.activeModelItemId === itemId) { open(); return }
  endPartOpening()
  set({ name })
  // the model in the view now: when it is another part's, wait for it to close before reading ready
  const startState = getModelRuntimeState()
  let outgoingGone = !startState.mounted || (itemId !== null && s.activeModelItemId === itemId)
  let target = itemId
  let settled = false
  let graceUntil = 0
  /** 'ready' once the part is open and settled, else the phase it is in (undefined: not opened yet). */
  const progress = (): PartOpeningPhase | 'ready' | undefined => {
    const cur = useCamStore.getState()
    if (target === null || cur.workspace !== 'part' || cur.activeModelItemId !== target) return undefined
    const rt = getModelRuntimeState()
    if (!rt.mounted || !outgoingGone) return 'editor'
    if (rt.status !== workbenchText('SolidsWorkbenchPage.ready')) return 'geometry'
    return modelPort().snapshot().loading !== true ? 'ready' : 'steps'
  }
  const check = () => {
    if (opening === null) return
    const cur = useCamStore.getState()
    if (cur.project.id !== s.project.id || cur.project.activeBedId !== s.project.activeBedId) {
      endPartOpening()
      return
    }
    const at = progress()
    if (at === 'ready') { if (target !== null) { noteOpenPartLoaded(target); enterFlatPartSketch() } endPartOpening(); return }
    if (at !== undefined && at !== opening.phase) set({ name, phase: at })
    // the operator moved on: another part opened, or the open was refused and nothing changed
    if (target !== null && cur.activeModelItemId !== null && cur.activeModelItemId !== target && cur.workspace === 'part') endPartOpening()
    else if (settled && target === null) endPartOpening()
    // the store answered but the part is not open yet: a refusal says so in the footer; a slow
    // document read still opens it within the grace
    else if (settled && cur.activeModelItemId !== target && graceUntil === 0) graceUntil = Date.now() + GRACE_MS
    else if (graceUntil !== 0 && cur.activeModelItemId !== target && Date.now() > graceUntil) endPartOpening()
  }
  const offRuntime = subscribeModelRuntime(() => { if (!getModelRuntimeState().mounted) outgoingGone = true; check() })
  const offStore = useCamStore.subscribe(check)
  const timer = setInterval(check, POLL_MS)
  const backstop = setTimeout(endPartOpening, BACKSTOP_MS)
  stopWatch = () => { offRuntime(); offStore(); clearInterval(timer); clearTimeout(backstop) }
  let result: ReturnType<typeof open>
  try {
    result = open()
  } catch (err) {
    endPartOpening()
    throw err
  }
  const done = (r: { ok?: boolean; itemId?: string } | void) => {
    if (target === null && r !== undefined && r.ok !== false) {
      const cur = useCamStore.getState()
      // an STL opened as a mesh body answers without an id: the part now open is it
      target = r.itemId ?? (cur.workspace === 'part' ? cur.activeModelItemId : null)
    }
    settled = true
    check()
  }
  if (result instanceof Promise) result.then(done, () => { settled = true; endPartOpening() })
  else done(undefined)
}
