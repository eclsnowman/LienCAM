import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
// Owner 2026-11-09, MC card on PR #726: keep one editing home per value.
// Round 5b: Advanced folds by default; field-access assertions open it explicitly.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createDefaultControllerDefinition, type MachineConfig } from '../../types'
import { MachineWindow, closeMachineWindow, openMachineDefinition } from '../../ui2/machine'
import { buildAllSettingsRows } from '../../components/machine/definition/AllSettingsTable'
import { vfdLinkFromTemplate, type VfdDefinition } from '../../lib/machine/vfd'
import { BUILT_IN_VFD_PROFILES } from '../../lib/machine/vfd/vfdProfiles'
import { linkFromVfdProfile } from '../../lib/machine/vfd/vfdLibrary'
import { compileVfdDefinition, vfdSetpointWord } from '../../lib/machine/vfd/vfdRuntime'
import { HUANYANG_GT } from '../../lib/machine/vfd/huanyangGt'

vi.mock('../../lib/machine/machineSession', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...(await importOriginal<typeof import('../../lib/machine/machineSession')>()), estopNeedsReset: () => false,
  })
})
const state = () => useCamStore.getState()
function seed(extra: Partial<MachineConfig> = {}) {
  const machine: MachineConfig = { ...state().project.machine, id: 'value-homes', name: 'Bench router', controller: 'uccnc',
    controllerDefinition: { ...createDefaultControllerDefinition(), outputs: [{ name: 'Spindle relay', onCode: 'M3', offCode: 'M5', pin: { port: 1, pin: 5, negate: false }, onDelayMs: 0 }] }, spindleDrive: { kind: 'modbus-vfd' },
    spindleLinkDefinition: vfdLinkFromTemplate('huanyang-gt', 'value-homes'), maxSpindleRpm: 24000, minSpindleRpm: 6000, spindleDirection: 'cw', ...extra }
  act(() => useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null }))
  return machine
}
beforeEach(() => { localStorage.clear(); act(() => closeMachineWindow()) })
afterEach(cleanup)

