import { machineControllerDefinition } from '../../types'
// WO-3353: the machine's safe Z, said out loud. A machine with no usable safe Z starts and
// restarts its program at the work clearance height (the post's own comment says so); the Machine
// and Post cards warn about it and offer a RECOMMENDED value from the machine's own geometry,
// which the operator approves or edits. Nothing here sets a value by itself.
import { enabledControlAxes, isRotaryAxis } from '../../lib/machine/controller'
import { useCamStore } from '../../store'
import {
  axisTravelArea, definitionStatesAxisSoftLimits, machineHasNoHomeSwitches, machineHomeConvention, machineSafeZ, machineTravel,
  withMachineSafeZ, type MachineConfig,
} from '../../types'

/** A safe Z the post can use: one that exists and does not round to Z0 at the post's 3 decimals
 *  (the post refuses a machine Z0 start: zero is the bottom of travel on some machines). */
export function hasUsableSafeZ(machine: MachineConfig): boolean {
  const z = machineSafeZ(machine)?.z
  return z !== undefined && Math.abs(z) >= 0.0005
}

/** Why the recommendation is what it is: a gantry parks its spindle up and out of the way near
 *  the top of Z travel; a column (knee or bed mill) raises its Z the same way. */
export type SafeZShape = 'gantry' | 'column'

export interface SafeZRecommendation {
  /** Machine coordinates, mm. */
  readonly z: number
  readonly shape: SafeZShape
  /** How far below the top of Z travel, mm. */
  readonly below: number
}

/** How far under the top of travel the recommendation sits: clear of the home switch, still
 *  near the top. 5 mm, or a tenth of a short Z travel. */
export function clearanceBelowTop(zTravel: number): number {
  return Math.min(5, Math.round(zTravel) / 10)
}

/** The top of Z travel in machine coordinates, when the record says where it is: stated soft
 *  limits first, else the home end and where machine zero sits. Null when nobody has said. */
function topOfZ(machine: MachineConfig, zTravel: number): number | null {
  const z = machineControllerDefinition(machine)?.axes.find(a => a.axis === 'Z')
  if (z && definitionStatesAxisSoftLimits(machine, 'Z') && Number.isFinite(z.softLimitMax)) return axisTravelArea(z).max
  if (machineHasNoHomeSwitches(machine)) return null
  const home = machineHomeConvention(machine)?.z
  if (!home) return null
  if (home.homePositionMm !== undefined && Number.isFinite(home.homePositionMm)) {
    return home.homesToward === 'max' ? home.homePositionMm : home.homePositionMm + zTravel
  }
  if (home.machineZeroAt === 'max') return 0
  if (home.machineZeroAt === 'min') return zTravel
  return null
}

/**
 * THE RECOMMENDED SAFE Z for a plain XYZ machine, from its own geometry: just under the top of Z
 * travel. Null when the machine has a rotary axis (out of scope), when its shape is not stated
 * (custom), or when the record does not say where the top of Z is.
 */
export function recommendSafeZ(machine: MachineConfig): SafeZRecommendation | null {
  if (enabledControlAxes(machineControllerDefinition(machine)).some(isRotaryAxis)) return null
  const shape: SafeZShape | null = machine.type === 'gantry_router' || machine.type === 'moving_table'
    ? 'gantry'
    : machine.type === 'vertical_mill' ? 'column' : null
  if (shape === null) return null
  const zTravel = machineTravel(machine).z
  if (!Number.isFinite(zTravel) || zTravel <= 0) return null
  const top = topOfZ(machine, zTravel)
  if (top === null) return null
  const below = clearanceBelowTop(zTravel)
  const z = Math.round((top - below) * 10) / 10
  return Math.abs(z) < 0.0005 ? null : { z, shape, below }
}

/** The operator's approved safe Z, written the way the Machine window's Save writes a machine:
 *  the library entry and, when it is the project's machine, the project's copy. */
export function saveMachineSafeZ(machineId: string, z: number): void {
  const s = useCamStore.getState()
  const inLibrary = s.machineLibrary.find(m => m.id === machineId)
  if (inLibrary) s.updateMachineInLibrary(machineId, withMachineSafeZ(inLibrary, z))
  if (s.project.machine.id === machineId) s.setProjectMachine(withMachineSafeZ(s.project.machine, z))
}
