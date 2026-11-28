import { chooseControlView } from '../support/newUiControl'
// @vitest-environment jsdom
// WO-3298 (UI M2 W2-5a): Control's Run layout in the New UI.
// - The operator's layout (WO-3308) places every module; window sizes change widths only, never a
//   module's column or order, and the preview track is the widest at every target size and scale.
// - Fix 5 (match M1): the machine bar in the ribbon (views as one select when compact), the
//   Layout menu and Arrange window, Fit trace and Park + clamp in the program bar, the left modules
//   folded to one line by size, the Run section's heading, Jog's step chips, the dragged widths.
// - With the New UI switch on, ControlPage lays out Main through it: Jog at the top of the right
//   column, the locked Run section (E-STOP, CYCLE START, Feed hold, Stop/Reset) under the G-code
//   list in the centre, outside every fold and every scrolling column, mounted exactly once.
//   With the switch off the page is today's tree.
// - Control's views are commands in the registry (control.view.<id>), doing what the tabs do.
// - The preview's tool body is drawn from the tool's profile (the project's tool with that number).
// - Every new word is in the en, de, es and fr catalogues.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ConnectionPhase,
  LoadOutcome,
  MachineController,
  MachineState,
  MachineStatus,
  StreamerProgress,
} from '../../lib/machine/controller'
import type { Tool, ToolHolder } from '../../types'
import { LAYOUT } from '../../theme/tokens'
import { typedMock } from '../support/typedMock'
import { useUiPrefs } from '../../store/uiPrefs'

function stubMachineController(): MachineController {
  const jobProgress: StreamerProgress = {
    phase: 'empty', totalLines: 0, sentLines: 0, ackedLines: 0,
    ackedSourceLine: 0, sentSourceLine: 0, bytesInFlight: 0,
  }
  return {
    capabilities: {
      geometryQueue: false, executingMoveId: false, bufferSeconds: false,
      gcodeText: false, perAxisHoming: true, ownsSpindle: false, spindleCommands: false,
    },
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    connectionPhase: vi.fn((): ConnectionPhase => 'connected'),
    firmwareVersion: vi.fn(() => null),
    machineState: vi.fn((): MachineState => 'idle'),
    status: vi.fn((): MachineStatus => ({
      state: 'idle', subState: null,
      machinePos: { x: 1, y: 2, z: 3 },
      workPos: { x: 1, y: 2, z: 3 },
      feedMmMin: 0, spindleRpm: 0, overrides: null,
      executingMoveId: null, buffer: null, inputs: null,
      homed: null, spindle: null,
    })),
    queryStatus: vi.fn(),
    refreshState: vi.fn(() => true),
    querySettings: vi.fn(() => true),
    verifiedIdle: vi.fn(() => true),
    homedThisSession: vi.fn(() => false),
    resetInProgress: vi.fn(() => false),
    subscribeResetInProgress: vi.fn(() => () => {}),
    jog: vi.fn(() => true),
    jogToWorkXY: vi.fn(() => true),
    jogToMachineZ: vi.fn(() => true),
    jogCancel: vi.fn(),
    home: vi.fn(() => true),
    feedHold: vi.fn(),
    cycleResume: vi.fn(() => true),
    reset: vi.fn(),
    unlock: vi.fn(() => true),
    emergencyStop: vi.fn(),
    resetToIdle: vi.fn(async () => ({ ok: true, reason: null })),
    setOverride: vi.fn(),
    selectWcs: vi.fn(() => true),
    zeroWorkAxis: vi.fn(() => true),
    probe: vi.fn(async () => ({ ok: true, at: null })),
    sendCommand: vi.fn(() => true),
    sendCommandAwait: vi.fn(async () => ({ ok: true, message: null })),
    loadJob: vi.fn((): LoadOutcome => ({ ok: false, reason: 'stub controller' })),
    loadJobFrom: vi.fn((): LoadOutcome => ({ ok: false, reason: 'stub controller' })),
    startJob: vi.fn(() => true),
    pauseJob: vi.fn(),
    resumeJob: vi.fn(() => true),
    stopJob: vi.fn(),
    stepJob: vi.fn(() => true),
    setSingleBlockMode: vi.fn(),
    singleBlockMode: vi.fn(() => false),
    hasActiveJob: vi.fn(() => false),
    jobProgress: vi.fn(() => jobProgress),
    stoppedJobProgress: vi.fn(() => null),
  }
}

