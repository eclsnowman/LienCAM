import { textFor, useText } from '../../i18n'
const probeText = textFor('probing-screens')

// WO-1633 made two probe lamps, PROBE (the probe input, a touch) and PROBING (a
// probe cycle in process). Owner 2026-11-18 folded them into ONE chip with two
// colours: "Removing probing. Probe now has two modes, one color for probing and
// one for probe triggered (Yellow Probing, Green Triggered)." The two signals
// stay separate in the store; this one component reads both, on every surface
// (Control's Machine panel, Probing, Routines, Tools/Probe, tool change), so no
// two chips can disagree.

import { useMachineControl } from '../../store/machineControlStore'

export type ProbeLampValue = boolean | null
export type ProbeLampKind = 'probe'
/** What the one PROBE chip shows. Owner 2026-11-18: "Probe now has two modes, one color for
 *  probing and one for probe triggered (Yellow Probing, Green Triggered)." */
export type ProbeLampState = 'on' | 'probing' | 'off' | 'unavailable'

export function useProbeSignals(): { probe: ProbeLampValue; probeCycle: ProbeLampValue } {
  const probe = useMachineControl((s) => s.inputs?.probe ?? null)
  // WO-1671: written from every status frame by machineSession.
  const probeCycle = useMachineControl((s) => s.probeCycle)
  return { probe, probeCycle }
}

/** Triggered (the pin made) outranks probing (a probe cycle in process): the touch is the moment
 *  the operator watches for. A pin not read (null, or the spindle turning) still shows probing. */
export function probeLampState(pin: ProbeLampValue, cycle: ProbeLampValue): ProbeLampState {
  if (pin === true) return 'on'
  if (cycle === true) return 'probing'
  return pin === false ? 'off' : 'unavailable'
}

const LAMP_TOOLTIP: Record<ProbeLampState, string> = {
  get on() { return probeText('probeLamp3') },
  get probing() { return probeText('probeLamp6') },
  get off() { return probeText('probeLamp4') },
  get unavailable() { return probeText('probeLamp5') },
}

// WO-2075: a wire recording (2026-09-26) showed 186 false PROBE pulses in
// 24.1 min of spindle-turning run time and 0 in 41.6 min stopped, no debounce
// threshold separating them from a real 53-216 ms touch. Nobody probes with
// the spindle spinning, so the PROBE input (never the probing colour, a cycle-in-process
// flag unrelated to the raw input) is shown not-read - greyed like the
// existing "unavailable" look - whenever the spindle is reported turning.
// The store's `inputs.probe` and every probe/measure cycle are untouched;
// this overrides only what this lamp renders.
//
// Audit fix (attempt 2): RPM alone missed the reported-running route - a
// startup frame can report running (A: field 'cw'/'ccw') before RPM climbs
// off zero, and a coast-down frame can report RPM at zero before the A:
// field clears to 'off'. "Turning" is now RPM > 0 OR the controller's own
// reported accessory state says the spindle is running, so either signal
// alone is enough to grey the lamp.
// Resolve the spindle tooltip at render time, like the state-specific getters.

export function ProbeLamp({
  value,
  testId,
}: {
  kind?: ProbeLampKind
  value: ProbeLampValue
  testId: string
}) {
  useText('probing-screens')
  const probeCycle = useMachineControl((s) => s.probeCycle)
  const spindleTurning = useMachineControl((s) => (s.spindleRpm ?? 0) > 0)
  const spindleAccessory = useMachineControl((s) => s.reportedAccessories.spindle)
  const notReadWhileTurning = spindleTurning || spindleAccessory !== 'off'
  const state = probeLampState(notReadWhileTurning ? null : value, probeCycle)
  const tooltip = notReadWhileTurning && state === 'unavailable' ? probeText('probeLamp9') : LAMP_TOOLTIP[state]
  return (
    <span
      className={`probe-lamp probe-lamp-probe probe-lamp-${state}`}
      data-testid={testId}
      data-tooltip={tooltip}
    >
      {probeText('probeLamp1')}
    </span>
  )
}
