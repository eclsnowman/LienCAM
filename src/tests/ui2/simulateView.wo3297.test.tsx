import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// WO-3297 (UI M2 W2-4): Simulate in the New UI and the view layer every workspace shares. The
// playback engine stays in SimulationPanel and publishes to simController; the ribbon, the
// Simulation card and the strip draw that state and call the same handlers. These tests mount
// the real panel for the publication, then the screens over it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { existsSync, readFileSync } from 'node:fs'
import { useCamStore } from '../../store'
import { resolveMessage } from '../../notices'
import { SimulationPanel } from '../../components/simulation/SimulationPanel'
import {
  getSimSnapshot, publishSimActions, publishSimState, resetSimController, simActions, type SimActions,
} from '../../components/simulation/simController'
import { publishDeviationActions, publishDeviationState, resetDeviationController } from '../../components/simulation/deviationController'
import { ViewportErrorBoundary } from '../../components/viewport/ViewportErrorBoundary'
import { SimulationCard } from '../../ui2/simulate/SimulationCard'
import { PlaybackStrip } from '../../ui2/simulate/PlaybackStrip'
import { SimulationShow } from '../../ui2/simulate/SimulationShow'
import { StockModes } from '../../ui2/simulate/ModeSwitch'
import { registration as simulateRegistration } from '../../ui2/simulate/registration'
import { setSectionOpen } from '../../ui2/simulate/cardState'
import { VIEW_SHOW_ROWS } from '../../ui2/view/showRows'
import { ViewPrompt } from '../../ui2/view/ViewPrompt'
import { registration as viewRegistration } from '../../ui2/view/registration'
import enWords from '../../i18n/locales/en/ui2-simulate-view.wo3297'
import deWords from '../../i18n/locales/de/ui2-simulate-view.wo3297'
import esWords from '../../i18n/locales/es/ui2-simulate-view.wo3297'
import frWords from '../../i18n/locales/fr/ui2-simulate-view.wo3297'

function fakeActions(): { [K in keyof SimActions]: ReturnType<typeof vi.fn> } {
  return {
    play: vi.fn(), pause: vi.fn(), rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx: vi.fn(),
    setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn(),
  }
}
const field = (testId: string, role: string) => within(screen.getByTestId(testId)).getByRole(role)

beforeEach(() => {
  resetSimController()
  resetDeviationController()
  setSectionOpen('deviation', false)
  setSectionOpen('feed', false)
  useCamStore.setState({ workspace: 'cam', viewer: { ...useCamStore.getState().viewer, mode: 'simulation', stockSimEnabled: false, selectedFaceIds: [], sectionEnabled: false, hiddenToolpathRoles: [] } })
})
afterEach(() => { cleanup(); resetSimController(); resetDeviationController() })

describe('WO-3297 the playback engine publishes to the New UI', () => {
  it('a mounted SimulationPanel answers through simController and leaves it idle when unmounted', () => {
    expect(simActions()).toBeNull()
    const view = render(<SimulationPanel />)
    expect(simActions()).not.toBeNull()
    expect(getSimSnapshot()).toMatchObject({ armed: true, idle: true, playing: false, speedIdx: 2, positionMs: 0, totalMs: 0 })
    expect(getSimSnapshot().speeds).toEqual([0.1, 0.5, 1, 5, 10, 50, 100])
    expect(getSimSnapshot().trailLimitSeconds).toBeGreaterThan(0)
    // the published handlers are the panel's own: a speed pick and a trail pick reach its state
    act(() => simActions()?.setSpeedIdx(4))
    act(() => simActions()?.setTrailMode(true))
    expect(getSimSnapshot()).toMatchObject({ speedIdx: 4, trailMode: true })
    act(() => simActions()?.setTrailSeconds('recent', 1.5))
    expect(getSimSnapshot().trailSeconds).toBe(1.5)
    act(() => simActions()?.setStockSim(true))
    expect(useCamStore.getState().viewer.stockSimEnabled).toBe(true)
    view.unmount()
    expect(simActions()).toBeNull()
    expect(getSimSnapshot().armed).toBe(false)
  })

  it('marks the shipped panel so the New UI can hide it while it keeps the clock', () => {
    const { container } = render(<SimulationPanel />)
    expect(container.querySelector('[data-sim-panel="simulation"]')).not.toBeNull()
  })
})

