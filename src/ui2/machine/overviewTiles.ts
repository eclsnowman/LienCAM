import { machineControllerDefinition } from '../../types'
// WO-3321: the facts each Overview tile carries (M1 w2-machine: three short label/value lines per
// area). One pure read of the machine record; the words come from the screen's catalogue and
// every number goes through the units service. Nothing here decides or refuses anything.
import { units } from '../../lib/units'
import { resolveHomingOrder } from '../../lib/machine/controller'
import { controllerSettingValue, isPinAssigned, machineTravel, unsentSettingValue, type MachineConfig, type PinRef } from '../../types'
import type { DefinitionArea } from './windowState'

export type TileArea = Exclude<DefinitionArea, 'overview'>
export const TILE_AREAS: readonly TileArea[] = ['machine', 'spindle', 'outputs', 'probing', 'controller', 'allSettings']

/** The catalogue keys of the facts' labels. */
export type FactKey =
  | 'factTravel' | 'factHoming' | 'factRapid' | 'factDrive' | 'factSpeed' | 'factDirection' | 'factOutputs'
  | 'factProbe' | 'factToolSetter' | 'factProbeFeed' | 'factController' | 'factEstop' | 'factFaults'
  | 'factSettings' | 'factUnsent' | 'factSearch'

/** A fact as a catalogue key for its label and the value to show (already formatted); an output
 *  is labelled by its own name. */
export interface TileFact { readonly label: FactKey; readonly value: string; readonly params?: Readonly<Record<string, string>> }

/** Words the facts need that are values, not labels (the screen resolves them). */
export interface TileWords {
  notSet: string
  notWired: string
  none: string
  cw: string
  ccw: string
  vfd: string
  controllerOutput: string
  relay: string
  byName: string
  homingOrder(order: readonly string[]): string
  faults(count: number): string
}

const pin = (p: PinRef | undefined, w: TileWords) => (p && isPinAssigned(p) ? `${p.port}:${p.pin}` : w.notWired)

export function tileFacts(machine: MachineConfig, area: TileArea, w: TileWords, problems: number): readonly TileFact[] {
  const def = machineControllerDefinition(machine)
  switch (area) {
    case 'machine': {
      const t = machineTravel(machine)
      const len = (v: number) => units.formatLength(v, { withUnit: false, precision: 1, trim: true })
      return [
        { label: 'factTravel', value: `${len(t.x)} × ${len(t.y)} × ${len(t.z)}` },
        { label: 'factHoming', value: w.homingOrder(resolveHomingOrder(def)) },
        { label: 'factRapid', value: units.formatFeed(machine.rapidRate, { precision: 0 }) },
      ]
    }
    case 'spindle': {
      const lo = machine.minSpindleRpm
      const hi = machine.maxSpindleRpm
      const rpm = (v: number | undefined) => (v === undefined ? w.notSet : units.formatSpeed(v, { withUnit: false }))
      return [
        { label: 'factDrive', value: drivenByModbus(machine) ? w.vfd : (def?.outputs ?? []).some(o => o.besideWord) ? w.relay : w.controllerOutput },
        { label: 'factSpeed', value: lo === undefined && hi === undefined ? w.notSet : `${rpm(lo)}–${rpm(hi)} rpm` },
        { label: 'factDirection', value: machine.spindleDirection === 'cw' ? w.cw : w.ccw },
      ]
    }
    case 'outputs': {
      const outputs = def?.outputs ?? []
      if (outputs.length === 0) return [{ label: 'factOutputs', value: w.none }]
      return outputs.slice(0, 3).map(o => ({ label: 'factOutputs', params: { name: o.name }, value: `${o.onCode} · ${pin(o.pin, w)}` }))
    }
    case 'probing':
      return [
        { label: 'factProbe', value: pin(def?.io.probe, w) },
        { label: 'factToolSetter', value: pin(def?.io.probe2, w) },
        { label: 'factProbeFeed', value: machine.probing ? units.formatFeed(machine.probing.slowFeed, { precision: 0 }) : w.notSet },
      ]
    case 'controller':
      return [
        { label: 'factController', value: machine.controller.toUpperCase() },
        { label: 'factEstop', value: pin(def?.io.estop, w) },
        { label: 'factFaults', value: w.faults(problems) },
      ]
    case 'allSettings':
      return [
        { label: 'factSettings', value: String(def?.settings?.length ?? 0) },
        { label: 'factUnsent', value: String(machine.unsentSettings?.length ?? 0) },
        { label: 'factSearch', value: w.byName },
      ]
  }
}

/** The spindle is driven over Modbus: a spindle link, or the profile's Modbus connection switched
 *  on (read the way the Overview facts read it: the typed setting, else the unsent text). */
function drivenByModbus(machine: MachineConfig): boolean {
  if (machine.spindleLinkDefinition != null) return true
  const key = 'Modbus_connection_0.Enabled'
  const typed = machineControllerDefinition(machine) ? controllerSettingValue(machineControllerDefinition(machine)!.settings, machine.controller, key) : null
  if (typed?.kind === 'boolean') return typed.value
  return (unsentSettingValue(machine.unsentSettings, machine.controller, key) ?? '').toLowerCase() === 'true'
}
