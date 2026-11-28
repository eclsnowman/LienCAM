import { openMachineWindowForNew } from '../../ui2/machine/windowState'
import { openNewMachineLibrary } from '../../ui2/machine/libraryRoute'
import { machineTravel } from '../../types'
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useCamStore } from '../../store'
import { useMachineControl } from '../../store/machineControlStore'
import { MachineLibraryModal } from '../../components/modals/MachineLibraryModal'
import { MachineWindow, MachinePill, closeMachineWindow, openMachineWindow } from '../../ui2/machine'
import { useStartupGate } from '../../components/modals/DemoExamplePickerModal'
import { MachineChoiceModal } from '../../components/modals/MachineChoiceModal'
import { importUccncProfile, previewLocalUccncProfile } from '../../lib/machine/uccncProfileImport'
import { PositionPanel } from '../../components/machine/ControlPage'
import { createCommandRegistry, createDialogStack, createShortcutManager, installShortcutListener } from '../../commands'

const state = () => useCamStore.getState()
const profile = readFileSync('docs/machine/profiles/LienCNCV2.pro', 'utf8')
const initial = structuredClone(state().project.machine)
function Gate() { useStartupGate(); return <MachineChoiceModal /> }
beforeEach(() => {
  localStorage.clear()
  act(() => {
    closeMachineWindow()
    useCamStore.setState({ activeModal: null, machineChoiceRequired: false, machineLibrary: [initial], project: { ...state().project, machine: initial } })
    useMachineControl.setState({ connectionPhase: 'disconnected', connectionKind: 'simulator', homed: false })
  })
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('F1: New machine adds a record with a spindle range and shows it on the Machine page, no second dialog', () => {
  render(<><MachineWindow /><MachineLibraryModal /></>)
  act(() => openMachineWindow())
  fireEvent.click(screen.getByTestId('machine-new'))
  fireEvent.click(screen.getByTestId('machine-new-blank'))
  expect(state().activeModal).toBeNull()
  expect(state().machineLibrary).toHaveLength(2)
  const added = state().machineLibrary[1]
  expect(added.name).toBe('New Machine')
  expect(added.minSpindleRpm).toBeGreaterThan(0)
  expect(added.maxSpindleRpm).toBeGreaterThan(added.minSpindleRpm!)
  expect(screen.getByTestId('machine-window-body').getAttribute('data-machine-id')).toBe(added.id)
  // Use this machine: binds it and closes the page
  fireEvent.click(screen.getByText('Use this machine'))
  expect(state().project.machine.id).toBe(added.id)
  expect(screen.queryByTestId('machine-window')).toBeNull()
})

it('F1b: a common hobby preset is added from the same + and shown with a spindle range', () => {
  render(<MachineWindow />)
  act(() => openMachineWindowForNew())
  expect(screen.getByTestId('machine-new-list')).not.toBeNull()
  fireEvent.click(screen.getByTestId('machine-new-onefinity-woodworker'))
  const added = state().machineLibrary[1]
  expect(added.name).toBe('Onefinity Woodworker')
  expect(machineTravel(added).x).toBe(813)
  expect(added.minSpindleRpm).toBeGreaterThan(0)
  expect(added.maxSpindleRpm).toBeGreaterThan(0)
  expect(screen.getByTestId('machine-window-body').getAttribute('data-machine-id')).toBe(added.id)
})

it('F1c: Use this machine never invents a spindle range on a machine that has none', () => {
  const bare = { ...initial, id: 'bare-spindle', name: 'Bare', minSpindleRpm: undefined, maxSpindleRpm: undefined }
  act(() => useCamStore.setState({ machineLibrary: [initial, bare] }))
  render(<MachineWindow />)
  act(() => openMachineWindow())
  fireEvent.click(screen.getByTestId('machine-library-row-bare-spindle'))
  fireEvent.click(screen.getByText('Use this machine'))
  expect(state().project.machine.id).toBe('bare-spindle')
  expect(state().project.machine.minSpindleRpm).toBeUndefined()
  expect(state().project.machine.maxSpindleRpm).toBeUndefined()
  const record = state().machineLibrary.find(m => m.id === 'bare-spindle')!
  expect(record.minSpindleRpm).toBeUndefined()
  expect(record.maxSpindleRpm).toBeUndefined()
})

it('F2: Import accepts a profile while a GRBL record is selected and creates UCCNC', async () => {
  render(<MachineLibraryModal />)
  act(() => state().openModal('machine-config'))
  const input = document.querySelector<HTMLInputElement>('input[type=file][accept*=".json"]')!
  expect(input.accept).toContain('.pro')
  fireEvent.change(input, { target: { files: [new File([profile], 'LienCNCV2.pro')] } })
  await screen.findByTestId('uccnc-profile-local-source')
  fireEvent.click(screen.getByText('Import these values'))
  await waitFor(() => expect(state().machineLibrary).toHaveLength(2))
  const imported = state().machineLibrary.find(m => m.id !== initial.id)!
  expect(imported.controller).toBe('uccnc')
  // Owner 11-24 / ADR-0040: imported spans have one definition authority.
  expect(machineTravel(imported)).toEqual({ x: 738, y: 724.5, z: 129.2 })
  expect(imported.controllerDefinition?.axes.find(a => a.axis === 'Y')?.slaveAxis).toBe('A')
  expect(state().machineLibrary[0]).toEqual(initial)
})

it('F2: a profile fills the new draft and keeps its edited name without another blank record', async () => {
  render(<><MachineWindow /><MachineLibraryModal /></>)
  act(() => { openMachineWindow(); openNewMachineLibrary() })
  const input = document.querySelector<HTMLInputElement>('input[type=file][accept*=".json"]')!
  expect(input.accept).toContain('.pro')
  fireEvent.change(document.querySelector('.machine-editor input')!, { target: { value: 'My draft' } })
  fireEvent.change(input, { target: { files: [new File([profile], 'LienCNCV2.pro')] } })
  await screen.findByTestId('uccnc-profile-local-source')
  fireEvent.click(screen.getByText('Import these values'))
  expect(state().machineLibrary).toHaveLength(2)
  expect(state().machineLibrary[1]).toMatchObject({ name: 'My draft', controller: 'uccnc' })
  expect(machineTravel(state().machineLibrary[1])).toEqual({ x: 738, y: 724.5, z: 129.2 })
})

it('F3: edits keep the chooser away, refresh the card, and expose one Use control in the dialog', async () => {
  render(<><Gate /><MachinePill /><MachineWindow /><MachineLibraryModal /></>)
  act(() => { openMachineWindow(); state().openModal('machine-config') })
  fireEvent.click(document.querySelector<HTMLButtonElement>('[data-tooltip="New machine"]')!)
  fireEvent.change(screen.getByTestId('machine-controller-select'), { target: { value: 'uccnc' } })
  expect.soft(screen.queryByText('Choose a machine for this project')).toBeNull()
  expect.soft(document.querySelector('.machine-list-item-active .machine-list-meta')?.textContent).toContain('UCCNC')
  const buttons = screen.getAllByRole('button', { name: 'Use this machine' })
  expect(buttons).toHaveLength(1)
  expect(buttons[0].closest('[role=dialog]')).not.toBeNull()
})

it('F4: preview omits unwritten A/B/C Slaveaxis gaps, preserves real gaps and import values', () => {
  const before = importUccncProfile(profile)
  const preview = previewLocalUccncProfile(initial, 'LienCNCV2.pro', profile)
  expect(preview.warnings.filter(w => /axessettingscontrol[ABC]\.Slaveaxis/.test(w))).toEqual([])
  const missing = previewLocalUccncProfile(initial, 'missing.pro', profile.replace(/^Stepsperunit=.*$/m, ''))
  expect(missing.warnings.some(w => w.includes('Stepsperunit'))).toBe(true)
  expect(preview.definition).toEqual(before.definition)
  expect(before.travel).toEqual({ x: 738, y: 724.5, z: 129.2 })
})

it('F5: Escape closes even with the New UI document shortcut listener, and X is labelled', async () => {
  const manager = createShortcutManager({ registry: createCommandRegistry(), dialogs: createDialogStack(), context: () => ({ workspace: 'toolpath' }) })
  const uninstall = installShortcutListener(document, { ...manager, handle: () => true })
  try {
    render(<MachineLibraryModal />)
    act(() => state().openModal('machine-config'))
    expect.soft(document.querySelector('.modal-close-btn')?.getAttribute('aria-label')).toBeTruthy()
    fireEvent.keyDown(screen.getByTestId('machine-controller-select'), { key: 'Escape' })
    await waitFor(() => expect(state().activeModal).toBeNull())
  } finally { uninstall() }
})

it('F7: remounting an announcing position panel in one connection prints advice once', () => {
  const push = vi.spyOn(useMachineControl.getState(), 'pushConsole')
  act(() => useMachineControl.setState({ connectionPhase: 'connected', homed: false }))
  const first = render(<PositionPanel announceNoDatum />)
  first.unmount()
  render(<PositionPanel announceNoDatum />)
  expect(push.mock.calls.filter(([, text]) => text.startsWith('Not homed yet'))).toHaveLength(1)
  act(() => useMachineControl.setState({ connectionPhase: 'disconnected' }))
  act(() => useMachineControl.setState({ connectionPhase: 'connected' }))
  expect(push.mock.calls.filter(([, text]) => text.startsWith('Not homed yet'))).toHaveLength(2)
})