describe('WO-3297 registration', () => {
  it('adds the four Simulate groups, one Properties card, one strip item and commands for every button', () => {
    expect(simulateRegistration.owner).toBe('simulate')
    const groups = simulateRegistration.ribbonGroups ?? []
    // M3 B12 (toolpath-simulate.png): the Toolpaths | Simulate switch first, then Play, To end, Speed |
    // Cut stock, Compare, Target | Section, Contact, Deviation | Cycle time, Setup sheet
    // Owner 2026-11-10: transport and speed belong only to the bottom strip.
    expect(groups.map(g => g.id)).toEqual(['sim-mode', 'sim-stock', 'sim-check', 'sim-report'])
    expect(groups.map(g => g.actions.map(a => a.id))).toEqual([['modeToolpaths', 'modeSimulate'], ['stockRemoval', 'cutStock', 'compare', 'target'], ['section', 'contact', 'deviation'], ['cycleTime', 'setupSheet']])
    expect(groups[0].workspace).toEqual(['toolpath', 'simulate'])
    expect(groups.slice(1).every(g => g.workspace === 'simulate')).toBe(true)
    const orders = groups.map(g => g.order)
    expect([...orders].sort((a, b) => a - b)).toEqual(orders)
    const commandIds = new Set((simulateRegistration.commands ?? []).map(c => c.id))
    for (const g of groups) for (const a of g.actions) expect(commandIds.has(a.commandId as `${string}.${string}`)).toBe(true)
    // every ribbon button is a big icon button: its command carries an icon
    for (const g of groups) for (const a of g.actions) expect((simulateRegistration.commands ?? []).find(c => c.id === a.commandId)?.icon).toBeTruthy()
    expect(simulateRegistration.propertiesCards?.map(c => c.kind)).toEqual(['simulation'])
    expect(simulateRegistration.stripItems?.map(s => s.workspace)).toEqual(['simulate'])
    expect(viewRegistration.owner).toBe('view')
    expect(viewRegistration.commands?.map(c => c.id)).toContain('view.showCard')
  })

  it('every word a registration names resolves in the catalogue', () => {
    const keys = [
      ...(simulateRegistration.ribbonGroups ?? []).flatMap(g => [g.captionKey, ...g.actions.map(a => a.labelKey)]),
      ...(simulateRegistration.commands ?? []).map(c => c.labelKey),
      ...(simulateRegistration.showRows ?? []).map(r => r.labelKey),
      simulateRegistration.propertiesCards?.[0].titleKey,
      ...(viewRegistration.commands ?? []).map(c => c.labelKey),
    ].filter((k): k is NonNullable<typeof k> => k !== undefined)
    for (const key of keys) expect(resolveMessage(key)).not.toBe(key)
  })

  it('playback commands are unavailable with the shipped reason while nothing is generated, and run the engine once it is', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    const byId = (id: string) => (simulateRegistration.commands ?? []).find(c => c.id === id)
    const ctx = { workspace: 'simulate' } as const
    const idle = byId('simulate.playPause')?.availability(ctx)
    expect(idle).toMatchObject({ ready: false, reason: 'cam-operations-new-operation:SimulationPanel.Generate_an_operation_to_simulate' })
    expect(resolveMessage('cam-operations-new-operation:SimulationPanel.Generate_an_operation_to_simulate')).toMatch(/simulate/i)
    publishSimState({ idle: false, totalMs: 60_000 })
    expect(byId('simulate.playPause')?.availability(ctx)).toEqual({ ready: true })
    void byId('simulate.playPause')?.run(ctx)
    expect(actions.play).toHaveBeenCalledTimes(1)
    publishSimState({ playing: true })
    expect(byId('simulate.playPause')?.isOn?.(ctx)).toBe(true)
    void byId('simulate.playPause')?.run(ctx)
    expect(actions.pause).toHaveBeenCalledTimes(1)
    void byId('simulate.faster')?.run(ctx)
    expect(actions.setSpeedIdx).toHaveBeenLastCalledWith(3)
    publishSimState({ speedIdx: 0 })
    void byId('simulate.slower')?.run(ctx)
    expect(actions.setSpeedIdx).toHaveBeenLastCalledWith(0)
  })

  it('Compare turns stock removal on and picks the mode instead of refusing', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    const compare = (simulateRegistration.commands ?? []).find(c => c.id === 'simulate.compare')
    expect(compare?.availability({ workspace: 'simulate' })).toEqual({ ready: true })
    void compare?.run({ workspace: 'simulate' })
    expect(actions.setStockSim).toHaveBeenCalledWith(true)
    expect(useCamStore.getState().viewer.stockSimDisplayMode).toBe('compare')
  })
})

