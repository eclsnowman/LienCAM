// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { jobCellSize, boundedCellSize, type DetailCut } from '../../lib/simulation/simDetail'
const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v), removeItem: (k: string) => memory.delete(k),
} })
const { SimulationPanel } = await import('../../components/simulation/SimulationPanel')
const { useCamStore } = await import('../../store')
const { makeTool, makeOp, makeWcs } = await import('../post/helpers')
const vp = {
  initStockSim: vi.fn((cell: number) => ({ x0: 0, y0: 0, nx: 8, ny: 8, cellSize: cell, stockTop: 2, stockBot: 0 })),
  updateStockSimHeights: vi.fn(), disposeStockSim: vi.fn(), disposeVoxelSim: vi.fn(),
  supportsVoxelSim: vi.fn(() => false), setStockDetailSource: vi.fn<(source: (() => DetailCut[] | null) | null) => void>(), refreshStockDetail: vi.fn(),
}
beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  vi.clearAllMocks()
  Object.defineProperty(window, '__cncViewport', { configurable: true, value: vp })
  const small = makeTool({ id: 'small', type: 'ball_end_mill', diameter: 1 })
  const large = makeTool({ id: 'large', diameter: 6 })
  const moves = [{ type: 'feed' as const, role: 'cut' as const, x: 0, y: 0, z: 1, feed: 600 },
    { type: 'feed' as const, role: 'cut' as const, x: 1, y: 0, z: 1, feed: 600 }]
  act(() => useCamStore.setState(s => ({ toolLibrary: [small, large], holders: [],
    project: { ...s.project, activeSetupId: 'setup', activeOperationId: 'op', setups: [{ id: 'setup', name: 'Detail fixture',
      wcs: makeWcs(), stock: { type: 'rectangular', width: 10, height: 10, depth: 2, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' }, notes: '',
      operations: [makeOp({ id: 'op', toolId: small.id, toolpathMoves: moves }), makeOp({ id: 'next', toolId: large.id, toolpathMoves: moves })] }] },
    viewer: { ...s.viewer, mode: 'simulation', stockSimEnabled: true, stockSimResolution: 0.5 },
    appSettings: { ...s.appSettings, simulationEngine: 'heightmap' },
  })))
})
afterEach(() => { cleanup(); Reflect.deleteProperty(window, '__cncViewport') })
it('defaults the production panel to the smallest job radius divided by four', () => {
  render(createElement(SimulationPanel))
  expect(vp.initStockSim.mock.calls.at(-1)?.[0]).toBe(0.125)
  expect((screen.getByLabelText('Simulation cell size') as HTMLSelectElement).value).toBe('auto')
})
it('allows a fixed setting and returning to automatic detail', () => {
  render(createElement(SimulationPanel))
  const select = screen.getByLabelText('Simulation cell size')
  fireEvent.change(select, { target: { value: '1' } })
  expect(vp.initStockSim.mock.calls.at(-1)?.[0]).toBe(1)
  fireEvent.change(select, { target: { value: 'auto' } })
  expect(vp.initStockSim.mock.calls.at(-1)?.[0]).toBe(0.125)
})
it('replays the actual seek prefix without changing main stock data', () => {
  render(createElement(SimulationPanel))
  fireEvent.change(document.querySelector('.sim-scrubber')!, { target: { value: '50' } })
  const cuts = vp.setStockDetailSource.mock.calls.findLast(call => call[0] !== null)![0]!()!
  expect(cuts).toHaveLength(1)
  expect(cuts[0].toX).toBeCloseTo(0.5)
  expect(cuts[0].profileData?.vertices.length).toBeGreaterThan(2)
})
it('uses operation widths, clamps small features and ignores invalid widths', () => {
  expect(jobCellSize([{ diameter: 6 }], [{ type: 'chamfer', params: { chamferWidth: 0.2 } }])).toBe(0.05)
  expect(jobCellSize([{ diameter: 6 }], [{ type: 'engrave', params: { targetLineWidth: 0.01 } }])).toBe(0.025)
  expect(jobCellSize([{ diameter: NaN }], [])).toBe(0.5)
  expect(jobCellSize([{ diameter: 100 }], [])).toBe(1)
})
it('bounds the rounded grid allocation even for long thin stock', () => {
  for (const [w, h] of [[1000, 1000], [10000, 0.01]]) {
    const cell = boundedCellSize(w, h, 0.025)
    expect(Math.max(2, Math.ceil(w / cell)) * Math.max(2, Math.ceil(h / cell))).toBeLessThanOrEqual(120000)
  }
})

it('rebuilds detail input after a same-length path replacement', () => {
  render(createElement(SimulationPanel))
  const previous = vp.setStockDetailSource.mock.calls.length
  act(() => useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(st => ({ ...st,
    operations: st.operations.map(op => op.id === 'op' ? { ...op, toolpathMoves: op.toolpathMoves!.map(m => ({ ...m, x: m.x + 2 })) } : op),
  })) } })))
  expect(vp.setStockDetailSource.mock.calls.length).toBeGreaterThan(previous)
})
it('includes predecessor cuts in the detail baseline', () => {
  act(() => useCamStore.setState(s => ({ project: { ...s.project, activeOperationId: 'next' } })))
  render(createElement(SimulationPanel))
  const cuts = vp.setStockDetailSource.mock.calls.findLast(call => call[0] !== null)![0]!()!
  expect(cuts).toHaveLength(1)
  expect(cuts[0].toolRadius).toBe(0.5)
  expect(cuts[0].toX).toBe(1)
})

it('does not replay while playing and cancels detail immediately on play', () => {
  render(createElement(SimulationPanel))
  const source = vp.setStockDetailSource.mock.calls.findLast(call => call[0] !== null)![0]!
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  expect(source()).toBeNull()
  expect(vp.refreshStockDetail).toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  expect(source()).not.toBeNull()
})
