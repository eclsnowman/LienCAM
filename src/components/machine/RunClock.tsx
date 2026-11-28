import { fillMachineText, machineTextNode } from './LiveMachineText'
import { useText } from '../../i18n'
import { controlText } from './controlText'

import { useLayoutEffect, useRef } from 'react'
import type { StreamerPhase } from '../../lib/machine/controller'
import type { ProgramRunEstimate } from '../../lib/machine/programRunEstimate'
import { useMachineControl } from '../../store/machineControlStore'

export interface RunClockSnapshot {
  elapsedMs: number
  remainingMs: number | null
}

/**
 * Read the active run interval from the session timestamps. During a hold the
 * far end's pause stamp is the effective "now"; after resume the store shifts
 * startedAt by that pause span, so every completed hold remains excluded too.
 */
export function runClockSnapshot(
  nowMs: number,
  startedAt: number,
  pausedAt: number | null,
  estimatedMs: number | null,
): RunClockSnapshot {
  const effectiveNow = pausedAt ?? nowMs
  const elapsedMs = Math.max(0, effectiveNow - startedAt)
  const remainingMs = estimatedMs !== null && Number.isFinite(estimatedMs)
    ? Math.max(0, estimatedMs - elapsedMs)
    : null
  return { elapsedMs, remainingMs }
}