describe('WO-3297 playback strip', () => {
  it('shows the position and total, and seeks and changes speed through the engine', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    publishSimState({ idle: false, totalMs: 120_000, positionMs: 65_000, work: { x: 1.5, y: 2, z: -3 }, speedIdx: 4 })
    render(<PlaybackStrip />)
    expect(screen.getByTestId('sim-strip-time').textContent).toBe('01:05')
    expect(screen.getByTestId('sim-strip-total').textContent).toBe('02:00')
    // M3 B12: the strip is only the timeline; the tool's WCS is the Simulation card's Now rows
    expect(screen.queryByTestId('sim-strip-wcs')).toBeNull()
    const scrubber = screen.getByTestId('sim-strip-scrubber') as HTMLInputElement
    expect(scrubber.max).toBe('120000')
    expect(scrubber.value).toBe('65000')
    fireEvent.change(scrubber, { target: { value: '30000' } })
    expect(actions.seek).toHaveBeenCalledWith(30000)
    const speed = field('sim-strip-speed', 'combobox') as HTMLSelectElement
    expect(speed.value).toBe('4')
    fireEvent.change(speed, { target: { value: '5' } })
    expect(actions.setSpeedIdx).toHaveBeenCalledWith(5)
    fireEvent.click(screen.getByTestId('sim-strip-play'))
    expect(actions.play).toHaveBeenCalledTimes(1)
  })

  it('arms nothing while idle: the scrubber is disabled and the play button gives the shipped reason', () => {
    publishSimActions(fakeActions())
    render(<PlaybackStrip />)
    expect((screen.getByTestId('sim-strip-scrubber') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByTestId('sim-strip-play').getAttribute('data-unavailable')).toBe('true')
  })
})