const controller = stubMachineController()

vi.mock('../../lib/machine/machineSession', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/machine/machineSession')>()
  return typedMock<typeof import('../../lib/machine/machineSession')>({
    ...actual,
    getMachineController: vi.fn(() => controller),
    controllerCapabilities: vi.fn(() => controller.capabilities),
  })
})

const { ControlPage } = await import('../../components/machine/ControlPage')

const { useMachineControl } = await import('../../store/machineControlStore')
const { useCamStore } = await import('../../store')
const layout = await import('../../ui2/control/layout')
const arrange = await import('../../ui2/control-arrange/layout')
const { useControlLayouts, machineKey } = await import('../../store/slices/controlLayouts')
const { controlMachine } = await import('../../store')
const controlSlice = await import('../../store/slices/control')
const { registration } = await import('../../ui2/control/registration')
const { previewToolGeometry, usePreviewToolBody, DEFAULT_PREVIEW_TOOL } = await import('../../ui2/control/toolBody')

const RUN_COLUMNS = {
  left: ['machine', 'position', 'offsets', 'tool'],
  centre: ['program', 'run', 'console'],
  right: ['jog', 'overrides', 'spindle', 'macros'],
}
/** The gaps between the three columns and the page padding (8 px each). */
const FRAME = 8 * 4

function previewTrack(w: number, h: number, scale: number): number {
  const m = layout.controlMetrics(w, h, scale)
  return w / scale - m.left - m.right - m.gcode - FRAME - 8
}

describe('WO-3298 Control Run layout: the layout description', () => {
  it('places every module of the shipped Run layout in today\'s columns and order', () => {
    const ids = (column: 'left' | 'centre' | 'right') => arrange.columnModules(arrange.DEFAULT_RUN_LAYOUT, column).map(p => p.id)
    expect(ids('left')).toEqual(RUN_COLUMNS.left)
    expect(ids('centre')).toEqual(RUN_COLUMNS.centre.filter(id => id !== 'run'))
    expect(ids('right')).toEqual(RUN_COLUMNS.right)
    // the Run section is part of the locked Program module
    expect(arrange.LOCKED_MODULES).toContain('program')
  })

  it('gives the preview the widest track at every target size and scale, and extra width to the preview first', () => {
    for (const scale of [0.75, 1, 1.5]) {
      for (const t of LAYOUT.targets) {
        if (t.width / scale < 1024 || t.height / scale < 600) continue
        const m = layout.controlMetrics(t.width, t.height, scale)
        const preview = previewTrack(t.width, t.height, scale)
        expect(preview, `${t.width}x${t.height} at ${scale}`).toBeGreaterThan(Math.max(m.left, m.right, m.gcode))
      }
    }
    // growing the window never narrows the preview while the G-code list sits beside it (the
    // compact window has no list column; its area against the next size up is measured in the
    // browser, src/tests/ui2-layout/control.wo3298.test.ts), and the side columns grow by at most
    // 36 px from the 1440 reference to 2560
    const beside = LAYOUT.targets.filter(t => !layout.controlMetrics(t.width, t.height).gcodeDrawer)
    const widths = beside.map(t => previewTrack(t.width, t.height, 1))
    expect(widths.length).toBe(LAYOUT.targets.length - 1)
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeGreaterThanOrEqual(widths[i - 1])
    const ref = layout.controlMetrics(1440, 900)
    const big = layout.controlMetrics(2560, 1440)
    expect(big.left - ref.left).toBeLessThanOrEqual(36)
    expect(big.right - ref.right).toBeLessThanOrEqual(36)
    expect(big.left).toBeGreaterThanOrEqual(ref.left)
  })

  it('reads the size class after interface scale', () => {
    expect(layout.controlMetrics(1024, 600, 1).sizeClass).toEqual({ width: 'compact', short: true })
    expect(layout.controlMetrics(1024, 600, 0.75).sizeClass).toEqual({ width: 'regular', short: false })
    expect(layout.controlMetrics(2560, 1440, 1.5).sizeClass.width).toBe('regular')
    expect(layout.controlMetrics(1920, 1080, 1).sizeClass.width).toBe('wide')
  })
})

