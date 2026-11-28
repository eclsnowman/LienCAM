import type { MachineConfig } from '../../types'

/** A hobby router's usual speed range, used only where a machine record names no range at all. */
export const DEFAULT_ROUTER_MAX_RPM = 24000
export const DEFAULT_ROUTER_MIN_RPM = 8000

/**
 * A copy of `machine` with a spindle speed range where it has none. Only MISSING values are
 * filled; a range the user or the library already set is never touched, so nothing is wiped.
 * A max below the usual minimum (a small spindle) gets a minimum of a third of that max.
 */
export function withSpindleDefaults(machine: MachineConfig): MachineConfig {
  const hasMin = typeof machine.minSpindleRpm === 'number'
  const hasMax = typeof machine.maxSpindleRpm === 'number'
  if (hasMin && hasMax) return machine
  const maxSpindleRpm = hasMax
    ? machine.maxSpindleRpm!
    : Math.max(DEFAULT_ROUTER_MAX_RPM, hasMin ? machine.minSpindleRpm! : 0)
  const minSpindleRpm = hasMin
    ? machine.minSpindleRpm!
    : Math.min(DEFAULT_ROUTER_MIN_RPM, Math.round(maxSpindleRpm / 3 / 100) * 100)
  return { ...machine, minSpindleRpm, maxSpindleRpm }
}
