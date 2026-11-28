// @vitest-environment jsdom
//
// WO-3390 (design W3-3): the Machine window's Probing area is built from the kit and writes the same
// record as the classic area (machine.probing, the one editor, WO-1693): kit rows in four kit
// sections, the probe and tool-setter pin boxes kept, Save stores what was typed, and a blank
// tool-setter axis removes that axis (blank is absent, zero is stated).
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

function seed(overrides: Partial<MachineConfig> = {}) {
  const machine: MachineConfig = { ...state().project.machine, id: 'wo3390-p', name: 'Bench router', controller: 'grbl', controllerDefinition: createDefaultControllerDefinition(), ...overrides }
  act(() => { useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null }) })
}

const box = (testId: string) => within(screen.getByTestId(testId)).getByRole('textbox') as HTMLInputElement
const type = (testId: string, value: string) => {
  const input = box(testId)
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}

beforeEach(() => { localStorage.clear(); act(() => { closeMachineWindow() }) })
afterEach(cleanup)

describe('WO-3390 Probing area from the kit', () => {
  it('draws kit sections and rows with no classic inline-styled labels, and keeps the pin boxes', () => {
    seed({ probing: { ...state().project.machine.probing, slowFeed: 30, toolSetter: { x: -12.5 } } as MachineConfig['probing'] })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('probing') })
    const area = screen.getByTestId('machine-def-probing-area')
    expect(area.classList.contains('ui2-machine-areabody')).toBe(true)
    // 11-04 (WO-1817 gap): a fifth section, the probe's calibration, joined the four
    expect(area.querySelectorAll('.kit-section')).toHaveLength(5)
    // 2 pins + 3 tool-setter axes + 4 feeds + 5 geometry
    expect(area.querySelectorAll('.kit-proprow')).toHaveLength(14)
    expect(area.querySelectorAll('label[style]')).toHaveLength(0)
    // review (11-04): the pins are the shared kit PinField, each box named (Port, Pin, polarity)
    for (const id of ['machine-def-panel-probing-pin-probe', 'machine-def-panel-probing-pin-probe2']) {
      expect(screen.getByTestId(id).classList.contains('ui2-machine-pin')).toBe(true)
      expect(screen.getByTestId(`${id}-port`)).toBeTruthy()
      expect(screen.getByTestId(`${id}-pin`)).toBeTruthy()
    }
    expect(area.querySelector('.ui2-machine-legacy')).toBeNull()
    expect(Number(box('machine-def-panel-probing-field-slowFeed').value)).toBe(30)
    expect(Number(box('machine-def-panel-tool-setter-x').value)).toBe(-12.5)
    expect(box('machine-def-panel-tool-setter-y').value).toBe('')
    // review (11-04): an unset axis says so, and no internal record or setting names in the words
    expect(box('machine-def-panel-tool-setter-y').placeholder).toBe('not set')
    expect(area.textContent).not.toMatch(/MachineProbeDefaults|io\.probe/)
  })

  it('writes the probe defaults and the tool setter to the same record on Save; a blank axis is removed', () => {
    seed({ probing: { ...state().project.machine.probing, toolSetter: { x: -12.5, y: 40 } } as MachineConfig['probing'] })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('probing') })
    type('machine-def-panel-probing-field-fastFeed', '150')
    type('machine-def-panel-probing-field-padThickness', '2')
    type('machine-def-panel-tool-setter-z', '0')
    type('machine-def-panel-tool-setter-y', '')
    type('machine-def-panel-probing-pin-probe-port', '2')
    type('machine-def-panel-probing-pin-probe-pin', '15')
    fireEvent.click(screen.getByTestId('machine-def-save'))
    const probing = state().machineLibrary[0].probing!
    expect(probing.fastFeed).toBe(150)
    expect(probing.padThickness).toBe(2)
    expect(probing.toolSetter).toEqual({ x: -12.5, z: 0 })
    expect(state().machineLibrary[0].controllerDefinition?.io.probe).toMatchObject({ port: 2, pin: 15 })
  })

  it('WO-1817: shows the probe calibration from the one reader: UNCALIBRATED is a short status, a stated tip diameter and runout are shown', () => {
    seed({ probeCalibration: undefined })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('probing') })
    const state = screen.getByTestId('machine-def-panel-probing-calibration-state')
    expect(state.getAttribute('data-calibration-state')).toBe('uncalibrated')
    // The owner 11-14 17:08Z: one short plain status in the header row; the why behind the ? help only.
    expect(state.textContent).toBe('Tip: not set')
    expect(state.closest('.ui2-machine-prose-warn')).toBeNull()
    expect(screen.queryByTestId('machine-def-panel-probing-calibration-warning')).toBeNull()
    expect(screen.getByTestId('machine-def-panel-probing-calibration-help').getAttribute('aria-label')).toBe('About probe calibration')
    expect(screen.queryByTestId('machine-def-panel-probing-calibration-tip-diameter')).toBeNull()
    cleanup()
    act(() => { closeMachineWindow() })
    const today = new Date().toISOString().slice(0, 10)
    seed({ probeCalibration: { tipDiameter: { valueMm: 2, provenance: 'stated', date: today }, runout: { valueMm: 0.01, provenance: 'measured', date: today } } as MachineConfig['probeCalibration'] })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('probing') })
    expect(screen.getByTestId('machine-def-panel-probing-calibration-state').getAttribute('data-calibration-state')).toBe('stated')
    expect(screen.getByTestId('machine-def-panel-probing-calibration-tip-diameter').textContent).toMatch(/Tip diameter: 2 mm \(radius 1 mm\), stated/)
    expect(screen.getByTestId('machine-def-panel-probing-calibration-runout').textContent).toMatch(/Runout: 0.01 mm, measured/)
    expect(screen.queryByTestId('machine-def-panel-probing-calibration-warning')).toBeNull()
  })
})
