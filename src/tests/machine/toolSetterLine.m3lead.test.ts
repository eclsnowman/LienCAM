// The Overview's Probing card names where the tool setter is wired. A setter that shares the probe
// input (no second probe input assigned, its location stated) reads as on that input, not as
// "not wired"; a setter with its own input names that pin; no setter at all stays "not wired".
import { describe, expect, it } from 'vitest'
import { overviewFacts } from '../../lib/machine/overviewFacts'
import { AXIS_NAMES, createDefaultControllerDefinition, type MachineConfig } from '../../types'

function machine(opts: { probe?: [number, number]; probe2?: [number, number]; setter?: boolean }): MachineConfig {
  const def = createDefaultControllerDefinition(AXIS_NAMES)
  const pin = (p?: [number, number]) => (p ? { port: p[0], pin: p[1] } : { port: 0, pin: 0 })
  return {
    id: 'm', name: 'Router', type: 'gantry_router', controller: 'grbl',
    travel: { x: 800, y: 800, z: 120 }, rapidRate: 5000, spindleDirection: 'cw',
    toolChanger: 'manual', coolant: false, notes: '',
    controllerDefinition: { ...def, io: { ...def.io, probe: pin(opts.probe), probe2: pin(opts.probe2) } },
    ...(opts.setter ? { probing: { toolSetter: { x: 738, y: 724.5, z: 120 } } } : {}),
  } as MachineConfig
}

const setterLine = (m: MachineConfig) => overviewFacts(m).probing.find(l => l.startsWith('Tool setter:'))

describe('Overview tool setter line', () => {
  it('a setter sharing the probe input reads as on that input', () => {
    expect(setterLine(machine({ probe: [2, 5], setter: true }))).toBe('Tool setter: on the probe input (2:5)')
  })
  it('a setter on its own input names that pin', () => {
    expect(setterLine(machine({ probe: [2, 5], probe2: [2, 6], setter: true }))).toBe('Tool setter: 2:6')
  })
  it('no setter location and no second input stays not wired', () => {
    expect(setterLine(machine({ probe: [2, 5] }))).toBe('Tool setter: not wired')
  })
})
