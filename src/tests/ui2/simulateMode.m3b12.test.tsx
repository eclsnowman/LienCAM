// @vitest-environment jsdom
//
// M3 B12: Simulate mode in the Toolpath tab, with nothing lost (toolpath-simulate.png). A
// Toolpaths | Simulate switch is first in the Toolpath ribbon and in the Simulate one; the Simulate
// ribbon holds Play, To end, Speed | Cut stock, Compare, Target | Section, Contact, Deviation |
// Cycle time, Setup sheet; every setting of the shipped playback panel has a place in the Show
// card or the Simulation card; the live readout (operation, move, WCS X/Y/Z) is the card's Now rows
// in fixed-width figures; the strip is only the timeline. Modules this lane adds are loaded so a
// build without them fails at the first expect, not at load.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Operation, Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const sim = await import('../../components/simulation/simController')
const { createDefaultRegistry } = await import('../../ui2/registry')
const { ShowCard } = await import('../../components/kit')
const { PlaybackStrip } = await import('../../ui2/simulate/PlaybackStrip')
const { SimulationCard } = await import('../../ui2/simulate/SimulationCard')
const { registration } = await import('../../ui2/simulate/registration')
const { resolveMessage } = await import('../../notices')
type ModeModule = typeof import('../../ui2/simulate/ModeSwitch')
type ShowModule = typeof import('../../ui2/simulate/SimulationShow')
const MODE = '../../ui2/simulate/ModeSwitch'
const SHOW = '../../ui2/simulate/SimulationShow'
const mode = await import(/* @vite-ignore */ MODE).catch(() => ({}) as Partial<ModeModule>) as ModeModule
const show = await import(/* @vite-ignore */ SHOW).catch(() => ({}) as Partial<ShowModule>) as ShowModule
const has = (fn: unknown, what: string) => expect(typeof fn, what).toBe('function')

const op = (id: string) => ({ id, name: id.toUpperCase(), type: 'drill', enabled: true, status: 'ready', toolId: 't', params: {},
  toolpathMoves: [{ type: 'linear', from: { x: 0, y: 0, z: 5 }, to: { x: 1, y: 0, z: 5 } }] }) as unknown as Operation

function seed(operations: Operation[]): void {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  useCamStore.setState({ project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, activeOperationId: null } })
  useCamStore.getState().setWorkspace('cam')
  useCamStore.getState().setViewerMode('toolpath')
}

type Fake = { [K in keyof import('../../components/simulation/simController').SimActions]: ReturnType<typeof vi.fn> }
function armClock(): Fake {
  const fake: Fake = {
    play: vi.fn(), pause: vi.fn(), rewind: vi.fn(), skipEnd: vi.fn(), seek: vi.fn(), setSpeedIdx: vi.fn(),
    setTrailMode: vi.fn(), setTrailSeconds: vi.fn(), setStockSim: vi.fn(),
  }
  sim.publishSimActions(fake)
  return fake
}

beforeEach(() => { sim.resetSimController(); useCamStore.getState().setStockSimEnabled(false) })
afterEach(() => { cleanup(); sim.resetSimController() })

