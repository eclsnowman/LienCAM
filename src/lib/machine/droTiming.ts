// DRO release gate instrumentation (P4-MACHINE-DRO-LAG follow-up).
//
// Records, for every status sample the app applies, when the bridge read it,
// when the socket worker received it, when the main thread delivered and
// applied it, and when the DRO painted it. At paint time it checks that the
// DRO cells show exactly that sample, to the last displayed digit, and that
// machine minus work equals the stored offset of the active work offset.
//
// OFF by default. When off every hook is one boolean test and returns; no
// timestamp is taken, no object is built and nothing is retained. Switch on
// with `?droTiming=1` in the address, localStorage `liencam.diag.droTiming`
// = `1`, or `liencamDroTiming.enable()` in DevTools. Save the recording with
// `liencamDroTiming.download()` and read it with
// `node tools/dro-timing-report.mjs <file>`. Nothing on screen changes.

import type { MachineStatus } from './controller'
import type { MachinePosition } from './types'
import { readRegisteredLocalData } from '../../store/persistedKeys'

export type DroAxisKey = 'x' | 'y' | 'z' | 'a' | 'b' | 'c'
export type DroPosition = Partial<Record<DroAxisKey, number>>

export interface DroTimingSample {
  /** Bridge board-read counter (`readSeq`); null from a source without one. */
  seq: number | null
  /** Bridge monotonic read time, a different clock from every field below. */
  readAtMs: number | null
  /** Socket worker receipt (null without the worker or while off at receipt). */
  receivedAt: number | null
  /** Status frames the worker replaced with this one before handing it over. */
  replaced: number | null
  /** Main-thread transport handler start for this frame. */
  deliveredAt: number | null
  /** Store write done. */
  appliedAt: number
  state: string
  feedMmMin: number | null
  machine: DroPosition | null
  work: DroPosition | null
  /** Synchronous direct DOM writes completed (or React reconciled the view). */
  committedAt: number | null
  /** The animation frame that painted it began. */
  frameAt: number | null
  /** First task after that frame: the paint has happened. */
  paintedAt: number | null
  /** A newer sample reached the screen first, so this one never showed. */
  superseded: boolean
}

export type DroMismatchKind = 'display' | 'offset'

export interface DroTimingMismatch {
  at: number
  seq: number | null
  kind: DroMismatchKind
  axis: string
  column: 'work' | 'machine'
  shown: string
  expected: string
  detail: string
}

export interface DroTimingSession {
  kind: 'liencam-dro-timing'
  version: 1
  /** Clock of every app timestamp: performance.timeOrigin + performance.now(), ms. */
  clock: 'epoch-ms-high-res'
  startedAt: number
  exportedAt: number
  /** Samples not kept because the recording reached its cap. */
  overflow: number
  samples: DroTimingSample[]
  mismatches: DroTimingMismatch[]
}

/** Current boxed DRO view, read after the direct writes or React reconciliation. */
export interface DroTimingView {
  root: HTMLElement | null
  axes: readonly string[]
  mpos: MachinePosition | null
  wpos: MachinePosition | null
  /** The same formatter the cells use. */
  format(value: number | null, axis: string): string
  workDashed(axis: string): boolean
  machineDashed(axis: string): boolean
  /** Millimetres per displayed unit for linear axes (1 or 25.4). */
  mmPerUnit: number
  wcs: string | null
  /** Stored offset of the active work offset (machine minus work), mm. */
  storedOffset: Partial<Record<'x' | 'y' | 'z', number>> | null
}

const MAX_SAMPLES = 500_000
const MAX_MISMATCHES = 10_000

function initiallyEnabled(): boolean {
  try {
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('droTiming') === '1') return true
  } catch { /* no location */ }
  try {
    return readRegisteredLocalData('droTimingDiagnostic') === '1'
  } catch {
    return false
  }
}

let enabled = initiallyEnabled()
let clock = (): number => (performance.timeOrigin ?? 0) + performance.now()
const listeners = new Set<(on: boolean) => void>()
const appliedListeners = new Set<() => void>()
let insidePresentationFrame = false
let recording = 0

/** The production mailbox applies status inside this very animation frame. */
export function inDroTimingFrame(callback: () => void, frameTime?: number): void {
  const previous = insidePresentationFrame
  insidePresentationFrame = true
  try { callback() } finally {
    insidePresentationFrame = previous
    // All writes in this mailbox rAF precede one presentation. Lifecycle
    // callbacks may also apply status; only the final sample can be visible.
    if (!previous) present(frameTime)
  }
}

/** Called only after the store's subscribers have finished their DOM writes. */
export function onDroSampleApplied(listener: () => void): () => void {
  appliedListeners.add(listener)
  return () => { appliedListeners.delete(listener) }
}