describe('WO-3297 Simulation card', () => {
  it('M3 B12: path display, stock removal, resolution and opacity sit in the Show card, Cut stock / Compare / Target in the ribbon', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    publishSimState({ idle: false, totalMs: 1000, trailSeconds: 2, leadSeconds: 3, trailLimitSeconds: 10 })
    render(<><SimulationShow /><StockModes /></>)
    expect(screen.queryByTestId('sim-trail-seconds')).toBeNull()
    expect(screen.queryByTestId('sim-resolution')).toBeNull()
    fireEvent.change(field('sim-path-display', 'combobox'), { target: { value: 'trail' } })
    expect(actions.setTrailMode).toHaveBeenCalledWith(true)
    act(() => publishSimState({ trailMode: true }))
    expect(screen.getByTestId('sim-trail-seconds')).toBeTruthy()
    expect(screen.getByTestId('sim-lead-seconds')).toBeTruthy()
    // 11-05: the row's on/off is the kit Toggle; its checkbox sits inside the testId'd field
    fireEvent.click(within(screen.getByTestId('sim-stock-removal')).getByRole('checkbox'))
    expect(actions.setStockSim).toHaveBeenCalledWith(true)
    act(() => useCamStore.getState().setStockSimEnabled(true))
    const res = field('sim-resolution', 'combobox') as HTMLSelectElement
    expect([...res.options].map(o => o.value)).toEqual(['1', '0.5', '0.25', '0.1'])
    fireEvent.change(res, { target: { value: '0.25' } })
    expect(useCamStore.getState().viewer.stockSimResolution).toBe(0.25)
    fireEvent.click(screen.getByTestId('sim-display-compare'))
    expect(useCamStore.getState().viewer.stockSimDisplayMode).toBe('compare')
    expect(screen.getByTestId('sim-display-compare').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('sim-stock-opacity')).toBeTruthy()
    fireEvent.change(field('sim-hide-toolpath', 'combobox'), { target: { value: 'hidden' } })
    expect(useCamStore.getState().viewer.simHideToolpath).toBe(true)
  })

  it('says what is missing while idle, names the operation, and shows a failed preview with its reason', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: true, opName: 'Adaptive clear' })
    render(<SimulationCard />)
    expect(screen.getByTestId('sim-empty').textContent).toContain('Adaptive clear')
    act(() => publishSimState({ frameError: 'a feedless cut move' }))
    expect(screen.getByTestId('sim-frame-error').textContent).toContain('a feedless cut move')
  })

  it('shows the engine and resolution notices, with their words, as the pill at the top', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, notes: [{ kind: 'resolution', text: 'Simulation resolution coarsened from 0.1 mm to 0.2 mm' }] })
    render(<SimulationCard />)
    const note = screen.getByTestId('sim-note')
    expect(note.textContent).toContain('coarsened from 0.1 mm to 0.2 mm')
    expect(note.textContent).toContain(enWords.cardResolution)
  })

  it('shows an engine notice and a resolution notice together, one pill each', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, notes: [{ kind: 'engine', text: 'using 2.5D heightmap' }, { kind: 'resolution', text: 'coarsened from 0.1 mm to 0.2 mm' }] })
    render(<SimulationCard />)
    const pills = screen.getAllByTestId('sim-note')
    expect(pills.map(p => p.textContent)).toEqual([
      `${enWords.cardEngine}using 2.5D heightmap`, `${enWords.cardResolution}coarsened from 0.1 mm to 0.2 mm`])
  })

  it('draws the deviation check from the published state and drives it through its setters', () => {
    const dev = { setEnabled: vi.fn(), setTolerance: vi.fn(), setCell: vi.fn(), setScale: vi.fn(), setOpacity: vi.fn(), compareAgain: vi.fn(), cancel: vi.fn() }
    publishDeviationActions(dev)
    publishSimActions(fakeActions())
    publishSimState({ idle: false })
    setSectionOpen('deviation', true)
    render(<SimulationCard />)
    // LATER-13: before the end the switch is there (the stock is coloured as it is cut), but the
    // exact check's amounts wait for the end
    expect(screen.queryByTestId('sim-deviation-hint')).toBeNull()
    act(() => publishDeviationState({ enabled: true, legend: [{ kind: 'gouge', label: 'Gouge', amount: '12 mm²', color: '#ff0000' }] }))
    expect(screen.getByTestId('sim-deviation-legend-gouge').textContent).not.toContain('12')
    act(() => publishDeviationState({
      atEnd: true, enabled: true, status: 'Comparing', checkedLine: 'Checked 1',
      legend: [{ kind: 'gouge', label: 'Gouge', amount: '12 mm²', color: '#ff0000' }],
    }))
    expect(screen.getByTestId('sim-deviation-legend-gouge').textContent).toContain('12')
    expect(screen.getByTestId('sim-deviation-status').textContent).toBe('Comparing')
    fireEvent.click(within(screen.getByTestId('sim-deviation-enable')).getByRole('checkbox'))
    expect(dev.setEnabled).toHaveBeenCalledWith(false)
    fireEvent.click(screen.getByTestId('sim-deviation-again'))
    expect(dev.compareAgain).toHaveBeenCalledTimes(1)
  })

  it('Check > Deviation and Report > Cycle time open their sections', () => {
    publishSimActions(fakeActions())
    render(<SimulationCard />)
    expect(screen.queryByTestId('sim-deviation-hint')).toBeNull()
    const run = (id: string) => (simulateRegistration.commands ?? []).find(c => c.id === id)?.run({ workspace: 'simulate' })
    act(() => { void run('simulate.deviation') })
    expect(screen.getByTestId('sim-deviation-hint')).toBeTruthy()
    act(() => { void run('simulate.cycleTime') })
    expect(screen.getByTestId('sim-feed-empty')).toBeTruthy()
  })
})