const modulesOfColumn = (column: string) => [...screen.getByTestId(`ui2-control-col-${column}`).querySelectorAll<HTMLElement>(':scope [data-module]')]
  .filter(el => el.parentElement?.closest('[data-module]') === null)
  .map(el => el.dataset.module)

function setWindow(width: number, height: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
}

describe('WO-3298 Control Run layout: the page', () => {
  beforeEach(() => {
    setWindow(1440, 900)
    useMachineControl.setState((s) => ({
      connectionPhase: 'connected', machineState: 'idle', homed: true,
      mpos: { x: 1, y: 2, z: 3 }, wpos: { x: 1, y: 2, z: 3 },
      settings: {}, consoleLines: [],
      job: { ...s.job, phase: 'ready', name: 'ring.nc', toolChanges: [], ackedSourceLine: 0 },
    }))
  })
  afterEach(() => {
    cleanup()

    setWindow(1440, 900)
  })

  const modulesOf = (column: string) => [...screen.getByTestId(`ui2-control-col-${column}`).querySelectorAll<HTMLElement>(':scope [data-module]')]
    .filter(el => el.parentElement?.closest('[data-module]') === null)
    .map(el => el.dataset.module)

  it.each([
    ['machine', 'Machine', 'machine', 'control-machine-toggle'],
    ['offsets', 'Work offsets', 'offsets', 'control-offsets-fold'],
    ['tool', 'Tool', 'tools', 'control-tool-toggle'],
  ] as const)('Owner 11-07: %s heading opens its tab while its chevron only folds', async (module, label, tab, toggleId) => {

    render(<ControlPage />)
    const card = screen.getByTestId(`ui2-control-module-${module}`)
    const heading = within(card).getByRole('button', { name: label })
    expect(heading.getAttribute('type')).toBe('button')
    act(() => heading.focus())
    expect(document.activeElement).toBe(heading)
    expect((await screen.findByRole('tooltip')).textContent).toBe(`Open the ${tab === 'tools' ? 'Tools' : label === 'Work offsets' ? 'Offsets' : label} tab`)
    const before = screen.getByTestId(toggleId).getAttribute('aria-expanded')
    fireEvent.click(heading)
    expect(controlSlice.useControlView.getState().view).toBe(tab)
    expect(screen.getByTestId(`control-view-${tab}`).className).toContain('control-view-tab-active')
    chooseControlView('main')
    expect(screen.getByTestId(toggleId).getAttribute('aria-expanded')).toBe(before)
    fireEvent.click(screen.getByTestId(toggleId))
    expect(screen.getByTestId(toggleId).getAttribute('aria-expanded')).toBe(before === 'true' ? 'false' : 'true')
    expect(controlSlice.useControlView.getState().view).toBe('main')
    fireEvent.click(within(screen.getByTestId(`ui2-control-module-${module}`)).getByRole('button', { name: label }))
    expect(controlSlice.useControlView.getState().view).toBe(tab)
    chooseControlView('main')
    expect(screen.getByTestId(toggleId).getAttribute('aria-expanded')).toBe(before === 'true' ? 'false' : 'true')
  })

  it('Owner 11-07: heading navigation opens controller setup and leaves unrelated headings plain', () => {

    render(<ControlPage />)
    chooseControlView('machine')
    fireEvent.click(screen.getByTestId('control-machine-tab-diagnostics'))
    chooseControlView('main')
    expect(screen.getByTestId('ui2-control-module-position').querySelector('.panel-title')?.tagName).toBe('SPAN')
    expect(document.querySelector('.ui2-console-title')?.tagName).not.toBe('BUTTON')
    fireEvent.click(within(screen.getByTestId('ui2-control-module-machine')).getByRole('button', { name: 'Machine' }))
    // Owner 2026-11-18: the Machine heading opens controller setup.
    expect(screen.getByTestId('control-machine-tab-definition').getAttribute('aria-selected')).toBe('true')
  })

  it('lays Main out in the Run layout with the switch on: modules in their columns, Jog top right', () => {

    render(<ControlPage />)
    expect(screen.getByTestId('control-page').classList.contains('ui2-control')).toBe(true)
    expect(screen.queryByTestId('ui2-control-run')).not.toBeNull()
    expect(modulesOf('left')).toEqual(RUN_COLUMNS.left)
    expect(modulesOf('centre')).toEqual(RUN_COLUMNS.centre)
    expect(modulesOf('right')).toEqual(RUN_COLUMNS.right)
    // each module holds today's panel: Jog's pad is the first thing in the right column
    const right = screen.getByTestId('ui2-control-col-right')
    expect(right.querySelector('[data-module="jog"] [data-testid="control-jog-z-plus"]')).not.toBeNull()
    expect(screen.getByTestId('ui2-control-col-left').querySelector('[data-module="position"] [data-testid="control-dro-x"]')).not.toBeNull()
  })

  it('Owner 2026-11-08: Jog uses a short live header with full feed units available', () => {
    const saved = useUiPrefs.getState()
    try {
      useUiPrefs.setState({ machineDisplayUnits: 'mm', machineJogContinuous: false, machineJogStepMm: 1, machineJogFeedMmMin: 1000 })
      render(<ControlPage />)
      const readout = screen.getByTestId('control-jog-collapsed-values')
      expect(readout.textContent).toBe('1 mm - 1000')
      expect(readout.querySelector('[data-tooltip="1000 mm/min"]')).not.toBeNull()
      act(() => useUiPrefs.setState({ machineJogStepMm: 0.01, machineJogFeedMmMin: 2500 }))
      expect(readout.textContent).toBe('0.01 mm - 2500')
      act(() => useUiPrefs.setState({ machineDisplayUnits: 'inch', machineJogContinuous: true }))
      expect(readout.textContent).toBe('cont - 98')
      expect(readout.querySelector('[data-tooltip="98 in/min"]')).not.toBeNull()
    } finally {
      act(() => useUiPrefs.setState(saved))
    }
  })

  it('mounts the locked stops once, in the Run section under the G-code list, outside every fold and scroll body', () => {

    render(<ControlPage />)
    for (const id of ['control-estop', 'control-cyclestart', 'control-feedhold', 'control-stop-reset']) {
      const all = screen.getAllByTestId(id)
      expect(all, id).toHaveLength(1)
      const el = all[0]
      expect(el.closest('[data-module]')?.getAttribute('data-module'), id).toBe('run')
      expect(el.closest('[data-module="run"]')?.getAttribute('data-locked'), id).toBe('true')
      expect(el.closest('.ui2-control-col-scroll'), id).toBeNull()
      expect(el.closest('[data-testid="ui2-control-col-centre"]'), id).not.toBeNull()
    }
    // the Run section follows the program module (bar, preview, list) and precedes the console
    const centre = screen.getByTestId('ui2-control-col-centre')
    const parts = [...centre.children].map(el => (el as HTMLElement).dataset.module)
    expect(parts.indexOf('run')).toBe(parts.indexOf('program') + 1)
    expect(parts.indexOf('console')).toBe(parts.indexOf('run') + 1)
  })

  it('Owner 2026-11-08: compact keeps mounted right tabs and a listing drawer beside the floating Run panel', () => {
    setWindow(1024, 600)

    render(<ControlPage />)
    expect(screen.queryByTestId('ui2-control-run')?.dataset.gcodeDrawer).toBe('true')
    // the right column keeps its modules in order, all in one tab stack, Jog showing first
    expect(modulesOf('right')).toEqual(RUN_COLUMNS.right)
    const stack = screen.getByTestId('ui2-control-stack-right')
    expect([...stack.querySelectorAll<HTMLElement>(':scope > [data-module]')].map(el => [el.dataset.module, el.hidden]))
      .toEqual([['jog', false], ['overrides', true], ['spindle', true], ['macros', true]])
    // a stacked module stays mounted (its keys and readouts keep working)
    expect(stack.querySelector('[data-module="macros"]')!.childElementCount).toBeGreaterThan(0)
    // the stops are still mounted once, outside the scrolling body, in the locked Run section
    for (const id of ['control-estop', 'control-feedhold', 'control-stop-reset']) {
      const el = screen.getByTestId(id)
      expect(el.closest('[data-module]')?.getAttribute('data-module'), id).toBe('run')
      expect(el.closest('.ui2-control-col-scroll'), id).toBeNull()
    }
    expect(modulesOf('centre')).toEqual(['program', 'run'])
    expect(modulesOf('left')).toEqual([...RUN_COLUMNS.left, 'console'])
    expect(screen.getByTestId('ui2-control-gcode-toggle')).toBeTruthy()
    // a short regular window stacks only what sits under Jog
    cleanup()
    setWindow(1280, 720)
    render(<ControlPage />)
    expect(modulesOf('right')).toEqual(RUN_COLUMNS.right)
    const below = screen.getByTestId('ui2-control-stack-right')
    expect([...below.querySelectorAll<HTMLElement>(':scope > [data-module]')].map(el => el.dataset.module)).toEqual(['overrides', 'spindle', 'macros'])
    expect(screen.getByTestId('ui2-control-module-jog').closest('[data-testid="ui2-control-stack-right"]')).toBeNull()
  })

  it('switches the Control view through the registry commands, exactly like the view tabs', async () => {

    render(<ControlPage />)
    const ids = (registration.commands ?? []).map(c => c.id)
    expect(ids).toEqual(['main', 'offsets', 'tools', 'probing', 'routines', 'machine'].map(v => `control.view.${v}`))
    const offsets = registration.commands!.find(c => c.id === 'control.view.offsets')!
    const ctx = { workspace: 'control' as const }
    expect(offsets.availability(ctx)).toEqual({ ready: true })
    await act(async () => { await offsets.run(ctx) })
    expect(offsets.isOn?.(ctx)).toBe(true)
    expect(screen.getByTestId('control-view-offsets').className).toContain('control-view-tab-active')
    expect(screen.getByTestId('ui2-control-run').hidden).toBe(true)
    const main = registration.commands!.find(c => c.id === 'control.view.main')!
    await act(async () => { await main.run(ctx) })
    expect(screen.getByTestId('ui2-control-run').hidden).toBe(false)
  })
})

