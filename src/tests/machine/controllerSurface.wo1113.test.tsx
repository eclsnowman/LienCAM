// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDefaultControllerDefinition, type ControllerType, type MachineConfig } from '../../types'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (key) => mem.get(key) ?? null,
  key: (index) => Array.from(mem.keys())[index] ?? null,
  removeItem: (key) => { mem.delete(key) },
  setItem: (key, value) => { mem.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { controllerSurface } = await import('../../lib/machine/controllerSurface')
const { MachineLibraryModal } = await import('../../components/modals/MachineLibraryModal')
const { SettingsModal } = await import('../support/newUiSurfaces')
const { MachineWindow } = await import('../../ui2/machine/MachineWindow')
const { openMachineDefinition, closeMachineWindow } = await import('../../ui2/machine/windowState')
const { PostProcessModal } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')
const { useMachineControl } = await import('../../store/machineControlStore')

const machine: MachineConfig = {
  id: 'wo1113-machine',
  name: 'WO-1113 machine',
  type: 'gantry_router',
  controller: 'uccnc',
  controllerDefinition: createDefaultControllerDefinition(),
  travel: { x: 800, y: 600, z: 100 },
  rapidRate: 6000,
  maxSpindleRpm: 24000,
  minSpindleRpm: 8000,
  spindleDirection: 'cw',
  toolChanger: 'manual',
  coolant: false,
  notes: '',
}

function declare(controller: ControllerType): void {
  const changed = { ...machine, controller }
  act(() => {
    const state = useCamStore.getState()
    useCamStore.setState({
      machineLibrary: [changed],
      project: { ...state.project, machine: changed },
      control: { ...state.control, activeMachineId: changed.id },
    })
  })
}

function open(id: string): void {
  act(() => { useCamStore.getState().openModal(id) })
}

function close(): void {
  act(() => { useCamStore.getState().closeModal() })
}

beforeEach(() => {
  mem.clear()
  declare('uccnc')
  close()
  act(() => {
    useMachineControl.setState({
      connectionPhase: 'disconnected',
      connectionKind: 'serial',
      settings: { 20: '1', 22: '1', 30: '24000' },
      bridgeHello: null,
    })
  })
})

afterEach(() => {
  cleanup()
  close()
})

describe('WO-1113 declared controller surface', () => {
  it('maps every controller-owned fact from one typed resolver', () => {
    expect(controllerSurface({ controller: 'uccnc' })).toMatchObject({
      uccncProfile: true, bridgeSettings: true, grblSettings: false,
      macros: 'uccnc', probeVerbs: 'typed', postFlavour: 'uccnc',
      connectionKinds: ['bridge', 'simulator'],
    })
    expect(controllerSurface({ controller: 'grbl' })).toMatchObject({
      uccncProfile: false, bridgeSettings: false, grblSettings: true,
      macros: 'grbl', probeVerbs: 'text', postFlavour: 'grbl',
      connectionKinds: ['serial', 'simulator'],
    })
  })

  it('changing only the declaration flips every audited surface offline', async () => {
    render(<><MachineLibraryModal /><SettingsModal /><PostProcessModal /><MachineWindow /></>)

    open('machine-config')
    expect(await screen.findByTestId('disclosure-machine-uccnc-profile')).not.toBeNull()
    expect(screen.getByTestId('machine-library-import').getAttribute('data-tooltip'))
      .toBe('Import JSON or UCCNC .pro')
    expect(screen.getByTestId('uccnc-profile-local-input').getAttribute('accept')).toBe('.json,.pro')
    close()

    open('settings')
    // Settings keeps a navigation link to the moved controller page for every declaration.
    expect(screen.getByText('GRBL Controller Settings')).toBeTruthy()
    expect(screen.queryByTestId('settings-grbl-table')).toBeNull()
    close()

    open('post-process')
    await waitFor(() => expect(screen.getByTestId('post-definition-select').querySelector('select')!.selectedOptions[0].textContent).toContain('UCCNC'))
    expect(screen.getByTestId('post-definition-select').querySelector('option[value="grbl"]')).toBeTruthy()
    close()

    open('machine-config')
    const controllerSelect = screen.getByTestId('machine-controller-select') as HTMLSelectElement
    fireEvent.change(controllerSelect, { target: { value: 'grbl' } })
    expect(controllerSelect.value).toBe('grbl')
    await waitFor(() => expect(screen.queryByTestId('disclosure-machine-uccnc-profile')).toBeNull())
    expect(screen.getByTestId('machine-library-import').getAttribute('data-tooltip')).toBe('Import JSON or UCCNC .pro')
    expect(screen.getByTestId('uccnc-profile-local-input').getAttribute('accept')).toBe('.json,.pro')
    close()

    // Runtime state is deliberately untouched: disconnected plus stale serial.
    // The controller declaration is the only changed persisted machine fact.
    declare('grbl')

    open('settings')
    expect(await screen.findByText('GRBL Controller Settings')).not.toBeNull()
    expect(screen.queryByTestId('settings-grbl-table')).toBeNull()
    close()
    act(() => openMachineDefinition('controller'))
    expect(await screen.findByTestId('machine-def-controller-grbl-table-link')).toBeTruthy()
    act(() => closeMachineWindow())
    close()

    open('post-process')
    // WO-2898: a declaration change does not erase this project's last post.
    await waitFor(() => expect(screen.getByTestId('post-definition-select').querySelector('select')!.selectedOptions[0].textContent).toContain('UCCNC'))
    close()
    // A different project still starts on its declared machine's format.
    act(() => useCamStore.setState(s => ({ project: { ...s.project, id: `${s.project.id}-new` } })))
    open('post-process')
    await waitFor(() => expect(screen.getByTestId('post-definition-select').querySelector('select')!.selectedOptions[0].textContent).toContain('GRBL'))
    expect(screen.getByTestId('post-definition-select').querySelector('option[value="uccnc"]')).toBeTruthy()
  })
})
