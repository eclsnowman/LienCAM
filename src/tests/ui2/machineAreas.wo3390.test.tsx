// @vitest-environment jsdom
//
// WO-3390 (design W3-3): the Machine window's Spindle area is built from the kit and writes the same
// record as the classic area. Owner 2026-11-09: VFD link is a field row, not a folded section;
// Round 5b: only Advanced folds; field-access tests open it before editing.
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createDefaultControllerDefinition, type MachineConfig } from '../../types'
import { MachineWindow, closeMachineWindow, openMachineDefinition } from '../../ui2/machine'
import { vfdLinkFromTemplate } from '../../lib/machine/vfd'
import { PinField } from '../../ui2/machine/areas/PinField'

vi.mock('../../lib/machine/machineSession', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...(await importOriginal<typeof import('../../lib/machine/machineSession')>()),
    estopNeedsReset: () => false,
  })
})

const state = () => useCamStore.getState()

function seed(overrides: Partial<MachineConfig> = {}) {
  const machine: MachineConfig = { ...state().project.machine, id: 'wo3390-a', name: 'Bench router', controller: 'grbl', controllerDefinition: createDefaultControllerDefinition(), spindleLinkDefinition: null, spindleDrive: { kind: 'manual' }, ...overrides }
  act(() => { useCamStore.setState({ machineLibrary: [machine], project: { ...state().project, machine }, machineChoiceRequired: false, activeModal: null }) })
}

beforeEach(() => { localStorage.clear(); act(() => { closeMachineWindow() }) })
afterEach(cleanup)

