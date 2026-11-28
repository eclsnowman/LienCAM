import type { MachineConfig } from '../../types'
import { DEFAULT_MACHINE_PROBE_DEFAULTS } from './toolTable'
import { withSpindleDefaults } from './spindleDefaults'

/** A new machine record: a mid-size GRBL router with usable speed and feed defaults. */
export function createBlankMachine(name: string): MachineConfig {
  return withSpindleDefaults({
    id: crypto.randomUUID(),
    name,
    type: 'gantry_router',
    kind: 'router',
    controller: 'grbl',
    travel: { x: 800, y: 600, z: 100 },
    homeConvention: {
      x: { homesToward: 'max', machineZeroAt: 'max' },
      y: { homesToward: 'max', machineZeroAt: 'max' },
      z: { homesToward: 'max', machineZeroAt: 'max' },
    },
    probing: { ...DEFAULT_MACHINE_PROBE_DEFAULTS },
    rapidRate: 5000,
    spindleDirection: 'cw',
    toolChanger: 'manual',
    coolant: false,
    axisLimits: {
      x: { maxCutting: 3000, maxRapid: 5000 },
      y: { maxCutting: 3000, maxRapid: 5000 },
      z: { maxCutting: 1000, maxRapid: 3000 },
    },
    notes: '',
  })
}
