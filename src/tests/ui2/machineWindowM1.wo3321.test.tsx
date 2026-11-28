// @vitest-environment jsdom
//
// WO-3321: the New UI Machine window laid out as its M1 pictures (w2-machine, w3-machine-area):
// a full-screen window with a header strip (state, machine name, kind, help), a left pane with
// the LIBRARY of machines and the DEFINITION pages with round "to fix" badges, Overview tiles
// with a caption and an "Open <area>" link, and a Machine page with the shaded gantry and its
// X/Y/Z travel, the axis table and the selected axis's card (Travel, Homing, Motion, Wiring;
// Revert, Apply), every per-axis setting of today's Machine area still reachable. Through the
// real store and the real definition hook; each case fails at its own assertion without it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useCamStore } from '../../store'
import { createDefaultControllerDefinition, machineControllerDefinition, type MachineConfig } from '../../types'
import { MachineWindow, closeMachineWindow, openMachineDefinition, openMachineWindow } from '../../ui2/machine'

const saved = vi.hoisted(() => [] as { name: string; body: string }[])
vi.mock('../../lib/saveFile', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/saveFile')>({
    ...(await importOriginal<typeof import('../../lib/saveFile')>()),
    saveFile: async (name: string, body: string | Blob) => { saved.push({ name, body: String(body) }); return name },
  })
})
vi.mock('../../lib/machine/machineSession', async importOriginal => {
  const { typedMock } = await import('../support/typedMock')
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...(await importOriginal<typeof import('../../lib/machine/machineSession')>()),
    estopNeedsReset: () => false,
  })
})

const state = () => useCamStore.getState()
const id = (testId: string) => screen.queryByTestId(testId)
const get = (testId: string) => screen.getByTestId(testId)

function definition() {
  const def = createDefaultControllerDefinition()
  return {
    ...def,
    axes: def.axes.map(a => ({ ...a, enabled: ['X', 'Y', 'Z'].includes(a.axis), softLimitMin: 0, softLimitMax: a.axis === 'X' ? 600 : a.axis === 'Y' ? 400 : 120 })),
  }
}

function machineWith(overrides: Partial<MachineConfig>, name = 'Sample router', mid = 'wo3321-a'): MachineConfig {
  return {
    ...state().project.machine, id: mid, name, controller: 'uccnc', kind: 'router',
    travel: { x: 600, y: 400, z: 120 }, controllerDefinition: definition(), ...overrides,
  }
}

function seed(machines: MachineConfig[], project = machines[0]) {
  act(() => {
    useCamStore.setState({ machineLibrary: machines, project: { ...state().project, machine: project }, machineChoiceRequired: false, activeModal: null })
  })
}

beforeEach(() => {
  localStorage.clear()
  saved.length = 0
  act(() => { closeMachineWindow() })
})
afterEach(cleanup)