/** Compact machine-clock duration: "45s", "2m 34s", or "1h 03m 04s". */
export function formatRunClockMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`
  }
  if (minutes > 0) return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  return `${seconds}s`
}

/** Owner 11-18: a bare countdown, numbers only: "6:48", "0:09", or "1:03:04" with hours. */
export function formatCountdownMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

export interface LiveRunClock {
  nowMs: number
  excludedUnstampedHoldMs: number
  unstampedHoldStartedAt: number | null
  stamp: string
}

export function newLiveRunClock(): LiveRunClock {
  return { nowMs: 0, excludedUnstampedHoldMs: 0, unstampedHoldStartedAt: null, stamp: '' }
}

/** The existing pause accounting, sampled by a cell instead of React state. */
export function sampleLiveRunClock(clock: LiveRunClock, phase: StreamerPhase, startedAt: number | null,
  pausedAt: number | null, estimatedMs: number | null, tick = false): RunClockSnapshot | null {
  const active = phase === 'streaming' || phase === 'paused'
  if (!active || startedAt === null) {
    Object.assign(clock, newLiveRunClock())
    return null
  }
  const sampledAt = pausedAt ?? Date.now()
  const stamp = `${phase}:${startedAt}:${pausedAt}`
  const changed = clock.stamp !== stamp
  if (changed) {
    if (phase === 'paused') {
      clock.unstampedHoldStartedAt = pausedAt === null ? clock.unstampedHoldStartedAt ?? sampledAt : null
    } else {
      if (clock.unstampedHoldStartedAt !== null) clock.excludedUnstampedHoldMs += Math.max(0, sampledAt - clock.unstampedHoldStartedAt)
      clock.unstampedHoldStartedAt = null
    }
    clock.stamp = stamp
  }
  if (changed || tick) clock.nowMs = clock.unstampedHoldStartedAt ?? sampledAt
  return runClockSnapshot(clock.nowMs, startedAt + clock.excludedUnstampedHoldMs, pausedAt, estimatedMs)
}

export function RunClock({ phase, startedAt, pausedAt, estimatedMs, movesLeft, leftOnly = false, visible, readTiming }: {
  phase: StreamerPhase
  readTiming?: () => { phase: StreamerPhase; startedAt: number | null; pausedAt: number | null }
  startedAt: number | null
  pausedAt: number | null
  estimatedMs: number | null
  /** The approved countdown-only row, sampled without React status commits. */
  leftOnly?: boolean
  visible?: () => boolean
  movesLeft?: { estimate: Pick<ProgramRunEstimate, 'remainingAt'>; cursor: number | (() => number) }
}) {
  useText('control-screens-not-probing')
  const ref = useRef<HTMLSpanElement>(null)
  const clock = useRef(newLiveRunClock())
  const moveSince = useRef<{ key: number; elapsedMs: number } | null>(null)
  const sentence = controlText('RunClock.text001', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000', value3: '\u0000value3\u0000' })
  const elapsedLabel = controlText('RunClock.text002', { value1: '\u0000value1\u0000' })
  const remainingLabel = controlText('RunClock.text003', { value1: '\u0000value1\u0000', value2: '\u0000value2\u0000' })
  const unavailable = controlText('RunClock.unavailable')
  useLayoutEffect(() => {
    const host = ref.current
    if (!host) { Object.assign(clock.current, newLiveRunClock()); moveSince.current = null; return }
    const text = machineTextNode(host)
    const attribute = (key: string, value: string | null) => {
      if (host.getAttribute(key) === value) return
      if (value === null) host.removeAttribute(key)
      else host.setAttribute(key, value)
    }
    const sync = (tick = false) => {
      const timing = readTiming?.() ?? { phase, startedAt, pausedAt }
      const snapshot = sampleLiveRunClock(clock.current, timing.phase, timing.startedAt, timing.pausedAt, estimatedMs, tick)
      if (!snapshot) { if (!host.hidden) host.hidden = true; moveSince.current = null; return }
      const cursor = typeof movesLeft?.cursor === 'function' ? movesLeft.cursor() : movesLeft?.cursor
      if (cursor !== undefined && moveSince.current?.key !== cursor) moveSince.current = { key: cursor, elapsedMs: snapshot.elapsedMs }
      const msInMove = moveSince.current !== null && moveSince.current.key === cursor ? snapshot.elapsedMs - moveSince.current.elapsedMs : 0
      const remainingMs = cursor === undefined ? undefined
        : movesLeft?.estimate.remainingAt(cursor, useMachineControl.getState().wpos, msInMove)
      if (remainingMs !== undefined && Number.isFinite(remainingMs)
          && (snapshot.remainingMs === null || snapshot.remainingMs === 0 || timing.phase === 'paused')) {
        snapshot.remainingMs = Math.max(0, remainingMs)
      }
      const elapsed = formatRunClockMs(snapshot.elapsedMs)
      const remaining = snapshot.remainingMs === null ? unavailable : formatRunClockMs(snapshot.remainingMs)
      const hidden = leftOnly && (snapshot.remainingMs === null || visible?.() === false)
      if (host.hidden !== hidden) host.hidden = hidden
      const shown = leftOnly
        ? snapshot.remainingMs === null ? '' : formatCountdownMs(snapshot.remainingMs)
        : fillMachineText(sentence, { value1: elapsed, value2: ' | ', value3: remaining })
      if (text.data !== shown) text.data = shown
      attribute('data-elapsed-ms', leftOnly ? null : String(snapshot.elapsedMs))
      attribute('data-remaining-ms', snapshot.remainingMs === null ? null : String(snapshot.remainingMs))
      attribute('data-paused', leftOnly ? null : timing.phase === 'paused' ? 'true' : 'false')
      attribute('aria-label', leftOnly ? null : fillMachineText(snapshot.remainingMs === null ? elapsedLabel : remainingLabel, {
        value1: elapsed, value2: remaining,
      }))
    }
    sync()
    const off = useMachineControl.subscribe(() => sync())
    const timer = setInterval(() => sync(true), 500)
    return () => { off(); clearInterval(timer) }
  }, [phase, startedAt, pausedAt, readTiming, estimatedMs, movesLeft, leftOnly, visible, sentence, elapsedLabel, remainingLabel, unavailable])
  // Keep the timer node ready while idle. Cycle Start only fills/unhides it;
  // inserting clocks during the run-state commit invalidates ancestor styles.
  return <span ref={ref} className={leftOnly ? "control-run-left" : "control-run-clock"} data-testid={leftOnly ? "control-run-left" : "control-run-clock"} role="timer" />
}