describe('WO-3390 Spindle area from the kit', () => {
  it('Owner 2026-11-09 r5: draws Drive and VFD transport as one kit select row with no folded section or explanatory paragraphs', () => {
    seed({ maxSpindleRpm: 24000, minSpindleRpm: 6000, spindleDirection: 'cw', spindleLinkDefinition: null })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    const area = screen.getByTestId('machine-def-area-spindle')
    expect(area.querySelectorAll('.mform-row')).toHaveLength(0)
    expect(area.querySelectorAll('.kit-proprow').length).toBeGreaterThanOrEqual(4)
    expect(within(screen.getByTestId('machine-def-spindle-max-rpm')).getByRole('textbox')).toHaveProperty('value', '24000')
    expect(screen.getByTestId('machine-def-area-spindle-drive-value').closest('.kit-select')).not.toBeNull()
    const link = screen.getByRole('combobox', { name: 'Drive' })
    expect(link.closest('.kit-proprow')?.textContent).toContain('Drive')
    expect(within(link).getAllByRole('option').map(option => option.getAttribute('value'))).toEqual(['manual', 'board:pwm', 'board:analog-0-10v', 'relay', 'rtu', 'tcp', 'analog-current', 'EtherNet/IP', 'Profibus', 'Profinet'])
    for (const option of within(link).getAllByRole('option').slice(6)) expect(option).toHaveProperty('disabled', true)
    expect(area.querySelector('[aria-expanded], summary')).toBeNull()
    expect(screen.queryByTestId('machine-def-panel-vfd-link-boundary')).toBeNull()
    expect(screen.queryByTestId('machine-def-panel-vfd-link-absent')).toBeNull()
  })

  // Owner 2026-11-09: link types and profiles are separate; drafts send only on Save.
  it('stages a transport and profile, edits settings, saves, and removes with None', async () => {
    seed({ spindleLinkDefinition: null, spindleDrive: { kind: 'manual' } })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    const link = screen.getByRole('combobox', { name: 'Drive' })
    fireEvent.change(link, { target: { value: 'rtu' } })
    expect(state().machineLibrary[0].spindleLinkDefinition).toBeNull()
    const profile = screen.getByRole('combobox', { name: 'VFD profile' })
    expect(profile).toHaveProperty('value', '')
    fireEvent.change(profile, { target: { value: 'huanyang-gt' } })
    expect(state().machineLibrary[0].spindleLinkDefinition).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    const fields = screen.getByTestId('machine-def-panel-vfd-link')
    expect(fields.querySelector('table, summary, .machine-def-sectionhead-title')).toBeNull()
    expect(screen.queryByTestId('machine-def-vfd-applied')).toBeNull()
    expect(screen.queryByTestId('machine-def-vfd-identity-id')).toBeNull()
    const port = within(screen.getByTestId('machine-def-vfd-serial-serial port')).getByRole('textbox')
    fireEvent.change(port, { target: { value: 'COM8' } })
    fireEvent.blur(port)
    expect(profile.textContent).toContain('Custom (from Huanyang GT)')
    expect(state().machineLibrary[0].spindleLinkDefinition).toBeNull()
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition?.link).toMatchObject({ port: 'COM8' }))
    expect(state().project.machine.spindleLinkDefinition?.link).toMatchObject({ port: 'COM8' })
    expect(state().machineLibrary[0].spindleDrive).toEqual({ kind: 'modbus-vfd' })
    fireEvent.change(link, { target: { value: 'manual' } })
    expect(screen.queryByRole('combobox', { name: 'VFD profile' })).toBeNull()
    expect(state().machineLibrary[0].spindleLinkDefinition).not.toBeNull()
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition).toBeNull())
  })

  it('keeps a saved link and Drive when removal is refused at Save', async () => {
    seed({ spindleLinkDefinition: vfdLinkFromTemplate('huanyang-gt', 'wo3390-a'), spindleDrive: { kind: 'modbus-vfd' } })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    const session = await import('../../lib/machine/machineSession')
    const refusal = vi.spyOn(session, 'removeMachineVfdLink').mockResolvedValue({ ok: false, stored: false, sent: false, error: 'refused', definition: null })
    try {
      fireEvent.change(screen.getByRole('combobox', { name: 'Drive' }), { target: { value: 'manual' } })
      fireEvent.click(screen.getByTestId('machine-def-save'))
      await waitFor(() => expect(refusal).toHaveBeenCalled())
      expect(state().machineLibrary[0].spindleDrive).toEqual({ kind: 'modbus-vfd' })
      expect(state().machineLibrary[0].spindleLinkDefinition?.id).toBe('huanyang-gt')
      fireEvent.click(screen.getByTestId('machine-def-revert'))
      expect(screen.getByTestId('machine-def-area-spindle-drive-value')).toHaveProperty('value', 'rtu')
    } finally { refusal.mockRestore() }
  })

  it('restores the selected model serial defaults when changing TCP back to RTU', () => {
    seed({ spindleLinkDefinition: null, spindleDrive: { kind: 'manual' } })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    const link = screen.getByRole('combobox', { name: 'Drive' })
    fireEvent.change(link, { target: { value: 'rtu' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'VFD profile' }), { target: { value: 'automationdirect-gs10' } })
    fireEvent.change(link, { target: { value: 'tcp' } })
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    expect(screen.getByTestId('machine-def-vfd-serial-host')).not.toBeNull()
    fireEvent.change(link, { target: { value: 'rtu' } })
    expect(within(screen.getByTestId('machine-def-vfd-serial-baud rate')).getByRole('textbox')).toHaveProperty('value', '38400')
    expect(within(screen.getByTestId('machine-def-vfd-serial-stop bits')).getByRole('combobox')).toHaveProperty('value', '2')
    expect(within(screen.getByTestId('machine-def-vfd-serial-poll interval (ms)')).getByRole('textbox')).toHaveProperty('value', '200')
    expect(state().machineLibrary[0].spindleLinkDefinition).toBeNull()
  })

  it('saves an edited profile to the library and discloses missing bridge parameter I/O', async () => {
    seed({ spindleLinkDefinition: null, spindleDrive: { kind: 'manual' } })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    fireEvent.change(screen.getByRole('combobox', { name: 'Drive' }), { target: { value: 'rtu' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'VFD profile' }), { target: { value: 'delixi-em61' } })
    expect(screen.getByTestId('vfd-profile-untested')).not.toBeNull()
    for (const button of within(screen.getByTestId('vfd-read-write')).getAllByRole('button')) {
      expect(button.getAttribute('aria-disabled')).toBe('true')
      expect(button.closest('.kit-buttonwrap')?.textContent).toContain('needs bridge support')
    }
    const chosenBeforeLibrary = (screen.getByRole('combobox', { name: 'VFD profile' }) as HTMLSelectElement).value
    fireEvent.click(screen.getByTestId('vfd-library-toggle'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Profile name' }), { target: { value: 'My router drive' } })
    fireEvent.click(screen.getByTestId('vfd-save-library'))
    expect(screen.getByRole('combobox', { name: 'VFD profile' }).textContent).toContain('My router drive')
    fireEvent.click(within(screen.getByTestId('vfd-library-window')).getAllByRole('button', { name: 'Close library' }).at(-1)!)
    // Owner 2026-11-09 r5: library saves templates; the profile select is this machine's only chooser.
    expect(screen.getByRole('combobox', { name: 'VFD profile' })).toHaveProperty('value', chosenBeforeLibrary)
    const { readVfdLibrary } = await import('../../lib/machine/vfd/vfdLibrary')
    fireEvent.change(screen.getByRole('combobox', { name: 'VFD profile' }), { target: { value: readVfdLibrary()[0].id } })
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition?.libraryProfileName).toBe('My router drive'))
    cleanup()
    act(() => { closeMachineWindow() })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    expect(screen.getByRole('combobox', { name: 'VFD profile' }).textContent).toContain('My router drive')
  })

  it('keeps register, fault and keypad edits wired when table cells become field rows', async () => {
    const definition = vfdLinkFromTemplate('huanyang-gt', 'wo3390-a')!
    seed({ spindleLinkDefinition: definition, spindleDrive: { kind: 'modbus-vfd' } })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    const register = within(screen.getByTestId('machine-def-vfd-register-command-address')).getByRole('textbox')
    expect(register.closest('.kit-proprow')?.textContent).toContain('Command - address')
    fireEvent.change(register, { target: { value: '4097' } })
    fireEvent.blur(register)
    expect(state().machineLibrary[0].spindleLinkDefinition?.registers.command.address).toBe(4096)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition?.registers.command.address).toBe(4097))
    const fault = screen.getByTestId('machine-def-vfd-fault-register-address')
    expect(fault.closest('.kit-proprow')).not.toBeNull()
    fireEvent.change(fault, { target: { value: '8192' } })
    fireEvent.blur(fault)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition?.registers.faultCode).toMatchObject({ address: 8192, count: 1 }))
    expect(within(screen.getByTestId('machine-def-vfd-required-PC.00-value-slaveAddress')).queryByRole('textbox')).toBeNull()
    const slave = within(screen.getByTestId('machine-def-vfd-serial-slave address')).getByRole('textbox')
    fireEvent.change(slave, { target: { value: '7' } })
    fireEvent.blur(slave)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition?.link.slaveAddress).toBe(7))
    fireEvent.click(screen.getByTestId('machine-def-vfd-required-PC.00-remove'))
    fireEvent.click(screen.getByTestId('machine-def-save'))
    await waitFor(() => expect(state().machineLibrary[0].spindleLinkDefinition?.requiredParameters).toHaveLength(definition.requiredParameters.length - 1))
  })

  it('keeps malformed numeric edits pending and refuses Save until they are corrected or reverted', async () => {
    seed({ spindleLinkDefinition: vfdLinkFromTemplate('huanyang-gt', 'wo3390-a'), spindleDrive: { kind: 'modbus-vfd' } })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    fireEvent.click(screen.getByRole('button', { name: 'Advanced' }))
    const baud = within(screen.getByTestId('machine-def-vfd-serial-baud rate')).getByRole('textbox')
    fireEvent.change(baud, { target: { value: 'invalid' } })
    fireEvent.blur(baud)
    expect(screen.getByRole('status').textContent).toContain('Enter a valid value')
    const session = await import('../../lib/machine/machineSession')
    const apply = vi.spyOn(session, 'applyMachineSpindleLinkDefinition')
    try {
      fireEvent.click(screen.getByTestId('machine-def-save'))
      expect(apply).not.toHaveBeenCalled()
      expect(baud).toHaveProperty('value', 'invalid')
      fireEvent.click(screen.getByTestId('machine-def-revert'))
      await waitFor(() => expect(baud).toHaveProperty('value', '19200'))
      expect(screen.queryByRole('status')).toBeNull()
    } finally { apply.mockRestore() }
  })

  it('writes RPM and direction to the same record on Save', () => {
    seed({ maxSpindleRpm: 24000, spindleDirection: 'cw' })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('spindle') })
    const max = within(screen.getByTestId('machine-def-spindle-max-rpm')).getByRole('textbox')
    fireEvent.change(max, { target: { value: '18000' } })
    fireEvent.blur(max)
    fireEvent.change(within(screen.getByTestId('machine-def-area-spindle-direction')).getByRole('combobox'), { target: { value: 'ccw' } })
    fireEvent.click(screen.getByTestId('machine-def-save'))
    expect(state().machineLibrary[0].maxSpindleRpm).toBe(18000)
    expect(state().machineLibrary[0].spindleDirection).toBe('ccw')
  })
})