describe('M3 B12 the Toolpaths | Simulate switch', () => {
  it('is the first group of the Toolpath ribbon and of the Simulate ribbon', () => {
    const registry = createDefaultRegistry()
    expect(registry.ribbonGroups('toolpath')[0]?.id).toBe('sim-mode')
    expect(registry.ribbonGroups('simulate')[0]?.id).toBe('sim-mode')
    // the Play ribbon's own way back is gone: the switch is the way back
    expect(registry.ribbonGroups('simulate').map(g => g.id)).not.toContain('toolpath-play-exit')
    expect(resolveMessage(registry.ribbonGroups('toolpath')[0].captionKey)).toBe('Mode')
  })

  it('shows which view is on, enters Simulate at the start without playing, and comes back', async () => {
    has(mode.ModeSwitch, 'ModeSwitch (src/ui2/simulate/ModeSwitch.tsx)')
    seed([op('a'), op('b')])
    const clock = armClock()
    render(<mode.ModeSwitch />)
    const toolpaths = screen.getByTestId('sim-mode-toolpaths')
    const simulate = screen.getByTestId('sim-mode-simulate')
    expect(toolpaths.getAttribute('aria-pressed')).toBe('true')
    expect(simulate.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(simulate)
    await act(async () => { await Promise.resolve() })
    expect(useCamStore.getState().viewer.mode).toBe('simulation')
    expect(screen.getByTestId('sim-mode-simulate').getAttribute('aria-pressed')).toBe('true')
    // the switch shows the cut; Play runs it
    sim.publishSimState({ idle: false, totalMs: 2000, ops: [{ id: 'a', name: 'A', startMs: 0, endMs: 1000 }, { id: 'b', name: 'B', startMs: 1000, endMs: 2000 }] })
    await act(async () => { await Promise.resolve() })
    expect(clock.play).not.toHaveBeenCalled()
    sim.publishSimState({ playing: true })
    fireEvent.click(screen.getByTestId('sim-mode-toolpaths'))
    expect(clock.pause).toHaveBeenCalled()
    expect(useCamStore.getState().viewer.mode).toBe('toolpath')
  })

  it('every half has a tooltip, and Simulate gives the Play job reason when there is nothing to play', () => {
    has(mode.ModeSwitch, 'ModeSwitch')
    seed([])
    render(<mode.ModeSwitch />)
    expect(screen.getByTestId('sim-mode-simulate').getAttribute('data-unavailable')).toBe('true')
    for (const id of ['sim-mode-toolpaths', 'sim-mode-simulate']) expect(screen.getByTestId(id).textContent?.trim()).not.toBe('')
    expect(resolveMessage('ui2-simulate-view.wo3297:modeSimulateHint')).toBe('Play the cut on the stock')
  })
})

describe('M3 B12 nothing from the shipped panel is lost', () => {
  it('the Show card has a Simulation fold, open from the start, with stock removal and resolution, opacity, path display, trail and lead, and the toolpath', () => {
    has(show.SimulationShow, 'SimulationShow (src/ui2/simulate/SimulationShow.tsx)')
    // a fold-out row of the one Show card (B2's), open from the start
    const registry = createDefaultRegistry()
    const row = registry.showRows('simulate').find(r => r.id === 'simSettings')
    expect(row?.group, 'the Simulation row of the Show card').toBe('more')
    expect(row?.foldOpen).toBe(true)
    const clock = armClock()
    sim.publishSimState({ idle: false, totalMs: 1000, trailMode: true, trailSeconds: 2, leadSeconds: 2, trailLimitSeconds: 10 })
    act(() => useCamStore.getState().setStockSimEnabled(true))
    render(<ShowCard title="Show" items={[{ id: 'simSettings', label: 'Simulation', visible: true, fold: <show.SimulationShow />, foldOpen: true }]} onToggle={() => {}} defaultOpen />)
    for (const id of ['sim-stock-removal', 'sim-resolution', 'sim-stock-opacity', 'sim-path-display', 'sim-trail-seconds', 'sim-lead-seconds', 'sim-trail-limit', 'sim-hide-toolpath']) {
      expect(screen.queryByTestId(id), id).not.toBeNull()
    }
    expect(screen.getByTestId('sim-stock-opacity-value').textContent).toBe('100 %')
    // 11-05: the row's on/off is the kit Toggle; its checkbox sits inside the testId'd field
    fireEvent.click(within(screen.getByTestId('sim-stock-removal')).getByRole('checkbox'))
    expect(clock.setStockSim).toHaveBeenCalledWith(false)
  })

  it('the ribbon leaves playback in the strip and keeps the stock display choices', () => {
    has(mode.StockModes, 'StockModes')
    const playback = (registration.ribbonGroups ?? []).find(g => g.id === 'sim-playback')
    // Owner 2026-11-10: one home for each playback control.
    expect(playback).toBeUndefined()
    const clock = armClock()
    render(<mode.StockModes />)
    expect(screen.getByTestId('sim-ribbon-stock-removal').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByTestId('sim-ribbon-stock-removal'))
    expect(clock.setStockSim).toHaveBeenCalledWith(true)
    expect(screen.getByTestId('sim-display-stock').getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByTestId('sim-display-target'))
    expect(useCamStore.getState().viewer.stockSimDisplayMode).toBe('target')
    act(() => useCamStore.getState().setStockSimEnabled(true))
    expect(screen.getByTestId('sim-display-target').getAttribute('aria-pressed')).toBe('true')
  })

  it('the strip is only the timeline: to start, play, to end, time, bar, total, speed, and a long carve shows its progress', () => {
    const clock = armClock()
    sim.publishSimState({ idle: false, totalMs: 60_000, positionMs: 8_000 })
    render(<PlaybackStrip />)
    expect(screen.queryByTestId('sim-strip-wcs')).toBeNull()
    fireEvent.click(screen.getByTestId('sim-strip-start'))
    expect(clock.rewind).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('sim-strip-carve')).toBeNull()
    act(() => sim.publishSimState({ carvePct: 40 }))
    expect(screen.getByTestId('sim-strip-carve').textContent).toContain('Simulating 40%')
  })
})