describe('WO-3298 fix 5: Control matches M1', () => {
  beforeEach(() => {
    setWindow(1440, 900)
    useMachineControl.setState((s) => ({
      connectionPhase: 'connected', machineState: 'idle', homed: true,
      mpos: { x: 1, y: 2, z: 3 }, wpos: { x: 1, y: 2, z: 3 },
      settings: {}, consoleLines: [],
      job: { ...s.job, phase: 'ready', name: 'ring.nc', toolChanges: [], ackedSourceLine: 0 },
    }))
    useControlLayouts.setState({ machines: {}, arranging: false })
    controlSlice.useControlRunWidths?.setState({ machines: {} })
  })
  afterEach(() => {
    cleanup()

    setWindow(1440, 900)
    useControlLayouts.setState({ machines: {}, arranging: false })
    document.querySelectorAll('#ui2-band-slot, #ui2-tabrow-slot').forEach(el => el.remove())
  })
  const q = (id: string) => screen.queryByTestId(id)
  const machineKeyNow = () => machineKey(controlMachine(useCamStore.getState()).id)

  it('puts the machine bar in the ribbon band while Control is the workspace, and in the tab row as one view select when compact', () => {
    const band = document.createElement('div'); band.id = 'ui2-band-slot'; document.body.appendChild(band)
    const tabrow = document.createElement('div'); tabrow.id = 'ui2-tabrow-slot'; document.body.appendChild(tabrow)
    useCamStore.setState({ workspace: 'control' } as never)

    render(<ControlPage />)
    expect(band.querySelector('[data-testid="control-subnav-bar"]'), 'machine bar in the band').not.toBeNull()
    expect(band.querySelector('[data-testid="layout-menu"]'), 'Layout menu in the machine bar').not.toBeNull()
    expect(band.querySelector('[data-testid="control-view-main"]')).not.toBeNull()
    cleanup()
    setWindow(1024, 600)
    render(<ControlPage />)
    expect(tabrow.querySelector('[data-testid="control-subnav-bar"]'), 'machine bar in the tab row').not.toBeNull()
    expect(tabrow.querySelector('[data-testid="control-view-select"]'), 'views as one select').not.toBeNull()
    expect(tabrow.querySelector('[data-testid="control-view-main"]')).toBeNull()
  })

  it('lays the modules out from the operator\'s layout: a hidden module goes, a moved one moves, Arrange opens its window', () => {

    render(<ControlPage />)
    expect(q('layout-menu'), 'Layout menu').not.toBeNull()
    expect(q('ui2-control-arrange-window')).toBeNull()
    act(() => { useControlLayouts.getState().setArranging(true) })
    expect(q('ui2-control-arrange-window'), 'Arrange window while arranging').not.toBeNull()
    const key = machineKeyNow()
    const current = useControlLayouts.getState().machines[key]?.current ?? arrange.DEFAULT_RUN_LAYOUT
    act(() => {
      const moved = arrange.moveModule(current, 'overrides', 'left', 99)
      useControlLayouts.getState().setCurrent(key, arrange.setShown(moved, 'macros', false))
      useControlLayouts.getState().setArranging(false)
    })
    expect(modulesOfColumn('left')).toEqual([...RUN_COLUMNS.left, 'overrides'])
    expect(modulesOfColumn('right')).toEqual(['jog', 'spindle'])
  })

  it('puts Fit trace and Park + clamp in the Macros card, out of the program bar (Owner 11-18)', () => {
    useMachineControl.setState({ programText: 'G90 G54\nG0 X0 Y0\nM30' })
    render(<ControlPage />)
    for (const id of ['control-fittrace', 'control-clamp-pause']) {
      const all = document.querySelectorAll(`[data-testid="${id}"]`)
      expect(all, id).toHaveLength(1)
      expect(all[0].closest('[data-testid="control-macro-program-actions"]'), `${id} in Macros`).not.toBeNull()
      expect(all[0].closest('.control-program-actions'), `${id} not in the program bar`).toBeNull()
    }
    expect(q('ui2-program-more'), 'no More menu while Macros shows them').toBeNull()

  })

  it('folds Machine, Work offsets and Tool to one line by size, and the chevron opens them', () => {

    render(<ControlPage />)
    expect(q('control-kind-select'), 'Machine open at 1440 x 900').not.toBeNull()
    expect(q('control-offsets-show-all'), 'Work offsets open with its Active / All choice').not.toBeNull()
    expect(q('control-offsets-folded-values')).toBeNull()
    cleanup()
    setWindow(1280, 720)
    render(<ControlPage />)
    expect(q('control-machine-collapsed-values'), 'Machine folded in a short window').not.toBeNull()
    expect(q('control-kind-select')).toBeNull()
    expect(q('control-offsets-folded-values')).toBeNull()
    cleanup()
    setWindow(1024, 600)
    render(<ControlPage />)
    expect(q('control-machine-collapsed-values'), 'Machine on one line').not.toBeNull()
    expect(q('control-offsets-folded-values'), 'Work offsets on one line').not.toBeNull()
    expect(q('control-tool-collapsed-values'), 'Tool on one line').not.toBeNull()
    expect(q('control-offsets-table')).toBeNull()
    act(() => { q('control-offsets-fold')?.click() })
    expect(q('control-offsets-table'), 'the chevron opens Work offsets').not.toBeNull()
    expect(q('control-offsets-folded-values')).toBeNull()
  })

  it('heads the locked Run section with its name and lock, and keeps Jog\'s classic rows (Owner 11-18)', () => {

    render(<ControlPage />)
    const head = q('ui2-run-head')
    expect(head, 'Run heading').not.toBeNull()
    expect(head!.closest('[data-module="run"]')).not.toBeNull()
    expect(head!.querySelector('.kit-lock')).not.toBeNull()
    // Step / Cont / step size / feed on one row; no step chips
    expect(q('control-jog-step-chips')).toBeNull()
    const select = q('control-jog-step-select') as HTMLSelectElement
    expect(select, 'step size list').not.toBeNull()
    expect(select.closest('.control-jog-config-row')).toBe(q('control-jog-step-mode')!.closest('.control-jog-config-row'))
    act(() => { fireEvent.change(select, { target: { value: '10' } }) })
    expect(select.value).toBe('10')
    // Home All sits with Safe Z and Unlock, not in the axis home row
    const homes = q('control-home-row')
    if (homes) expect(homes.querySelector('[data-testid="control-home"]'), 'Home All not in the axis row').toBeNull()
    expect(q('control-home')!.parentElement).toBe(q('control-safez')!.parentElement)
  })

  it('keeps the widths the operator dragged, per machine, held inside the layout\'s limits', () => {
    setWindow(2560, 1440) // room for every limit; a narrower window takes widths back (next test)

    render(<ControlPage />)
    const run = q('ui2-control-run')!
    expect(q('ui2-control-width-left'), 'left width handle').not.toBeNull()
    expect(q('ui2-control-width-gcode'), 'list width handle').not.toBeNull()
    const before = run.style.getPropertyValue('--ui2c-left')
    const key = machineKeyNow()
    act(() => { controlSlice.useControlRunWidths.getState().setWidth(key, 'left', 999) })
    expect(run.style.getPropertyValue('--ui2c-left')).toBe(`${layout.RUN_WIDTH_LIMITS.left.max}px`)
    act(() => { controlSlice.useControlRunWidths.getState().setWidth(key, 'left', null) })
    expect(run.style.getPropertyValue('--ui2c-left')).toBe(before)
  })

  it('takes dragged widths back so the preview stays the widest region the window can give', () => {
    setWindow(1280, 800)

    render(<ControlPage />)
    const run = q('ui2-control-run')!
    const key = machineKeyNow()
    expect(typeof controlSlice.useControlRunWidths, 'the dragged widths store').toBe('function')
    act(() => {
      for (const id of ['left', 'right', 'gcode'] as const) controlSlice.useControlRunWidths.getState().setWidth(key, id, 9999)
    })
    const px = (name: string) => Number(run.style.getPropertyValue(name).replace('px', ''))
    const left = px('--ui2c-left'), right = px('--ui2c-right'), gcode = px('--ui2c-gcode')
    const preview = 1280 - 48 - left - right - gcode
    expect(preview, `preview ${preview} px beside ${left} / ${right} / ${gcode}`).toBeGreaterThanOrEqual(Math.max(left, right, gcode))
    expect(left, 'a dragged width never drops below the window size\'s own').toBeGreaterThanOrEqual(264)
  })

  it('makes each width handle a keyboard control: arrows resize, Home puts the size\'s own width back', () => {

    render(<ControlPage />)
    const run = q('ui2-control-run')!
    const handle = q('ui2-control-width-left')
    expect(handle, 'left width handle').not.toBeNull()
    expect(handle!.getAttribute('tabindex'), 'focusable').toBe('0')
    const before = run.style.getPropertyValue('--ui2c-left')
    expect(handle!.getAttribute('aria-valuenow'), 'its width is announced').toBe(before.replace('px', ''))
    act(() => { handle!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
    expect(run.style.getPropertyValue('--ui2c-left')).toBe(`${Number(before.replace('px', '')) + 16}px`)
    act(() => { handle!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
    expect(run.style.getPropertyValue('--ui2c-left')).toBe(before)
  })
})

describe('WO-3298 Control preview tool body', () => {
  const tool = {
    id: 't3', name: '6 mm ball', type: 'ball_end_mill', diameter: 6, fluteLength: 18, shankDiameter: 8,
    overallLength: 60, shoulderLength: 24, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
    feedsAndSpeeds: {}, toolNumber: 3, holderId: 'h1', cornerRadius: 3,
  } as unknown as Tool
  const holder: ToolHolder = { id: 'h1', name: 'ER20', segments: [{ height: 30, lowerDiameter: 32, upperDiameter: 40 }] }

  it('draws the tool in the spindle from its own profile and holder', () => {
    const g = previewToolGeometry(3, [tool], [holder])
    expect(g).toMatchObject({
      type: 'ball_end_mill', diameter: 6, shankDiameter: 8, fluteLength: 18, shoulderLength: 24,
      overallLength: 60, cornerRadius: 3, holderSegments: [{ height: 30, lowerDiameter: 32, upperDiameter: 40 }],
    })
    // a tool known only by its table diameter keeps the default body at that diameter; no tool, no change
    expect(previewToolGeometry(7, [tool], [holder], 3.175)).toMatchObject({ ...DEFAULT_PREVIEW_TOOL, diameter: 3.175 })
    expect(previewToolGeometry(7, [tool], [holder], null)).toBeNull()
    expect(previewToolGeometry(null, [tool], [holder], 6)).toBeNull()
  })

  it('applies the body to the preview', () => {
    useCamStore.setState({ toolLibrary: [tool], holders: [holder] })
    useMachineControl.setState((s) => ({ activeTool: 3, job: { ...s.job, toolChanges: [], ackedSourceLine: 0 } }))
    const apply = vi.fn()

const on = renderHook(() => usePreviewToolBody(apply))
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ type: 'ball_end_mill', diameter: 6, shankDiameter: 8 }))
    on.unmount()

  })
})

describe('WO-3298 fix 1: the preview never keeps a previous tool', () => {
  it('goes back to the default body, holder gone, when the new tool is unknown', () => {
    const ball = {
      id: 't3', name: '6 mm ball', type: 'ball_end_mill', diameter: 6, fluteLength: 18, shankDiameter: 8,
      overallLength: 60, shoulderLength: 24, numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
      feedsAndSpeeds: {}, toolNumber: 3, holderId: 'h1', cornerRadius: 3,
    } as unknown as Tool
    const holder: ToolHolder = { id: 'h1', name: 'ER20', segments: [{ height: 30, lowerDiameter: 32, upperDiameter: 40 }] }
    useCamStore.setState({ toolLibrary: [ball], holders: [holder] })
    useMachineControl.setState((s) => ({ activeTool: 3, job: { ...s.job, toolChanges: [], ackedSourceLine: 0 } }))
    const apply = vi.fn()

    const hook = renderHook(() => usePreviewToolBody(apply))
    expect(apply).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'ball_end_mill', holderSegments: [{ height: 30, lowerDiameter: 32, upperDiameter: 40 }] }))
    // T7: no library entry, no table diameter
    act(() => { useMachineControl.setState({ activeTool: 7 }) })
    expect(apply).toHaveBeenLastCalledWith(DEFAULT_PREVIEW_TOOL)
    hook.unmount()

  })
})