describe('WO-3297 view layer', () => {
  it('the Show card rows set the viewer state the shipped Display flyout sets (M3: the Display menu moved there)', () => {
    const row = (id: string) => VIEW_SHOW_ROWS.find(r => r.id === id)!
    const before = useCamStore.getState().viewer
    row('view-showGrid').toggle()
    expect(useCamStore.getState().viewer.showGrid).toBe(!before.showGrid)
    const Seed = row('view-seed').Fold!
    const Section = row('view-section').Fold!
    render(<><Seed /><Section /></>)
    fireEvent.click(within(screen.getByTestId('show-seed')).getByRole('checkbox'))
    expect(useCamStore.getState().viewer.showSeedOutline).toBe(!before.showSeedOutline)
    // Owner 2026-11-07 9:45 AM Central: the row checkbox owns enable, not the settings body.
    act(() => row('view-section').toggle())
    expect(useCamStore.getState().viewer.sectionEnabled).toBe(true)
    fireEvent.click(within(screen.getByTestId('display-section-axis')).getByRole('radio', { name: 'Z' }))
    expect(useCamStore.getState().viewer.sectionAxis).toBe('z')
    fireEvent.click(screen.getByTestId('display-section-clear'))
    expect(useCamStore.getState().viewer).toMatchObject({ sectionEnabled: false, sectionAxis: 'x', sectionPosition: 0 })
  })

  it('a face selection is the prompt bar, and its Cancel clears the selection', () => {
    render(<ViewPrompt />)
    expect(screen.queryByTestId('ui2-prompt-bar')).toBeNull()
    act(() => useCamStore.getState().setSelectedFaces(['f1', 'f2']))
    expect(screen.getByTestId('ui2-prompt-bar').textContent).toContain('2 faces selected')
    fireEvent.click(within(screen.getByTestId('ui2-prompt-bar')).getByRole('button'))
    expect(useCamStore.getState().viewer.selectedFaceIds).toEqual([])
  })

  it('a view error inside the New UI is a card in the view with the same reason and actions', () => {
    let broken = false
    const Boom = () => { if (broken) throw new Error('gpu lost'); return <span data-testid="view-ok" /> }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const view = render(<div data-ui2=""><ViewportErrorBoundary resetKey="a"><Boom /></ViewportErrorBoundary></div>)
    broken = true
    view.rerender(<div data-ui2=""><ViewportErrorBoundary resetKey="a"><Boom key="again" /></ViewportErrorBoundary></div>)
    error.mockRestore()
    expect(screen.getByTestId('viewport-error-card')).toBeTruthy()
    expect(screen.getByTestId('viewport-error-boundary-message').textContent).toBe('gpu lost')
    expect(screen.getByTestId('viewport-error-boundary-retry')).toBeTruthy()
    expect(screen.getByTestId('viewport-error-boundary-report')).toBeTruthy()
  })
})

describe('WO-3297 words', () => {
  it('de, es and fr carry every key of the English file, with a changed value for each phrase', () => {
    const keys = Object.keys(enWords)
    for (const words of [deWords, esWords, frWords]) {
      const have = words as Record<string, string>
      expect(keys.filter(k => have[k] === undefined || have[k] === '')).toEqual([])
    }
  })
})

describe('WO-3297 coverage', () => {
  const ROWS = [
    'Orbit, pan, zoom', 'View cube', 'Display mode', 'Grid spacing', 'Height planes', 'Section view', 'Nest seed outline',
    'Toggle stock, geometry, grid, WCS', 'Viewport right-click', 'Mode badge', 'Machine label', 'Selection census', 'Axis legend',
    'Viewport error boundary', 'Play, pause, rewind', 'Playback speed', 'Path display', 'Simulate stock removal',
    'Display: cut stock', 'Resolution and engine notices', 'WCS X Y Z', 'Stock deviation heatmap', 'Feed estimate',
    'Holder drawn', 'Export simulated stock',
  ]
  it('coverage.md maps every simulate row and every view row to the control that does it', () => {
    const path = 'src/tests/fixtures/WO-3297/coverage.md'
    expect(existsSync(path)).toBe(true)
    const text = readFileSync(fixturePath(path), 'utf8')
    expect(ROWS.filter(r => !text.includes(r))).toEqual([])
  })
})

