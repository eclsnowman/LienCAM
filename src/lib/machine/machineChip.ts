import type { StreamerPhase, ConnectionPhase, MachineController } from './controller'
import { unhomedAxes } from './controller'
import type { MachineState } from './types'

export type MachineChipState = 'offline' | 'not-homed' | 'ready' | 'running' | 'held' | 'alarm' | 'stopped'

export interface MachineChipView {
  state: MachineChipState
  label: string
}

export interface MachineChipFacts {
  connectionPhase: ConnectionPhase
  machineState: MachineState
  jobPhase: StreamerPhase
  /** Only the session's M0 boundary, not a Feed Hold or a guided stop. */
  programM0Held?: boolean
  /** F16 (beta rehearsal 11-10): the program held between its parts (an M2001-style part hold),
   *  the same fact the Control state chip reads as "Held" (programPartsTransportState().held). */
  programPartsHeld?: boolean
  /** F22 (beta rehearsal 11-10): a probe routine paused mid-seek is held, not idle. */
  probePaused?: boolean
  /** A stationary tool-change card waiting for Continue, including a typed M6. */
  toolChangeWaiting?: boolean
  /** WO-2774: the Probing screen holds a stopped probe run - its red
   *  "Stopped at step N" or "Did not start" line is up. */
  probeRunStopped?: boolean
  /** WO-3098: the session's E-STOP latch as its caller passes it. The header
   *  chip and the Control state chip both read the whole latch, connect-time
   *  included (machineSession estopNeedsReset, WO-3190). */
  estopTripped?: boolean
  /**
   * The live controller is the only datum authority. A connected chip without
   * one fails closed to "Not homed"; it never substitutes the render store's
   * legacy collapsed `homed` snapshot.
   */
  datumResolver: Pick<MachineController, 'homedThisSession' | 'homedAxesThisSession'> | null
}

const OFFLINE: MachineChipView = { state: 'offline', label: 'Offline' }
const NOT_HOMED: MachineChipView = { state: 'not-homed', label: 'Not homed' }
const READY: MachineChipView = { state: 'ready', label: 'Ready' }
const RUNNING: MachineChipView = { state: 'running', label: 'Running' }
const HELD: MachineChipView = { state: 'held', label: 'Held' }
const ALARM: MachineChipView = { state: 'alarm', label: 'Alarm' }
const STOPPED: MachineChipView = { state: 'stopped', label: 'Stopped' }
const ESTOP: MachineChipView = { state: 'alarm', label: 'E-STOP' }

/**
 * Derive the header's one machine reading from live controller facts.
 *
 * Precedence is safety-significant: a departed/half-open connection cannot
 * retain an old alarm or ready claim; alarm cannot be hidden by a live job;
 * and activity remains visible while a homing cycle is establishing datum.
 */
export function deriveMachineChip(facts: MachineChipFacts): MachineChipView {
  if (facts.connectionPhase !== 'connected') return OFFLINE
  // WO-3098 (owner 10-23, CT-16): the latch is the session's, on every route.
  // The bridge keeps reporting idle behind it, so waiting for `alarm` left
  // this chip green "Ready" beside the Control chip's E-STOP.
  if (facts.estopTripped) return ESTOP
  if (facts.machineState === 'alarm') return ALARM
  if (facts.programM0Held) return HELD
  if (facts.programPartsHeld && facts.machineState !== 'door') return HELD
  if (facts.probePaused) return HELD
  if (facts.machineState === 'hold') return HELD
  if (facts.toolChangeWaiting && facts.machineState === 'idle') return HELD

  const activeJob = facts.jobPhase === 'streaming' || facts.jobPhase === 'paused'
  const activeMotion =
    facts.machineState === 'run' ||
    facts.machineState === 'jog' ||
    facts.machineState === 'home'
  if (activeJob || activeMotion) return RUNNING
  // WO-2774 (owner 10-08): beside the red stop line the chip reads the stop,
  // not "Ready"; it returns to the machine reading when that line goes.
  if (facts.probeRunStopped) return STOPPED

  if (!facts.datumResolver || unhomedAxes(facts.datumResolver).length > 0) return NOT_HOMED
  return READY
}