describe('WO-3298 words', () => {
  it('has every new label in en, de, es and fr', async () => {
    const leaves = (o: object, prefix = ''): string[] => Object.entries(o).flatMap(([k, v]) =>
      typeof v === 'string' ? [`${prefix}${k}`] : leaves(v as object, `${prefix}${k}.`))
    const catalogues = await Promise.all(['en', 'de', 'es', 'fr'].map(async lang =>
      (await import(`../../i18n/locales/${lang}/ui2-control.wo3298.ts`)).default as Record<string, unknown>))
    const english = leaves(catalogues[0]).sort()
    expect(english).toEqual([
      ...arrange.CONTROL_MODULE_IDS.map(id => `module.${id}`), 'module.run', 'gcodeList', 'gcodeShort', 'tab.spindle',
      'fold', 'open', 'offsets.active', 'offsets.all', 'resize.left', 'resize.right', 'resize.gcode', 'resize.console', 'runLocked', 'more',
      // W5: the machine bar's loaded bed and setup
      'loadedSetup', 'loadedSetupTip',
    ].sort())
    for (const c of catalogues.slice(1)) {
      expect(leaves(c).sort()).toEqual(english)
      for (const key of english) {
        const value = key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], c)
        expect(typeof value === 'string' && value.trim().length > 0, key).toBe(true)
      }
    }
  })
})