describe('WO-3390 Outputs & coolant area from the kit', () => {
  it('states the charge pump with kit parts and writes the same record', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('outputs') })
    expect(screen.getByTestId('machine-def-area-outputs').querySelectorAll('.mform-row')).toHaveLength(0)
    fireEvent.change(within(screen.getByTestId('machine-def-charge-pump-state')).getByRole('combobox'), { target: { value: 'on' } })
    fireEvent.click(screen.getByTestId('machine-def-charge-pump-pin-define'))
    const port = within(screen.getByTestId('machine-def-charge-pump-pin-port')).getByRole('textbox')
    fireEvent.change(port, { target: { value: '2' } })
    fireEvent.blur(port)
    // an unstated polarity selects neither choice; picking Low states active low
    expect(screen.getByTestId('machine-def-charge-pump-pin').getAttribute('data-polarity')).toBe('unstated')
    fireEvent.click(within(screen.getByTestId('machine-def-charge-pump-pin-polarity')).getByRole('radio', { name: 'Low' }))
    fireEvent.click(screen.getByTestId('machine-def-save'))
    expect(state().machineLibrary[0].controllerDefinition?.chargePump).toEqual({ enabled: true, pin: { port: 2, pin: 0, negate: true } })
  })

  it('keeps the outputs list and its add button inside a kit section', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('outputs') })
    const section = screen.getByTestId('machine-def-outputs-section')
    expect(section.getAttribute('data-kit')).toBe('Section')
    fireEvent.click(within(section).getByTestId('machine-def-outputs-add'))
    expect(within(section).getByTestId('machine-def-output-row-0')).not.toBeNull()
    // the row's pin and CAM role are kit parts; an empty pin reads "not set"
    const pin = within(section).getByTestId('machine-def-output-pin-0')
    expect(pin.hasAttribute('data-compact')).toBe(true)
    expect(within(pin).getAllByRole('textbox').map(b => b.getAttribute('placeholder'))).toEqual(['not set', 'not set'])
    expect(within(section).getByTestId('machine-def-output-role-0').closest('.kit-select')).not.toBeNull()
    expect(section.querySelectorAll('select.mform-select, input[type="checkbox"]')).toHaveLength(0)
    // the pin column says what the control is now, and every cell carries its column name for the
    // narrow (container-query) layout that stacks a row's fields under their names
    expect(within(section).getByText('port / pin / active')).not.toBeNull()
    const row = within(section).getByTestId('machine-def-output-row-0')
    expect([...row.querySelectorAll('td[data-label]')].map(td => td.getAttribute('data-label'))).toEqual(['Name', 'on code', 'off code', 'port / pin / active', 'CAM role', 'on delay'])
  })

  it('keeps each section to one line of text, the rest behind its help', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('outputs') })
    expect(screen.getByTestId('machine-def-panel-coolant-boundary').textContent).toBe('Give an output a CAM role to say this machine has flood, mist or vacuum.')
    expect(screen.getByTestId('machine-def-panel-coolant-help').getAttribute('data-kit')).toBe('FieldHelp')
    expect(screen.getByTestId('machine-def-outputs-help').getAttribute('data-kit')).toBe('FieldHelp')
    // an unstated frequency says so
    fireEvent.change(within(screen.getByTestId('machine-def-charge-pump-state')).getByRole('combobox'), { target: { value: 'on' } })
    expect(within(screen.getByTestId('machine-def-charge-pump-frequency')).getByRole('textbox').getAttribute('placeholder')).toBe('not stated')
  })
})