let startedAt = enabled ? clock() : 0
let samples: DroTimingSample[] = []
let mismatches: DroTimingMismatch[] = []
let overflow = 0
/** The frame now on its way from the transport to the store. */
let inFlight: Pick<DroTimingSample, 'seq' | 'readAtMs' | 'receivedAt' | 'replaced' | 'deliveredAt'> | null = null
/** Index of the newest sample a DRO commit has shown. */
let committedIndex = -1
/** Index of the newest sample already handed to a paint. */
let paintedIndex = -1
let presentedFrame: number | null = null
let paintScheduled = false
let lastView: DroTimingView | null = null

/** One boolean read: the whole cost of every hook while the switch is off. */
export function droTimingEnabled(): boolean {
  return enabled
}

export function setDroTimingEnabled(on: boolean): void {
  if (on === enabled) return
  enabled = on
  if (on) clearDroTiming()
  else inFlight = null
  for (const listener of listeners) listener(on)
}

/** The bridge socket worker follows the switch so it stamps receipt only while on. */
export function onDroTimingChange(listener: (on: boolean) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function clearDroTiming(): void {
  recording++
  paintScheduled = false
  startedAt = clock()
  samples = []
  mismatches = []
  overflow = 0
  inFlight = null
  committedIndex = -1
  paintedIndex = -1
  presentedFrame = null
  lastView = null
}

export function droTimingNow(): number {
  return clock()
}

/** Tests drive a virtual clock shared with the simulated worker. */
export function setDroTimingClockForTest(next: (() => number) | null): void {
  clock = next ?? (() => (performance.timeOrigin ?? 0) + performance.now())
}

/** Transport: a status frame is about to be handed to the controller. */
export function noteDroStatusDelivery(
  frame: { readSeq?: unknown; readAtMs?: unknown },
  receivedAt: unknown,
  replaced: unknown,
): void {
  if (!enabled) return
  inFlight = {
    seq: typeof frame.readSeq === 'number' ? frame.readSeq : null,
    readAtMs: typeof frame.readAtMs === 'number' ? frame.readAtMs : null,
    receivedAt: typeof receivedAt === 'number' ? receivedAt : null,
    replaced: typeof replaced === 'number' ? replaced : null,
    deliveredAt: clock(),
  }
}

/** Transport: the controller has returned; a frame it did not apply is forgotten. */
export function endDroStatusDelivery(): void {
  if (!enabled) return
  inFlight = null
}

function copyPosition(position: MachinePosition | null): DroPosition | null {
  if (!position) return null
  const copy: DroPosition = { x: position.x, y: position.y, z: position.z }
  if (typeof position.a === 'number') copy.a = position.a
  if (typeof position.b === 'number') copy.b = position.b
  if (typeof position.c === 'number') copy.c = position.c
  return copy
}

/** Session: the store now holds this status. */
export function noteDroStatusApplied(status: MachineStatus): void {
  if (!enabled) return
  const appliedAt = clock()
  const from = inFlight
  inFlight = null
  // A final readout peek can present a newer mailbox sample before the
  // controller consumes it next frame. Do not record that same bridge read
  // twice when the ordinary status path catches up.
  const last = samples.at(-1)
  if (from?.seq != null && last?.seq === from.seq
    && samePosition(last.machine, status.machinePos) && samePosition(last.work, status.workPos)) return
  if (samples.length >= MAX_SAMPLES) { overflow++; return }
  samples.push({
    seq: from?.seq ?? null,
    readAtMs: from?.readAtMs ?? null,
    receivedAt: from?.receivedAt ?? null,
    replaced: from?.replaced ?? null,
    deliveredAt: from?.deliveredAt ?? null,
    appliedAt,
    state: status.state,
    feedMmMin: status.feedMmMin,
    machine: copyPosition(status.machinePos),
    work: copyPosition(status.workPos),
    committedAt: null,
    frameAt: null,
    paintedAt: null,
    superseded: false,
  })
  for (const listener of appliedListeners) listener()
}

function samePosition(a: DroPosition | null, b: MachinePosition | null): boolean {
  if (a === null || b === null) return a === null && b === null
  return a.x === b.x && a.y === b.y && a.z === b.z
    && a.a === b.a && a.b === b.b && a.c === b.c
}

/** The newest recorded sample this render shows, searching back a short way. */
function findShownSample(view: DroTimingView): number {
  for (let i = samples.length - 1; i >= 0 && i >= committedIndex && i >= samples.length - 256; i--) {
    const sample = samples[i]
    if (samePosition(sample.machine, view.mpos) && samePosition(sample.work, view.wpos)) return i
  }
  return -1
}

/** LiveDroCell subscribers have written the DOM; React need not have rendered. */
export function noteDroCommit(view: DroTimingView): void {
  if (!enabled || !view.root) return
  const index = findShownSample(view)
  if (index < 0) return
  // React may reconcile homing/units after a direct write but before paint.
  // Refresh the view for that same sample instead of checking stale dashes.
  if (index === committedIndex) { lastView = view; return }
  for (let i = committedIndex + 1; i < index; i++) samples[i].superseded = true
  committedIndex = index
  samples[index].committedAt = clock()
  lastView = view
  if (!insidePresentationFrame) schedulePaint()
}

function present(frameTime?: number): void {
  const index = committedIndex
  if (!enabled || index <= paintedIndex || index >= samples.length) return
  // The readout and native pull are separate rAF callbacks. Equal browser
  // timestamps mean one physical frame: only its final sample can be painted.
  if (frameTime !== undefined && presentedFrame === frameTime && paintedIndex >= 0
    && samples[paintedIndex].paintedAt === null) samples[paintedIndex].superseded = true
  presentedFrame = frameTime ?? null
  for (let i = paintedIndex + 1; i < index; i++) samples[i].superseded = true
  paintedIndex = index
  const sample = samples[index]
  sample.frameAt = clock()
  if (lastView) checkDisplayed(sample, lastView)
  const sessionId = recording
  afterPaint(() => {
    if (enabled && sessionId === recording && !sample.superseded) sample.paintedAt = clock()
  })
}

function schedulePaint(): void {
  if (paintScheduled) return
  paintScheduled = true
  const sessionId = recording
  const frame = (frameTime?: number): void => {
    if (sessionId !== recording) return
    paintScheduled = false
    present(frameTime)
  }
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame)
  else setTimeout(frame, 16)
}

