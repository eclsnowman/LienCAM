import { useCamStore } from '../../store'
import { textFor } from '../../i18n'
import { createBlankMachine } from '../../lib/machine/blankMachine'
import { EXAMPLE_MACHINES, createExampleMachine } from '../../lib/machine/exampleMachines'
import { withSpindleDefaults } from '../../lib/machine/spindleDefaults'
import type { MachineConfig } from '../../types'
import { setMachinePage, setMachineWindowMachine } from './windowState'

let newDraft = false

/** The full editor's "New machine" intent (the Machine page no longer uses it). */
export function openNewMachineLibrary(): void {
  newDraft = true
  useCamStore.getState().openModal('machine-config')
}

export function takeNewMachineDraft(): boolean {
  const requested = newDraft
  newDraft = false
  return requested
}

function showNew(machine: MachineConfig): void {
  useCamStore.getState().addMachineToLibrary(machine)
  setMachineWindowMachine(machine.id)
  setMachinePage('overview')
}

/** A blank machine in the library, shown on the Machine page's Overview. No second dialog. */
export function addNewMachine(): void {
  showNew(createBlankMachine(textFor('setup-stock-tools-machine-post')('MachineLibraryModal.new_machine')))
}

/** A common hobby machine from the preset list, with its published figures and a spindle range. */
export function addPresetMachine(key: string): void {
  const preset = EXAMPLE_MACHINES.find(e => e.key === key)
  if (!preset) return
  showNew(withSpindleDefaults({ ...createExampleMachine(preset), name: preset.name }))
}
