// @vitest-environment jsdom
//
// WO-3390 (design W3-3): the Machine window's All settings area. The classic table stays (one
// writer per fact, WO-1689/WO-1720) inside a kit-dressed block; its windowed list fills the pane's
// measured height instead of a fixed 480 px, and its columns share the width under 960 px.
// jsdom does no layout, so the sizing is read from the sheet; the captures prove the look
// (src/tests/evidence/WO-3390/).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createDefaultControllerDefinition, type MachineConfig } from '../../types'
import { MachineWindow, closeMachineWindow, openMachineDefinition } from '../../ui2/machine'

vi.mock('../../lib/machine/machineSession', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...(await importOriginal<typeof import('../../lib/machine/machineSession')>()),
    estopNeedsReset: () => false,
  })
})

const state = () => useCamStore.getState()
const sheet = readFileSync(path.resolve('src/ui2/machine/machine.css'), 'utf8')

function seed(overrides: Partial<MachineConfig> = {}) {
  const machine: MachineConfig = { ...state().project.machine, id: 'wo3390-s', name: 'Bench router', controller: 'grbl', controllerDefinition: createDefaultControllerDefinition(), ...overrides }
  act(() => { useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null }) })
}

beforeEach(() => { localStorage.clear(); act(() => { closeMachineWindow() }) })
afterEach(cleanup)

describe('WO-3390 All settings area', () => {
  it('draws the one table inside the kit-dressed block', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('allSettings') })
    const block = screen.getByTestId('machine-def-area-all-settings')
    expect(block.classList.contains('ui2-machine-allsettings')).toBe(true)
    expect(within(block).getByTestId('machine-def-all-settings-table')).toBeTruthy()
    expect(screen.getAllByTestId('machine-def-all-settings')).toHaveLength(1)
  })

  it('the list fills the pane (not a fixed 480 px), and the columns share a narrow width', () => {
    expect(sheet).toMatch(/\.ui2-machine-allsettings \[data-testid='machine-def-all-settings-viewport'\] \{[^}]*flex: 1 1 0;[^}]*height: auto !important;/)
    expect(sheet).toMatch(/\.ui2-machine-definition\[data-page='allSettings'\] \{[^}]*min-height: 100%;/)
    expect(sheet).toMatch(/@container \(max-width: 960px\)/)
    // the count sits beside the filters, not pinned to the far right (proximity rule)
    expect(sheet).toMatch(/\[data-testid='machine-def-all-settings-count'\] \{ margin-left: 0 !important;/)
  })

  it('still writes through the same table: a named field typed and saved', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('allSettings') })
    const row = screen.getByTestId('machine-def-all-settings-row-machine-axessettingscontrolX.Stepsperunit')
    const input = within(row).getByRole('textbox')
    fireEvent.change(input, { target: { value: '800' } })
    fireEvent.blur(input)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    expect(state().machineLibrary[0].controllerDefinition?.axes.find(a => a.axis === 'X')?.stepsPerUnit).toBe(800)
  })
})