describe('WO-3390 one home per spindle value', () => {
  it('round 5b folds Advanced by default and saves fixed choices with their original types', async () => {
    seed()
    render(<MachineWindow />)
    act(() => openMachineDefinition('spindle'))
    const advanced = screen.getByRole('button', { name: 'Advanced' })
    expect(advanced.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByTestId('machine-def-vfd-direction-inverted')).toBeNull()
    fireEvent.click(advanced)
    expect(advanced.getAttribute('aria-expanded')).toBe('true')
    expect(within(screen.getByTestId('vfd-advanced')).getByRole('checkbox', { name: 'Reverse spindle direction' })).toBeTruthy()
    const fields = [
      ['link.parity', ['none', 'even', 'odd'], 'even'],
      ['link.rs485', ['two-wire', 'four-wire', 'none'], 'four-wire'],
      ['link.stopBits', ['1', '2'], '2'],
      ['link.dataBits', ['7', '8'], '7'],
      ['protocol.wordOrder', ['high-first', 'low-first'], 'low-first'],
      ['protocol.readFunction', ['1', '3', '4'], '4'],
      ['protocol.writeFunction', ['5', '6', '16'], '16'],
    ] as const
    for (const [path, options, value] of fields) {
      const home = screen.getByTestId('vfd-advanced').querySelector(`[data-value-home="spindleLinkDefinition.${path}"]`) as HTMLElement
      const select = within(home).getByRole('combobox')
      expect(within(select).getAllByRole('option').map(el => (el as HTMLOptionElement).value)).toEqual(options)
      expect(home.querySelector('input')).toBeNull()
      fireEvent.change(select, { target: { value } })
    }
    expect(state().project.machine.spindleLinkDefinition?.protocol.wordOrder).toBe('high-first')
    fireEvent.click(advanced)
    expect(screen.queryByTestId('machine-def-vfd-direction-inverted')).toBeNull()
    fireEvent.click(advanced)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().project.machine.spindleLinkDefinition?.protocol.wordOrder).toBe('low-first'))
    expect(state().project.machine.spindleLinkDefinition?.link).toMatchObject({ parity: 'even', rs485: 'four-wire', stopBits: 2, dataBits: 7 })
    expect(state().project.machine.spindleLinkDefinition?.protocol).toEqual({ wordOrder: 'low-first', readFunction: 4, writeFunction: 16 })
  })

  it('walks the documented inventory and every matching stored leaf has a read-only index reference', () => {
    const machine = seed()
    const inventory = readFileSync(fixturePath('src/tests/fixtures/WO-3390/r5-value-homes.md'), 'utf8')
      .split('<!-- r5-index-start -->')[1].split('<!-- r5-index-end -->')[0]
      .split('\n').filter(line => line.startsWith('| ^')).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
    expect(inventory).toHaveLength(5)
    render(<MachineWindow />)
    act(() => openMachineDefinition('allSettings'))
    const rows = buildAllSettingsRows(machine)
    for (const [pattern] of inventory) {
      const matches = rows.filter(row => new RegExp(pattern).test(row.key))
      expect(matches.length, pattern).toBeGreaterThan(0)
      for (const row of matches) {
        const displayed = screen.getByTestId(`machine-def-all-settings-row-${row.controller}-${row.key}`)
        expect(displayed.querySelectorAll('input, select, textarea'), row.key).toHaveLength(0)
      }
    }
  })

  it('has one scalar editor per storage path and followed keypad fields are references', () => {
    seed()
    render(<MachineWindow />)
    act(() => openMachineDefinition('spindle'))
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    const paths = [...screen.getByTestId('vfd-advanced').querySelectorAll('[data-value-home]')].map(el => el.getAttribute('data-value-home'))
    expect(paths.length).toBeGreaterThan(40)
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths).not.toContain('spindleLinkDefinition.constants.maxRpm')
    for (const key of ['PC.00', 'PC.01', 'PC.02']) {
      expect(screen.getByTestId(`machine-def-vfd-required-${key}-value`).querySelector('input')).toBeNull()
    }
    expect(screen.queryByRole('combobox', { name: 'VFD link' })).toBeNull()
    expect(screen.getAllByRole('combobox', { name: 'Drive' })).toHaveLength(1)
    expect(screen.getByTestId('vfd-advanced').querySelector('summary')).toBeNull()
  })

  it('uses Max RPM for the unused VFD ceiling mirror while preserving the cutting direction and wire correction', async () => {
    seed({ spindleLinkDefinition: { ...vfdLinkFromTemplate('huanyang-gt', 'value-homes')!, directionInverted: true } })
    render(<MachineWindow />)
    act(() => openMachineDefinition('spindle'))
    const max = within(screen.getByTestId('machine-def-spindle-max-rpm')).getByRole('textbox')
    fireEvent.change(max, { target: { value: '18000' } }); fireEvent.blur(max)
    fireEvent.change(within(screen.getByTestId('machine-def-area-spindle-direction')).getByRole('combobox'), { target: { value: 'ccw' } })
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().project.machine.maxSpindleRpm).toBe(18000))
    expect(state().project.machine.spindleLinkDefinition?.constants.maxRpm).toBe(18000)
    expect(state().project.machine.spindleDirection).toBe('ccw')
    expect(state().project.machine.spindleLinkDefinition?.directionInverted).toBe(true)
  })

  it('keeps percent-reference calibration independent of the allowed cutting maximum', async () => {
    const profile = BUILT_IN_VFD_PROFILES.find(p => p.id === 'delixi-em61')!
    const original = linkFromVfdProfile(profile, 'rtu')
    const before = compileVfdDefinition(original as VfdDefinition)
    if (!before.ok) throw new Error('Valid profile required')
    const originalWord = vfdSetpointWord(original as VfdDefinition, before.compiled, 1500)
    expect(originalWord).toMatchObject({ ok: true, word: 5000 })
    seed({ spindleLinkDefinition: original, maxSpindleRpm: 24000 })
    render(<MachineWindow />)
    act(() => openMachineDefinition('spindle'))
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    expect(screen.getByTestId('vfd-advanced').querySelector('[data-value-home="spindleLinkDefinition.constants.maxRpm"]')?.closest('.kit-proprow')?.textContent).toContain('Speed scale reference (rpm)')
    const max = within(screen.getByTestId('machine-def-spindle-max-rpm')).getByRole('textbox')
    fireEvent.change(max, { target: { value: '18000' } }); fireEvent.blur(max)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().project.machine.maxSpindleRpm).toBe(18000))
    const saved = state().project.machine.spindleLinkDefinition!
    expect(saved.constants.maxRpm).toBe(3000)
    const after = compileVfdDefinition(saved as VfdDefinition)
    if (!after.ok) throw new Error('Valid saved profile required')
    expect(vfdSetpointWord(saved as VfdDefinition, after.compiled, 1500)).toEqual(originalWord)
  })

  it('ordinary Save leaves an existing definition and GT machine-proven values unchanged', async () => {
    const machine = seed()
    const original = JSON.stringify(machine.spindleLinkDefinition)
    render(<MachineWindow />)
    act(() => openMachineDefinition('spindle'))
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(JSON.stringify(state().project.machine.spindleLinkDefinition)).toBe(original))
    const definition = state().project.machine.spindleLinkDefinition!
    expect(definition.registers).toEqual(HUANYANG_GT.registers)
    expect(definition.commands).toEqual(HUANYANG_GT.commands)
    expect(definition.constants).toEqual(HUANYANG_GT.constants)
  })

  it('Controller shows the VFD port as a reference and library edits have their own window', () => {
    seed()
    render(<MachineWindow />)
    act(() => openMachineDefinition('controller'))
    expect(screen.queryByTestId('machine-controller-vfd-port')).toBeNull()
    expect(screen.queryByTestId('machine-controller-vfd-definition-input')).toBeNull()
    expect(screen.getByTestId('machine-controller-vfd-port-reference').textContent).toContain('COM3')
    act(() => openMachineDefinition('spindle'))
    fireEvent.click(screen.getByTestId('vfd-library-toggle'))
    const library = screen.getByTestId('vfd-library-window')
    expect(library.getAttribute('data-kit')).toBe('Window')
    const profile = screen.getByRole('combobox', { name: 'VFD profile' }) as HTMLSelectElement
    const beforeChoice = profile.value
    fireEvent.click(within(library).getByRole('button', { name: 'Delixi EM61' }))
    expect(within(library).getByRole('button', { name: 'Delixi EM61' }).getAttribute('aria-pressed')).toBe('true')
    expect(library.querySelector('ul, li')).toBeNull()
    expect(library.querySelector('.ui2-vfd-library-tag')?.textContent).toBe('Built-in')
    expect(profile.value).toBe(beforeChoice)
    expect(state().project.machine.spindleLinkDefinition?.id).toBe('huanyang-gt')
    expect(library.querySelector('textarea')).toBeNull()
    expect(library.textContent).not.toMatch(/JSON|Full profile settings/)
    fireEvent.click(within(library).getAllByRole('button', { name: 'Close library' }).at(-1)!)
    expect(screen.queryByTestId('vfd-library-window')).toBeNull()
  })
})