describe('M3 B12 the live readout is the card, in fixed-width figures', () => {
  it('Now shows the operation under the playhead, the move with its feed, and WCS X, Y, Z', () => {
    sim.publishSimState({ idle: false, totalMs: 2000, positionMs: 1500, work: { x: 124.876, y: 22.489, z: -2 },
      ops: [{ id: 'a', name: 'Face', startMs: 0, endMs: 1000 }, { id: 'b', name: 'Adaptive Clearing 1', startMs: 1000, endMs: 2000 }],
      move: { role: 'cut', speedMmPerMin: 1200 } })
    useCamStore.setState({ appSettings: { ...useCamStore.getState().appSettings, displayUnits: 'mm' } })
    render(<SimulationCard />)
    expect(screen.queryByTestId('sim-now-operation')?.textContent, 'the Now rows').toBe('Adaptive Clearing 1')
    expect(screen.getByTestId('sim-now-move').textContent).toMatch(/^CUT @ 1200(\.0)? mm\/min$/)
    expect(['x', 'y', 'z'].map(a => screen.getByTestId(`sim-now-${a}`).textContent)).toEqual(['124.876', '22.489', '-2.000'])
    // each value is its own fixed-width cell, so a new digit never moves its label or a neighbour
    for (const a of ['x', 'y', 'z']) expect(screen.getByTestId(`sim-now-${a}`).className).toContain('ui2-sim-fixed-num')
    expect(screen.getByTestId('sim-now-move').className).toContain('ui2-sim-fixed-move')
  })

  it('the panel publishes the move with the position, and a reset clears it', () => {
    sim.publishSimPosition(500, { x: 1, y: 2, z: 3 }, { role: 'plunge', speedMmPerMin: 300 })
    expect(sim.getSimSnapshot().move).toEqual({ role: 'plunge', speedMmPerMin: 300 })
    sim.publishSimReset(null)
    expect(sim.getSimSnapshot().move).toBeNull()
  })

  it('the figures are tabular in the stylesheet', async () => {
    const { readFileSync } = await import('node:fs')
    const css = readFileSync('src/ui2/simulate/simulate.css', 'utf8')
    expect(css).toMatch(/\.ui2-sim-fixed \{[^}]*font-variant-numeric: tabular-nums/)
    expect(css).toMatch(/\.ui2-sim-fixed-num \{[^}]*min-width/)
  })
})

describe('M3 B12 registration words', () => {
  it('every caption, label and section title resolves', () => {
    const keys = [
      ...(registration.ribbonGroups ?? []).flatMap(g => [g.captionKey, ...g.actions.map(a => a.labelKey)]),
      ...(registration.showRows ?? []).map(r => r.labelKey),
    ]
    for (const key of keys) expect(resolveMessage(key), key).not.toBe(key)
  })
})
