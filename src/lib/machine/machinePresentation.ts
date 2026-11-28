import { useStore, type StoreApi, type UseBoundStore } from 'zustand'

type Subscription<S> = StoreApi<S>['subscribe']
const channels = new WeakMap<object, { presentation: unknown; readout: unknown }>()
const DEFERRED_FACTS = new Set(['statusRevision', 'machineState', 'subState', 'mpos', 'wpos', 'feed',
  'spindleRpm', 'overrides', 'overrideAvailability', 'reportedAccessories', 'job', 'stagedJob',
  'executingMoveId', 'stagedExecutingMoveId', 'stoppedAtMoveId', 'cycleEvents', 'consoleLines'])

export function subscribeMachinePresentation<S>(store: StoreApi<S>, listener: Parameters<Subscription<S>>[0]): () => void {
  const subscribe = channels.get(store)?.presentation as Subscription<S> | undefined
  return subscribe ? subscribe(listener) : store.subscribe(listener)
}

export function subscribeMachineReadout<S>(store: StoreApi<S>, listener: Parameters<Subscription<S>>[0]): () => void {
  const subscribe = channels.get(store)?.readout as Subscription<S> | undefined
  return subscribe ? subscribe(listener) : store.subscribe(listener)
}

interface PresentationState {
  connectionPhase: string
  connectionKind: string | null
  machineState: string
  singleBlock: boolean
  homed: boolean
  mpos: unknown
  wpos: unknown
  activeWcs: unknown
  inputs: unknown
  alarm: unknown
  toolChange: unknown
  fitTrace: unknown
  stagedProgram: unknown
  cycleEvents: readonly { event: string }[]
  job: { phase: string; error: unknown }
}

/** Presentation only. The original store API and every non-React subscriber
 * remain synchronous. Continuous UI notifications follow the readout's frame;
 * hold, fault, datum, connection and program boundaries never wait for it. */
export function machinePresentation<S extends PresentationState>(native: UseBoundStore<StoreApi<S>>) {
  type Listener = (state: S, previous: S) => void
  const readouts = new Set<Listener>()
  const furniture = new Set<Listener>()
  let presented = native.getState()
  let frame = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    clearTimeout(timer)
    timer = undefined
  }
  const flush = () => {
    cancel()
    const previous = presented
    presented = native.getState()
    for (const listener of furniture) listener(presented, previous)
  }
  const continuous = (state: S) => !state.singleBlock
    && (state.job.phase === 'ready' || state.job.phase === 'streaming')
    && (state.machineState === 'idle' || state.machineState === 'run')
  native.subscribe((next, previous) => {
    // This channel writes only the persistent cells. Painting it never calls
    // setState or walks the general UI subscriber set.
    if (next.mpos !== previous.mpos || next.wpos !== previous.wpos
      || next.homed !== previous.homed || next.activeWcs !== previous.activeWcs
      || next.connectionPhase !== previous.connectionPhase) {
      for (const listener of readouts) listener(next, previous)
    }
    let displayOnly = true
    for (const key in next) if (next[key] !== previous[key] && !DEFERRED_FACTS.has(key)) {
      displayOnly = false
      break
    }
    const terminal = next.cycleEvents !== previous.cycleEvents
      && next.cycleEvents.at(-1)?.event !== 'started'
    const defer = displayOnly && !terminal && continuous(next) && continuous(previous)
      // A job phase edge (Cycle Start's ready->streaming included) is a
      // program boundary: the transport's enabled buttons and their reasons
      // read the native store, so the furniture must not lag them.
      && next.job.phase === previous.job.phase
      && next.connectionPhase === 'connected' && next.connectionPhase === previous.connectionPhase
      && next.connectionKind === previous.connectionKind && next.homed === previous.homed
      && next.inputs === previous.inputs && next.alarm === previous.alarm
      && next.toolChange === previous.toolChange && next.fitTrace === previous.fitTrace
      && next.stagedProgram === previous.stagedProgram && next.job.error === previous.job.error
    if (!defer || typeof requestAnimationFrame !== 'function') { flush(); return }
    // An idle heartbeat's pending timer is not a readout opportunity for a
    // newly started run. Begin its handoff at this lifecycle edge.
    if (next.machineState === 'run' && previous.machineState === 'idle') cancel()
    if (!frame && timer === undefined) frame = requestAnimationFrame(() => {
      // Preparation can queue this before the first moving sample arrives.
      // Allow that readout frame before releasing continuous UI work.
      frame = requestAnimationFrame(() => {
        frame = 0
        timer = setTimeout(flush, 0)
      })
    })
  })
  const subscribePresentation = (listener: Listener) => {
    furniture.add(listener)
    return () => { furniture.delete(listener) }
  }
  const api = { ...native, getState: () => presented, subscribe: subscribePresentation }
  const bound = Object.assign(((selector: (state: S) => unknown) => useStore(api, selector)) as typeof native, native)
  channels.set(bound, {
    presentation: subscribePresentation,
    readout: (listener: Listener) => {
      readouts.add(listener)
      return () => { readouts.delete(listener) }
    },
  })
  return bound
}
