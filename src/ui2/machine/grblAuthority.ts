import { cloneGrblSettings } from '../../lib/machine/grbl/settings'
// WO-3321: which per-axis numbers a GRBL board owns, read the way today's Machine area reads them
// (components/machine/definition/MachineArea.tsx, WO-1690): the live $ settings while a serial
// GRBL session is connected, else the record's own copy. Where GRBL owns a number the Machine page
// shows the controller's value and offers no second editor for it. Only a GRBL machine reads
// $100-$132; another controller keeps its own values whatever board is connected.
import { useMachineControl } from '../../store/machineControlStore'
import { controllerSurface } from '../../lib/machine/controllerSurface'
import { grblFlag, grblMaskBit } from '../../lib/machine/grbl/settings'
import type { AxisName, MachineConfig } from '../../types'

export interface GrblAuthority {
  /** The machine is GRBL and its record or board carries travel/homing settings. */
  readonly owns: boolean
  /** A $ value, or null when neither the board nor the record states it. */
  value(id: number): string | null
  /** $base + the axis offset (X 0, Y 1, Z 2); null for other axes or another controller. */
  axisValue(axis: AxisName, base: number): string | null
  /** $23's bit for the axis: the homing direction GRBL uses. */
  direction(axis: AxisName): 'negative' | 'positive' | null
  /** GRBL owns this axis's travel and homing ($130+, $23, $25). */
  ownsAxis(axis: AxisName): boolean
  /** GRBL's own polarity masks ($3 dir, $5 limit/home), never a second editor. */
  polarityFor(axis: AxisName, field: string, words: { dir: string; limits: string }): { value: boolean; setting: string } | null
  /** $24 and $27 when GRBL owns the homing timing. */
  homing(axis: AxisName): { slowSpeed: string; backOff: string } | null
  onOff(id: number): 'on' | 'off' | null
}

const OFFSET: Partial<Record<AxisName, number>> = { X: 0, Y: 1, Z: 2 }

export function useGrblAuthority(machine: MachineConfig): GrblAuthority {
  const connectionPhase = useMachineControl(s => s.connectionPhase)
  const connectionKind = useMachineControl(s => s.connectionKind)
  const reported = useMachineControl(s => s.settings)
  const grbl = controllerSurface(machine).grblSettings
  const live = connectionPhase === 'connected' && connectionKind === 'serial' ? reported : undefined
  const value = (id: number): string | null => live?.[id] ?? cloneGrblSettings(machine)?.[id] ?? null
  const record = live ?? cloneGrblSettings(machine) ?? {}
  const rows = [20, 21, 22, 23, 24, 25, 26, 27, 130, 131, 132].some(id => value(id) !== null)
  const owns = Boolean(grbl) && rows
  const axisValue = (axis: AxisName, base: number) => {
    const offset = OFFSET[axis]
    return !grbl || offset === undefined ? null : value(base + offset)
  }
  return {
    owns,
    value,
    axisValue,
    direction(axis) {
      const offset = OFFSET[axis]
      const mask = value(23)
      if (offset === undefined || mask === null || !Number.isSafeInteger(Number(mask))) return null
      return (Number(mask) & (1 << offset)) !== 0 ? 'negative' : 'positive'
    },
    ownsAxis: axis => owns && OFFSET[axis] !== undefined,
    polarityFor(axis, field, words) {
      const offset = OFFSET[axis]
      if (!grbl || offset === undefined) return null
      if (field === 'dirPin') {
        const v = grblMaskBit(record, 3, offset)
        return v === null ? null : { value: v, setting: words.dir }
      }
      if (field === 'homePin' || field === 'limitMinusPin' || field === 'limitPlusPin') {
        const v = grblFlag(record, 5)
        return v === null ? null : { value: v, setting: words.limits }
      }
      return null
    },
    homing(axis) {
      if (!owns || OFFSET[axis] === undefined) return null
      const slowSpeed = value(24)
      const backOff = value(27)
      return slowSpeed === null || backOff === null ? null : { slowSpeed, backOff }
    },
    onOff(id) {
      const v = value(id)
      return v === null ? null : Number(v) === 0 ? 'off' : 'on'
    },
  }
}