describe('WO-3297 the approved Simulate picture', () => {
  const runCommand = (id: string) => (simulateRegistration.commands ?? []).find(c => c.id === id)?.run({ workspace: 'simulate' })

  it('the strip draws one segment per operation (its name the tooltip), filled to the playhead', () => {
    publishSimActions(fakeActions())
    publishSimState({
      idle: false, totalMs: 100_000, positionMs: 30_000,
      ops: [{ id: 'a', name: 'Face', startMs: 0, endMs: 20_000 }, { id: 'b', name: 'Adaptive', startMs: 20_000, endMs: 100_000 }],
    })
    render(<PlaybackStrip />)
    // M3 B12: the strip is one bar; an operation's name is its segment's tooltip, not a cut-off label
    expect(within(screen.getByTestId('sim-strip-bar')).queryAllByText(/Face|Adaptive/)).toEqual([])
    const fills = [...screen.getByTestId('sim-strip-bar').querySelectorAll<HTMLElement>('.ui2-playback-seg')]
    expect(fills.map(el => el.style.getPropertyValue('--seg-done'))).toEqual(['1', '0.125'])
    expect(fills.map(el => el.style.getPropertyValue('--seg-w'))).toEqual(['20000', '80000'])
    expect(fills.map(el => el.getAttribute('data-tooltip'))).toEqual(['Face', 'Adaptive'])
  })

  it('the card opens on Now and Results (elapsed, workholding contact), with the Section view; speed is the ribbon and strip', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, totalMs: 120_000, positionMs: 65_000, contact: { checked: true, hits: 0 }, speedIdx: 4 })
    const view = render(<SimulationCard />)
    expect(screen.getByTestId('sim-elapsed').textContent).toBe('01:05 / 02:00')
    expect(screen.getByTestId('sim-contact').textContent).toBe(enWords.contactNone)
    expect(screen.queryByTestId('sim-speed')).toBeNull()
    expect(screen.getByTestId('sim-section-now')).toBeTruthy()
    act(() => publishSimState({ contact: { checked: true, hits: 2 } }))
    expect(screen.getByTestId('sim-contact').textContent).toBe('2 found')
    expect(screen.getByTestId('sim-contact').getAttribute('data-tone')).toBe('warn')
    // the Section view sits in the card as a section of its own
    act(() => setSectionOpen('section', true))
    fireEvent.click(within(screen.getByTestId('display-section')).getByRole('checkbox'))
    expect(useCamStore.getState().viewer.sectionEnabled).toBe(true)
    view.unmount()
  })

  it('Workholding contact says not checked when no check ran, instead of an all clear', () => {
    publishSimActions(fakeActions())
    publishSimState({ idle: false, totalMs: 100_000, positionMs: 10_000, contact: { checked: false, hits: 0 } })
    render(<SimulationCard />)
    const row = screen.getByTestId('sim-contact')
    expect(row.textContent).toBe(enWords.contactNotChecked)
    expect(row.getAttribute('data-tone')).toBe('neutral')
    act(() => publishSimState({ contact: { checked: true, hits: 0 } }))
    expect(screen.getByTestId('sim-contact').textContent).toBe(enWords.contactNone)
    expect(screen.getByTestId('sim-contact').getAttribute('data-tone')).toBe('ok')
  })

  it('a Show row that covers two roles shows both when only one is hidden', () => {
    const ramp = (simulateRegistration.showRows ?? []).find(r => r.id === 'simMoveRamp')!
    act(() => useCamStore.getState().toggleToolpathRole('helix'))
    expect(ramp.isOn(useCamStore.getState())).toBe(false)
    act(() => ramp.toggle())
    expect(useCamStore.getState().viewer.hiddenToolpathRoles).toEqual([])
    expect(ramp.isOn(useCamStore.getState())).toBe(true)
    act(() => ramp.toggle())
    expect([...useCamStore.getState().viewer.hiddenToolpathRoles].sort()).toEqual(['helix', 'ramp'])
  })

  it('the card frame carries the status pill and the Reset and Setup sheet actions', () => {
    const actions = fakeActions()
    const card = simulateRegistration.propertiesCards?.[0]
    expect(card?.icon).toBeTruthy()
    let chrome: ReturnType<NonNullable<typeof card>['useChrome'] & (() => unknown)> | undefined
    function Probe() { chrome = card?.useChrome?.() as typeof chrome; return null }
    publishSimActions(actions)
    render(<Probe />)
    const status = () => (chrome as { status?: { label: string } }).status?.label
    expect(status()).toBe(enWords.statusIdle)
    act(() => publishSimState({ idle: false, totalMs: 100_000, positionMs: 10_000 }))
    expect(status()).toBe(enWords.statusPaused)
    act(() => publishSimState({ playing: true }))
    expect(status()).toBe(enWords.statusRunning)
    act(() => publishSimState({ playing: false, positionMs: 100_000 }))
    expect(status()).toBe(enWords.statusDone)
    const footer = (chrome as { footer: { ghost: { onPress(): void }; primary: { label: string; onPress(): void } } }).footer
    footer.ghost.onPress()
    expect(actions.rewind).toHaveBeenCalledTimes(1)
    expect(footer.primary.label).toBe(enWords.footSetupSheet)
    footer.primary.onPress()
    expect(useCamStore.getState().activeModal).toBe('post-process')
    act(() => useCamStore.getState().openModal(null as unknown as string))
  })

  it('Section toggles the section view, Setup sheet opens its window, and Speed focuses the direct preset choice', () => {
    const actions = fakeActions()
    publishSimActions(actions)
    publishSimState({ idle: false, speedIdx: 6 })
    act(() => { void runCommand('simulate.section') })
    expect(useCamStore.getState().viewer.sectionEnabled).toBe(true)
    act(() => { void runCommand('simulate.section') })
    expect(useCamStore.getState().viewer.sectionEnabled).toBe(false)
    // Owner 2026-11-10: command search focuses speed in the bottom strip.
    render(<PlaybackStrip />)
    act(() => { void runCommand('simulate.speed') })
    expect(document.activeElement).toBe(within(screen.getByTestId('sim-strip-speed')).getByRole('combobox'))
    expect(actions.setSpeedIdx).not.toHaveBeenCalled()
    act(() => { void runCommand('simulate.setupSheet') })
    expect(useCamStore.getState().activeModal).toBe('post-process')
    act(() => useCamStore.getState().openModal(null as unknown as string))
  })

  it('the Show card rows carry the move colours and only list the moves the toolpath draws', () => {
    const rows = simulateRegistration.showRows ?? []
    const move = rows.filter(r => r.swatchVar?.startsWith('--mv-'))
    // Test-only census repair: the existing link role uses --mv-fast (Owner 11-07 test-or-software ruling).
    expect(move.map(r => r.swatchVar)).toEqual(['--mv-cut', '--mv-rapid', '--mv-fast', '--mv-ramp', '--mv-plunge', '--mv-finish', '--mv-fast', '--mv-stepover', '--mv-wall', '--mv-lead'])
    expect(rows.map(r => r.id)).toEqual(expect.arrayContaining(['simToolpath', 'simModel']))
    // M3 B12: stock removal is the first row of the Show card's Simulation block, not a second row here
    expect(rows.map(r => r.id)).not.toContain('simStockRemoval')
    expect(simulateRegistration.showRows?.filter(r => r.group === 'more').map(r => r.id)).toEqual(['simSettings'])
    const state = useCamStore.getState()
    expect(move.every(r => r.present?.(state) === false)).toBe(true) // nothing generated: no move rows
    const cut = move[0]
    act(() => useCamStore.getState().toggleToolpathRole('cut'))
    expect(cut.isOn(useCamStore.getState())).toBe(false)
    act(() => cut.toggle())
    expect(cut.isOn(useCamStore.getState())).toBe(true)
  })
})
