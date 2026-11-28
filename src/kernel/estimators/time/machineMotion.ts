import { machineControllerDefinition } from '../../../types'
// WO-3034 (alpha.3 A3-21): re-hosted copy of src/lib/simulation/machineCutTimeMotion.ts for the kernel estimators
// (draft WO-A3-21: today's time model is re-hosted as copies; the current engine's
// file is not touched). Kept verbatim below this header so post-plan time equals
// the store's estimatedCutTimeMs; estimators.wo3034.test.ts pins that parity.
// WO-2024: the machine facts the cut-time estimate needs, read from the
// machine's own controller definition. The same reads the feed-estimate panel
// makes (ToolpathFeedEstimatePanel: machineAxisAccelerations /
// machineStopAtAngleDeg), in lib/ so the store and the simulator can reach
// them without importing a component.
//
// Architect 11-13: a machine with no definition, or one missing an XYZ acceleration,
// takes DEFAULT_AXIS_ACCELERATION_MM_S2 on that axis (the link pricer's number too).

import { DEFAULT_AXIS_ACCELERATION_MM_S2, controllerSettingNumber, machineVelocityCaps, type AxisDefinition, type MachineConfig } from '../../../types'
import type { CutTimeMotion } from './runtime'

function positiveAxisValue(
  axes: readonly AxisDefinition[] | undefined,
  axis: AxisDefinition['axis'],
  field: 'acceleration' | 'maxVelocity',
): number | undefined {
  const value = axes?.find((candidate) => candidate.axis === axis)?.[field]
  return Number.isFinite(value) && (value as number) > 0 ? value : undefined
}

export function machineCutTimeMotion(
  machine: Pick<MachineConfig, 'controller' | 'controllerDefinition' | 'axisLimits'>,
): CutTimeMotion | null {
  const axes = machineControllerDefinition(machine)?.axes
  // Architect 11-13: an axis the machine states no acceleration for takes the one shared
  // default, the same number the link pricer uses; the machine's own value always wins.
  const stated = { x: positiveAxisValue(axes, 'X', 'acceleration'), y: positiveAxisValue(axes, 'Y', 'acceleration'), z: positiveAxisValue(axes, 'Z', 'acceleration') }
  const x = stated.x ?? DEFAULT_AXIS_ACCELERATION_MM_S2
  const y = stated.y ?? DEFAULT_AXIS_ACCELERATION_MM_S2
  const z = stated.z ?? DEFAULT_AXIS_ACCELERATION_MM_S2
  const setting = (key: string) => controllerSettingNumber(
    machineControllerDefinition(machine)?.settings,
    machine.controller,
    key,
  )
  const stop = setting('Generalsettings.Stopatangle')
  const stopAtAngleDeg = stop !== null && stop >= 0 && stop <= 180 ? stop : undefined
  // F1: the definition's max velocity, lowered by the typed axis rapid.
  const maxVelocityMmMin = machineVelocityCaps(machine)
  // WO-2148: UCCNC joins short G1 moves before planning them - only when the
  // profile states all three limits.
  const linearErrorMm = setting('Generalsettings.Linearerror')
  const maxAddMm = setting('Generalsettings.MaxLinearaddlenght')
  const maxUnifiedMm = setting('Generalsettings.MaxLinearunificationlenght')
  const linearUnification = [linearErrorMm, maxAddMm, maxUnifiedMm].every((v) => v !== null && v > 0)
    ? { linearErrorMm: linearErrorMm as number, maxAddMm: maxAddMm as number, maxUnifiedMm: maxUnifiedMm as number }
    : undefined
  const assumed = (['x', 'y', 'z'] as const).filter(axis => stated[axis] === undefined).map(axis => axis.toUpperCase())
  const facts = [`acceleration X ${x} / Y ${y} / Z ${z} mm/s^2${assumed.length ? ` (${assumed.join(', ')} assumed: the machine states none)` : ''}`]
  if (maxVelocityMmMin.x || maxVelocityMmMin.y || maxVelocityMmMin.z) {
    facts.push(`max velocity X ${maxVelocityMmMin.x ?? '-'} / Y ${maxVelocityMmMin.y ?? '-'} / Z ${maxVelocityMmMin.z ?? '-'} mm/min`)
  }
  if (stopAtAngleDeg !== undefined) facts.push(`full stop at corners over ${stopAtAngleDeg} deg`)
  if (linearUnification) {
    facts.push(`short moves joined: up to ${linearUnification.maxAddMm} mm each, lines up to ${linearUnification.maxUnifiedMm} mm within ${linearUnification.linearErrorMm} mm`)
  }
  return {
    axisAccelerations: { x, y, z },
    maxVelocityMmMin,
    stopAtAngleDeg,
    ...(linearUnification ? { linearUnification } : {}),
    facts,
    ...(assumed.length ? { assumedAccelerationAxes: assumed } : {}),
  }
}
