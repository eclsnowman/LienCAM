import { useLayoutEffect } from 'react'
import { droTimingEnabled, endDroStatusDelivery, noteDroCommit, noteDroStatusApplied, noteDroStatusDelivery, onDroSampleApplied, onDroTimingChange, type DroTimingView } from '../../lib/machine/droTiming'
import type { MachineStatus } from '../../lib/machine/controller'
import { getMachineController } from '../../lib/machine/machineSession'
import { subscribePositionReadout } from '../../lib/machine/positionReadout'
import { useMachineControl } from '../../store/machineControlStore'

/** Observe the completed direct DOM writes, even when React never renders.
 * The sample listener exists only while diagnostics are enabled. */
export function useDroTimingProbe(view: (status?: MachineStatus) => DroTimingView): void {
  useLayoutEffect(() => {
    let stop: (() => void) | undefined
    const follow = (on: boolean) => {
      stop?.()
      stop = on ? onDroSampleApplied(() => noteDroCommit(view())) : undefined
    }
    follow(droTimingEnabled())
    // Also covers mount, units, homing and fold changes reconciled by React.
    if (droTimingEnabled()) noteDroCommit(view())
    const unfollow = onDroTimingChange(follow)
    const offPosition = useMachineControl.getState().connectionPhase === 'connected'
      ? subscribePositionReadout(getMachineController(), readout => {
      if (!droTimingEnabled()) return
      noteDroStatusDelivery(readout, readout.receivedAt, readout.replaced)
      noteDroStatusApplied(readout.status)
      endDroStatusDelivery()
      noteDroCommit(view(readout.status))
    }) : () => {}
    return () => { stop?.(); unfollow(); offPosition() }
  })
}