describe('WO-3321 window frame (M1 w2-machine)', () => {
  it('fills the screen and carries the header strip: state, machine name, kind and help', () => {
    seed([machineWith({})])
    render(<MachineWindow />)
    act(() => { openMachineWindow() })
    const win = get('machine-window')
    expect(win.getAttribute('data-size')).toBe('full')
    const header = win.querySelector('.kit-card-header')!
    expect(within(header as HTMLElement).getByTestId('machine-window-state').textContent).toBe('Offline')
    expect(header.querySelector('.kit-card-title')?.textContent).toBe('Sample router')
    expect(within(header as HTMLElement).getByTestId('machine-window-kind').textContent).toBe('Router')
    expect(within(header as HTMLElement).getByRole('button', { name: 'Help for the Machine window' })).toBeTruthy()
  })

  it('lists the LIBRARY of machines and the DEFINITION pages, with a round badge for what needs fixing', () => {
    const broken = { ...definition(), driveFaultInputs: [{ port: 2, pin: 0, negate: null }], importIssues: [{ key: 'Spindle.Max', message: 'not understood' }] }
    seed([machineWith({ controllerDefinition: broken }), machineWith({}, 'Mill 3-axis', 'wo3321-b')])
    render(<MachineWindow />)
    act(() => { openMachineWindow() })
    const pane = get('machine-window').querySelector('.kit-window-navcard') as HTMLElement
    expect(pane).not.toBeNull()
    expect(pane.querySelector('.kit-card-title')?.textContent).toBe('Machine')
    expect([...pane.querySelectorAll('.kit-window-navgroup')].map(g => g.textContent)).toEqual(['Library', 'Definition · Sample router'])
    expect(get('machine-library-row-wo3321-a').textContent).toBe('Sample routeractive')
    expect(get('machine-library-row-wo3321-b').textContent).toBe('Mill 3-axis')
    const pages = [...pane.querySelectorAll('button[data-sub="true"]')]
    expect(pages.map(b => b.querySelector('.kit-window-navlabel')?.textContent)).toEqual([
      'Overview', 'Machine', 'Spindle', 'Outputs & coolant', 'Probing', 'Controller', 'All settings', 'On the table',
    ])
    expect(get('machine-nav-controller').querySelector('.kit-window-navbadge')?.textContent).toBe('2')
    expect(get('machine-nav-spindle').querySelector('.kit-window-navbadge')).toBeNull()
    // a library machine opens its own definition on the Overview
    fireEvent.click(get('machine-library-row-wo3321-b'))
    expect(get('machine-window-body').getAttribute('data-machine-id')).toBe('wo3321-b')
    expect(get('machine-window-body').getAttribute('data-page')).toBe('overview')
  })

  it('puts Import profile and Export at the footer\'s left, Close and Use this machine at its right', () => {
    seed([machineWith({})])
    render(<MachineWindow />)
    act(() => { openMachineWindow() })
    const footer = get('machine-window').querySelector(':scope > .kit-card > .kit-card-footer') as HTMLElement
    expect([...footer.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Import profile…', 'Export…', 'Close', 'Use this machine'])
    fireEvent.click(within(footer).getByText('Export…'))
    expect(saved.map(s => s.name)).toEqual(['Sample_router.machine.json'])
    expect(JSON.parse(saved[0].body).name).toBe('Sample router')
    fireEvent.click(within(footer).getByText('Import profile…'))
    expect(state().activeModal).toBe('machine-config')
  })

  it('makes a machine the default and removes one from the menu of the left pane', () => {
    seed([machineWith({}), machineWith({}, 'Mill 3-axis', 'wo3321-b')])
    render(<MachineWindow />)
    act(() => { openMachineWindow() })
    fireEvent.click(get('machine-library-row-wo3321-b'))
    expect(id('machine-menu'), 'the left pane carries a menu for the machine shown').not.toBeNull()
    fireEvent.click(get('machine-menu'))
    fireEvent.click(get('machine-menu-default'))
    expect(state().appSettings.defaultMachineId).toBe('wo3321-b')
    fireEvent.click(get('machine-menu'))
    fireEvent.click(get('machine-menu-remove'))
    expect(state().machineLibrary).toHaveLength(2)
    fireEvent.click(screen.getByText('Remove Mill 3-axis'))
    expect(state().machineLibrary.map(m => m.id)).toEqual(['wo3321-a'])
    expect(get('machine-window-body').getAttribute('data-machine-id')).toBe('wo3321-a')
  })
})

describe('WO-3321 Overview tiles', () => {
  it('draws six tiles with a caption, three facts, the gantry on Machine and an Open link', () => {
    seed([machineWith({})])
    render(<MachineWindow />)
    act(() => { openMachineDefinition('overview') })
    const overview = get('machine-overview')
    expect(overview.querySelector('.ui2-pane-title')?.textContent).toBe('Overview')
    expect(overview.querySelector('.ui2-pane-caption')?.textContent).toBe('Each area opens its own page. Badges count what still needs fixing.')
    const tiles = [...overview.querySelectorAll('.ui2-machine-tile')]
    expect(tiles.map(t => t.querySelector('.ui2-machine-tile-title')?.textContent)).toEqual(['Machine', 'Spindle', 'Outputs & coolant', 'Probing', 'Controller', 'All settings'])
    expect(get('machine-overview-card-machine').querySelector('.ui2-machine-tile-caption')?.textContent).toBe('Axes, travel, homing and the pins that wire them.')
    expect(within(get('machine-overview-facts-machine')).getByText('600 × 400 × 120')).toBeTruthy()
    expect(within(get('machine-overview-card-machine')).getByTestId('machine-gantry')).toBeTruthy()
    expect(id('machine-capabilities')).toBeNull()
    expect(id('machine-fixing')).toBeNull()
    fireEvent.click(get('machine-overview-open-spindle'))
    expect(get('machine-window-body').getAttribute('data-page')).toBe('spindle')
  })
})

describe('WO-3321 Machine page (M1 w3-machine-area)', () => {
  it('draws the shaded gantry with its X, Y and Z travel and one table row per axis', () => {
    seed([machineWith({})])
    render(<MachineWindow />)
    act(() => { openMachineDefinition('machine') })
    expect(id('machine-gantry-dims')?.textContent).toBe('X 600Y 400Z 120')
    const legs = screen.getAllByTestId('machine-gantry-leg')
    expect(legs).toHaveLength(2)
    expect(legs[0].getAttribute('data-leg-y')).toBe(legs[1].getAttribute('data-leg-y'))
    const table = get('machine-axis-table')
    expect([...table.querySelectorAll('th')].map(th => th.textContent)).toEqual(['Axis', 'Travel', 'Step pin', 'Dir pin', 'Homes to', 'Steps / mm'])
    expect(get('machine-axis-travel-X').textContent).toBe('600.0 mm')
    expect(get('machine-axis-travel-Y').textContent).toBe('400.0 mm')
  })

  it('opens the picked axis and saves distinct travel and soft limits, refusing a soft limit inside travel', async () => {
    seed([machineWith({})])
    render(<MachineWindow />)
    act(() => { openMachineDefinition('machine') })
    expect(id('machine-axis-row-Y'), 'one table row per axis').not.toBeNull()
    fireEvent.click(get('machine-axis-row-Y'))
    expect(get('machine-axis-row-Y').getAttribute('aria-selected')).toBe('true')
    const card = get('machine-axis-card')
    expect(card.querySelector('.kit-card-title')?.textContent).toBe('Axis Y')
    expect([...card.querySelectorAll('.kit-section-caption')].map(c => c.textContent)).toEqual(['Travel', 'Homing', 'Motion', 'Wiring'])
    expect([...card.querySelectorAll('.kit-card-footer button')].map(b => b.textContent)).toEqual(['Revert', 'Apply'])
    // Owner 2026-11-20: the soft boundary contains the app travel area.
    const to = within(get('machine-axis-max-Y')).getByRole('textbox')
    fireEvent.change(to, { target: { value: '390' } })
    fireEvent.blur(to)
    expect(get('machine-axis-travel-Y').textContent).toBe('390.0 mm')
    await act(async () => { fireEvent.click(within(card).getByText('Apply')) })
    expect(machineControllerDefinition(state().machineLibrary[0])?.axes.find(a => a.axis === 'Y')).toMatchObject({ travelMin: 0, travelMax: 390, softLimitMax: 400 })
    const soft = within(get('machine-axis-soft-max-Y')).getByRole('textbox')
    fireEvent.change(soft, { target: { value: '380' } })
    fireEvent.blur(soft)
    await act(async () => { fireEvent.click(within(card).getByText('Apply')) })
    expect(machineControllerDefinition(state().machineLibrary[0])?.axes.find(a => a.axis === 'Y')?.softLimitMax).toBe(400)
    expect(state().consoleEvents.at(-1)?.message).toBe('Y soft limit must contain the travel area.')
    fireEvent.change(soft, { target: { value: '408' } })
    fireEvent.blur(soft)
    await act(async () => { fireEvent.click(within(card).getByText('Apply')) })
    expect(machineControllerDefinition(state().machineLibrary[0])?.axes.find(a => a.axis === 'Y')).toMatchObject({ travelMax: 390, softLimitMax: 408 })
  })

  it('keeps every per-axis setting of today\'s area and its pin drawer reachable, and the whole-machine ones under the table', () => {
    seed([machineWith({})])
    render(<MachineWindow />)
    act(() => { openMachineDefinition('machine') })
    expect(id('machine-axis-row-X'), 'one table row per axis').not.toBeNull()
    fireEvent.click(get('machine-axis-row-X'))
    for (const field of ['min', 'max', 'homes-to', 'seek', 'slow', 'backoff', 'home-value', 'auto-zero', 'steps-input', 'rate', 'accel', 'slave', 'backlash-on', 'backlash', 'enable-delay']) {
      expect(id(`machine-axis-${field}-X`), field).not.toBeNull()
    }
    fireEvent.click(within(get('machine-axis-wiring')).getByRole('button', { name: /Wiring/ }))
    for (const pin of ['stepPin', 'dirPin', 'homePin', 'limitMinusPin', 'limitPlusPin', 'enablePin']) {
      expect(id(`machine-def-panel-pin-X-${pin}`), pin).not.toBeNull()
    }
    fireEvent.click(get('machine-axis-card').querySelector('.kit-card-more')!)
    fireEvent.click(get('machine-axis-toggle'))
    expect(get('machine-axis-row-X').hasAttribute('data-axis-enabled')).toBe(false)
    fireEvent.click(within(get('machine-whole')).getByRole('button', { name: /Whole machine/ }))
    expect(id('machine-def-panel-homing-order-0')).not.toBeNull()
    expect(id('machine-def-safe-z')).not.toBeNull()
    expect(id('machine-def-skew-section')).not.toBeNull()
    expect(id('machine-def-panel-axis-add-A') ?? id('machine-def-panel-axis-A')).not.toBeNull()
  })

  it('keeps controller settings authoritative while editing the separate app travel area', async () => {
    seed([machineWith({ controller: 'grbl', grblSettings: { 23: '3', 25: '500', 100: '80', 101: '81', 110: '5000', 120: '500', 130: '600', 131: '400', 132: '120' } })])
    render(<MachineWindow />)
    act(() => { openMachineDefinition('machine') })
    expect(id('machine-axis-steps-Y')?.textContent).toBe('81')
    expect(id('machine-axis-homes-Y')?.textContent).toBe('min')
    fireEvent.click(get('machine-axis-row-Y'))
    expect(get('machine-def-grbl-axis-steps-Y').textContent).toBe('81')
    expect(id('machine-axis-steps-input-Y')).toBeNull()
    expect(get('machine-axis-soft-min-Y').textContent).toBe('0 mm')
    expect(get('machine-axis-soft-max-Y').textContent).toBe('400 mm')
    const max = within(get('machine-axis-max-Y')).getByRole('textbox')
    fireEvent.change(max, { target: { value: '390' } })
    fireEvent.blur(max)
    await act(async () => { fireEvent.click(within(get('machine-axis-card')).getByText('Apply')) })
    expect(machineControllerDefinition(state().machineLibrary[0])?.axes.find(a => a.axis === 'Y')).toMatchObject({ travelMin: 0, travelMax: 390, softLimitMin: 0, softLimitMax: 400 })
    expect(state().machineLibrary[0].grblSettings?.[131]).toBe('400')
    const { recordGrblSettings } = await import('../../lib/machine/grbl/settings')
    const refreshed = recordGrblSettings(state().machineLibrary[0], { 23: '3', 131: '410' })
    expect(machineControllerDefinition(refreshed)?.axes.find(a => a.axis === 'Y')).toMatchObject({ travelMin: 0, travelMax: 390, softLimitMin: 0, softLimitMax: 410 })
  })
})
