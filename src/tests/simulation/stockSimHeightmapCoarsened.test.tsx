// @vitest-environment jsdom
// Stock-sim plan Phase 1 (ADR-0003): the heightmap's cell budget can widen its cells past
// what was asked for. The panel names that on the console and on the Simulation card, as
// the voxel path already does, and keeps the engine notice beside it.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import type { DetailCut } from '../../lib/simulation/simDetail'
const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v), removeItem: (k: string) => memory.delete(k),
} })
const { SimulationPanel } = await import('../../components/simulation/SimulationPanel')
const { getSimSnapshot } = await import('../../components/simulation/simController')
const { useCamStore } = await import('../../store')
const { makeTool, makeOp, makeWcs } = await import('../post/helpers')

// The viewport returns the cell it really used: `widen` times the one asked for.
let widen = 1
const vp = {
  initStockSim: vi.fn((cell: number) => ({ x0: 0, y0: 0, nx: 8, ny: 8, cellSize: cell * widen, stockTop: 2, stockBot: 0 })),
  updateStockSimHeights: vi.fn(), disposeStockSim: vi.fn(), disposeVoxelSim: vi.fn(),
  supportsVoxelSim: vi.fn(() => false), setStockDetailSource: vi.fn<(source: (() => DetailCut[] | null) | null) => void>(), refreshStockDetail: vi.fn(),
}

function setUp(engine: 'heightmap' | 'auto'): void {
  const tool = makeTool({ id: 't', diameter: 6 })
  const moves = [{ type: 'feed' as const, role: 'cut' as const, x: 0, y: 0, z: 1, feed: 600 },
    { type: 'feed' as const, role: 'cut' as const, x: 1, y: 0, z: 1, feed: 600 }]
  act(() => useCamStore.setState(s => ({ toolLibrary: [tool], holders: [],
    project: { ...s.project, activeSetupId: 'setup', activeOperationId: 'op', setups: [{ id: 'setup', name: 'Coarsen fixture',
      wcs: makeWcs(), stock: { type: 'rectangular', width: 10, height: 10, depth: 2, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' }, notes: '',
      operations: [makeOp({ id: 'op', toolId: tool.id, toolpathMoves: moves })] }] },
    viewer: { ...s.viewer, mode: 'simulation', stockSimEnabled: true, stockSimResolution: 0.1 },
    appSettings: { ...s.appSettings, simulationEngine: engine, displayUnits: 'mm' },
  })))
}

const consoleLines = () => ((useCamStore.getState() as unknown as { consoleEvents?: Array<{ message: string; severity: string }> })
  .consoleEvents ?? []).filter(event => event.severity === 'warning').map(event => event.message)

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  vi.clearAllMocks()
  widen = 1
  Object.defineProperty(window, '__cncViewport', { configurable: true, value: vp })
})
afterEach(() => { cleanup(); Reflect.deleteProperty(window, '__cncViewport') })

it('names a widened heightmap cell on the console and the card', () => {
  setUp('heightmap')
  widen = 2
  render(createElement(SimulationPanel))
  // Auto from job: a D6 tool asks for 0.75 mm; the budget gave 1.5 mm.
  const notes = getSimSnapshot().notes
  expect(notes.map(note => note.kind)).toEqual(['resolution'])
  expect(notes[0].text).toMatch(/coarsened from 0\.75\d* mm to 1\.5\d* mm/)
  expect(consoleLines()).toContain(notes[0].text)
})

it('says nothing when the heightmap got the cell it asked for', () => {
  setUp('heightmap')
  render(createElement(SimulationPanel))
  expect(getSimSnapshot().notes).toEqual([])
  expect(consoleLines().some(line => line.includes('coarsened'))).toBe(false)
})

it('keeps the engine notice when the fallback heightmap is also widened', () => {
  setUp('auto')
  widen = 3
  render(createElement(SimulationPanel))
  expect(getSimSnapshot().notes.map(note => note.kind)).toEqual(['engine', 'resolution'])
})
