// Owner 11-25, P3-19: current GRBL documents restore without a flat travel mirror.
import { expect, it } from 'vitest'
import { createSampleMachine } from '../../lib/machine/sampleMachine'
import { recordGrblSettings } from '../../lib/machine/grbl/settings'
import { restoreJobMachines } from '../../lib/machine/restoreJobMachines'
import { machineTravel } from '../../types'
import { useCamStore } from '../../store'

it('restores canonical GRBL travel from a saved job and skips malformed records', async () => {
  const old = useCamStore.getState()
  const machine = recordGrblSettings({ ...createSampleMachine(), id: 'p3-19-restore' }, { 130: '406', 131: '406', 132: '95' })
  expect(machine.controllerDefinition).toBeUndefined()
  expect(machine.travel).toBeUndefined()
  useCamStore.setState({ machineLibrary: [], removedMachineIds: [] })
  try {
    const restored = await restoreJobMachines([async () => [
      { machine: { id: 'malformed', name: 'Malformed', controller: 'grbl', grblSettings: { 130: 'bad', 131: '406' } } },
      { machine: JSON.parse(JSON.stringify(machine)) },
    ]])
    expect(restored).toEqual([machine.name])
    const saved = useCamStore.getState().machineLibrary
    expect(saved).toHaveLength(1)
    expect(saved[0].id).toBe(machine.id)
    expect(saved[0].travel).toBeUndefined()
    expect(machineTravel(saved[0])).toEqual({ x: 406, y: 406, z: 95 })
  } finally {
    useCamStore.setState({ machineLibrary: old.machineLibrary, removedMachineIds: old.removedMachineIds, consoleEvents: old.consoleEvents })
  }
})
