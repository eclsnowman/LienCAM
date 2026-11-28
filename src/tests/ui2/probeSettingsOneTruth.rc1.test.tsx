// @vitest-environment jsdom
//
// rc1 (S13 machine-seat probing): a probe setting has ONE value. The Machine window's Probing
// area shows the value the probing routines will use, a Save there is what they use next, and
// it is still there when the area is opened again. A value typed on the Tools tab (stored as the
// machine's probe override) used to shadow the Probing area silently: the area read Maximum
// search 50 while every routine searched the Tools tab's 100.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createDefaultControllerDefinition, type MachineConfig } from '../../types'
import { DEFAULT_MACHINE_PROBE_DEFAULTS, machineProbeOverride, resolveProbeConfig } from '../../lib/machine/toolTable'
import { MachineWindow, closeMachineWindow, openMachineDefinition } from '../../ui2/machine'

vi.mock('../../lib/machine/machineSession', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...(await importOriginal<typeof import('../../lib/machine/machineSession')>()),
    estopNeedsReset: () => false,
  })
})

const state = () => useCamStore.getState()
const stored = () => state().machineLibrary[0]
/** What every probing routine is handed for this machine. */
const used = () => resolveProbeConfig(stored().probing, machineProbeOverride(stored()))

const box = (testId: string) => within(screen.getByTestId(testId)).getByRole('textbox') as HTMLInputElement
const type = (testId: string, value: string) => {
  const input = box(testId)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
const open = () => {
  render(<MachineWindow />)
  act(() => { openMachineDefinition('probing') })
}
const reopen = () => {
  cleanup()
  act(() => { closeMachineWindow() })
  open()
}

beforeEach(() => {
  localStorage.clear()
  act(() => { closeMachineWindow() })
  const machine: MachineConfig = {
    ...state().project.machine,
    id: 'rc1-probe-truth',
    name: 'Bench router',
    controller: 'uccnc',
    controllerDefinition: createDefaultControllerDefinition(),
    probing: { ...DEFAULT_MACHINE_PROBE_DEFAULTS, maxTravel: 50, overtravel: 5 },
    // What the Tools tab's "Max travel 100" leaves on the record.
    probeOverrides: { maxTravel: 100 },
  }
  act(() => { useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null }) })
})
afterEach(cleanup)

describe('rc1: one value per probe setting', () => {
  it('the Probing area shows the search the routines use, and a Save there is what they use next', () => {
    open()
    expect(Number(box('machine-def-panel-probing-field-maxTravel').value)).toBe(used().maxTravel)
    expect(used().maxTravel).toBe(100)

    type('machine-def-panel-probing-field-maxTravel', '40')
    type('machine-def-panel-probing-field-overtravel', '8')
    fireEvent.click(screen.getByTestId('machine-def-save'))
    expect(used().maxTravel).toBe(40)
    expect(used().overtravel).toBe(8)

    reopen()
    expect(Number(box('machine-def-panel-probing-field-maxTravel').value)).toBe(40)
    expect(Number(box('machine-def-panel-probing-field-overtravel').value)).toBe(8)
  })
})