function afterPaint(callback: () => void): void {
  if (typeof MessageChannel === 'function') {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => { channel.port1.close(); channel.port2.close(); callback() }
    channel.port2.postMessage(0)
  } else setTimeout(callback, 0)
}

function cellText(root: HTMLElement, testId: string): string | null {
  const cell = root.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)
  if (!cell) return null
  // The operator is typing into this cell: it shows their text, not a sample.
  if (typeof document !== 'undefined' && document.activeElement === cell) return null
  return cell.value
}

function addMismatch(mismatch: DroTimingMismatch): void {
  if (mismatches.length >= MAX_MISMATCHES) return
  mismatches.push(mismatch)
}

function decimalsOf(text: string): number {
  const match = /\.(\d+)/.exec(text)
  return match ? match[1].length : 0
}

/** The cells about to be painted against the exact sample, digit for digit. */
function checkDisplayed(sample: DroTimingSample, view: DroTimingView): void {
  const root = view.root
  if (!root) return
  const at = clock()
  for (const axis of view.axes) {
    const key = axis.toLowerCase() as DroAxisKey
    const columns = [
      ['work', sample.work, view.workDashed(axis)],
      ['machine', sample.machine, view.machineDashed(axis)],
    ] as const
    for (const [column, position, dashed] of columns) {
      const shown = cellText(root, `control-dro-${column}-${key}`)
      if (shown === null) continue
      const value = position?.[key]
      const expected = view.format(dashed || value === undefined ? null : value, axis)
      if (shown !== expected) {
        addMismatch({ at, seq: sample.seq, kind: 'display', axis, column, shown, expected,
          detail: `the ${column} cell does not show the sample it was rendered from` })
      }
    }
    // Offset: machine minus work must be the active work offset, to the
    // displayed resolution. Z includes any tool length offset the controller
    // applies to its work position.
    if (key !== 'x' && key !== 'y' && key !== 'z') continue
    const stored = view.storedOffset?.[key]
    const machine = sample.machine?.[key]
    const work = sample.work?.[key]
    if (typeof stored !== 'number' || machine === undefined || work === undefined) continue
    if (view.workDashed(axis) || view.machineDashed(axis)) continue
    const implied = machine - work
    const decimals = decimalsOf(view.format(work, axis))
    const toleranceMm = 0.5 * 10 ** -decimals * view.mmPerUnit + 1e-9
    if (Math.abs(implied - stored) > toleranceMm) {
      addMismatch({ at, seq: sample.seq, kind: 'offset', axis, column: 'work',
        shown: view.format(implied, axis), expected: view.format(stored, axis),
        detail: `machine minus work is not the stored ${view.wcs ?? 'active'} offset` })
    }
  }
}

export function droTimingSession(): DroTimingSession {
  return {
    kind: 'liencam-dro-timing',
    version: 1,
    clock: 'epoch-ms-high-res',
    startedAt,
    exportedAt: clock(),
    overflow,
    samples: samples.slice(),
    mismatches: mismatches.slice(),
  }
}

/** Save the recording as a JSON file through the browser's own download. */
export function downloadDroTiming(name = `dro-timing-${new Date().toISOString().replace(/[:.]/g, '-')}.json`): void {
  const blob = new Blob([JSON.stringify(droTimingSession())], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** DevTools handle. Defining it draws nothing and records nothing. */
if (typeof globalThis !== 'undefined') {
  Object.defineProperty(globalThis, 'liencamDroTiming', {
    configurable: true,
    value: {
      enable: () => setDroTimingEnabled(true),
      disable: () => setDroTimingEnabled(false),
      clear: clearDroTiming,
      session: droTimingSession,
      download: downloadDroTiming,
      get enabled() { return enabled },
    },
  })
}
