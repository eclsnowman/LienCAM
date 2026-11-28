import { useMemo } from 'react'
import { probeScreenKey, useProbingSession, type ProbeScreenField } from '../../lib/machine/probingSession'
import type { EffectiveProbeConfig } from '../../lib/machine/toolTable'

// The react hooks live here: lib/machine may not import react.
function useProbeScreenValue(machineId: string, field: ProbeScreenField): number | undefined {
  return useProbingSession((s) => {
    if (s.machineId !== machineId) return undefined
    const value = s.values[probeScreenKey(field)]
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined
  })
}

/** The config a probe action on a probe screen runs: the machine's defaults with the screen's
 *  own search values over them. */
export function useProbeScreenConfig(machineId: string, defaults: EffectiveProbeConfig): EffectiveProbeConfig {
  const maxTravel = useProbeScreenValue(machineId, 'maxTravel')
  const surfaceClearance = useProbeScreenValue(machineId, 'surfaceClearance')
  const overtravel = useProbeScreenValue(machineId, 'overtravel')
  return useMemo(() => ({
    ...defaults,
    ...(maxTravel !== undefined ? { maxTravel } : {}),
    ...(surfaceClearance !== undefined ? { surfaceClearance } : {}),
    ...(overtravel !== undefined ? { overtravel } : {}),
  }), [defaults, maxTravel, surfaceClearance, overtravel])
}