describe('WO-3390 Controller area from the kit', () => {
  it('draws kit sections and writes the e-stop pin to the same record', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('controller') })
    const area = screen.getByTestId('machine-def-controller-area')
    for (const id of ['machine-def-controller-this-computer', 'machine-def-controller-estop', 'machine-def-builtin-commands']) {
      expect(within(area).getByTestId(id).getAttribute('data-kit')).toBe('Section')
    }
    expect(area.querySelectorAll('.control-chip-btn')).toHaveLength(0)
    const port = within(screen.getByTestId('machine-def-controller-estop-pin-port')).getByRole('textbox')
    fireEvent.change(port, { target: { value: '1' } })
    fireEvent.blur(port)
    const pin = within(screen.getByTestId('machine-def-controller-estop-pin-pin')).getByRole('textbox')
    fireEvent.change(pin, { target: { value: '10' } })
    fireEvent.blur(pin)
    fireEvent.click(screen.getByTestId('machine-def-save'))
    const estop = state().machineLibrary[0].controllerDefinition?.io.estop
    expect([estop?.port, estop?.pin]).toEqual([1, 10])
  })

  it('shows "default" beside each built-in command until it is overridden, and Reset clears it', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('controller') })
    expect(screen.getByTestId('machine-def-command-spindleCw-default').textContent).toBe('default')
    const box = screen.getByTestId('machine-def-command-spindleCw')
    expect(box.closest('.kit-proprow')).not.toBeNull()
    fireEvent.focus(box)
    fireEvent.change(box, { target: { value: 'M3 S{rpm}\nG4 P2' } })
    fireEvent.blur(box)
    expect(screen.queryByTestId('machine-def-command-spindleCw-default')).toBeNull()
    fireEvent.click(screen.getByTestId('machine-def-command-spindleCw-reset'))
    expect(screen.getByTestId('machine-def-command-spindleCw-default')).not.toBeNull()
  })

  it('states the UCCNC board with a kit select through the shared writer', () => {
    seed({ controller: 'uccnc' })
    render(<MachineWindow />)
    act(() => { openMachineDefinition('controller') })
    const select = within(screen.getByTestId('machine-def-controller-board-select')).getByRole('combobox')
    expect(select.closest('.kit-select')).not.toBeNull()
    fireEvent.change(select, { target: { value: '1' } })
    fireEvent.click(screen.getByTestId('machine-def-save'))
    expect(state().machineLibrary[0].controllerBoard?.deviceType).toBe(1)
  })

  it('opens the setup walkthrough from its kit button', () => {
    seed()
    render(<MachineWindow />)
    act(() => { openMachineDefinition('controller') })
    fireEvent.click(within(screen.getByTestId('machine-def-controller-walkthrough')).queryByRole('button') ?? screen.getByTestId('machine-def-controller-walkthrough'))
    expect(screen.queryByTestId('setup-walkthrough')).not.toBeNull()
  })
})

describe('WO-3390 kit pin field', () => {
  it('shows a polarity a settings box owns read-only, and the pin problem under it', () => {
    const onChange = vi.fn()
    render(<PinField name="Probe" testId="pin" value={{ port: 0, pin: 0, negate: true }} onChange={onChange} polarityBox="Probe1Negate" problem="Port 2 pin 3 is already the e-stop" />)
    expect(screen.getByTestId('pin').hasAttribute('data-negate-elsewhere')).toBe(true)
    expect(screen.getByTestId('pin-polarity').closest('[data-unavailable]')).not.toBeNull()
    fireEvent.click(within(screen.getByTestId('pin-polarity')).getByRole('radio', { name: 'High' }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByTestId('pin-problem').textContent).toBe('Port 2 pin 3 is already the e-stop')
  })
})
