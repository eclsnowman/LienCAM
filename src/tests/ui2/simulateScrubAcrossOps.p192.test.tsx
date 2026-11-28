// @vitest-environment jsdom
//
// P1-92 (the owner's 11-22 Full Suite tryout): dragging the Simulate playbar from the adaptive into the
// pocket left the tool, the drawn toolpath and the stock in the adaptive. Two causes:
//  1. the bar draws each operation's segment with a gap and a 14 px floor, so a run of short
//     operations squeezes a long one; the range under it ran in milliseconds straight across the
//     bar, so the thumb stood over the pocket while its time was still in the adaptive;
//  2. the New UI strip never told the panel a drag was on, so every pointer move started a full
//     stock carve that kept the page too busy to follow the pointer.
// This drives the real SimulationPanel through the real playback strip, with the segments drawn
// narrower than their time share, and scrubs across the operation boundary.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import type { Setup, Tool, ToolpathMove } from '../../types'
import { barSpans, barToMs, msToBar } from '../../ui2/simulate/playbackKeys'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { SimulationPanel } = await import('../../components/simulation/SimulationPanel')
const { PlaybackStrip } = await import('../../ui2/simulate/PlaybackStrip')
const { getSimSnapshot, resetSimController } = await import('../../components/simulation/simController')
const { useCamStore } = await import('../../store')
const { makeOp, makeTool, makeWcs } = await import('../post/helpers')

// 60 x 30 mm stock, top Z12, 1 mm cells.
const STOCK = { x0: 0, y0: 0, nx: 60, ny: 30, cellSize: 1, stockTop: 12, stockBot: 0 }
const TOOL: Tool = makeTool({ id: 't-p192', diameter: 4, fluteLength: 25, shankDiameter: 4, overallLength: 60 })
// The long first operation ("adaptive"): a slot along Y8, 50 mm at 300 mm/min (10 s of cutting).
const ADAPTIVE: ToolpathMove[] = [
  { type: 'rapid', role: 'rapid', x: 5, y: 8, z: 20 },
  { type: 'feed', role: 'plunge', x: 5, y: 8, z: 10, feed: 600 },
  { type: 'feed', role: 'cut', x: 55, y: 8, z: 10, feed: 300 },
  { type: 'rapid', role: 'rapid', x: 55, y: 8, z: 20 },
]
// The short second operation ("pocket"): a slot along Y22, 50 mm at 1500 mm/min (2 s).
const POCKET: ToolpathMove[] = [
  { type: 'rapid', role: 'rapid', x: 5, y: 22, z: 20 },
  { type: 'feed', role: 'plunge', x: 5, y: 22, z: 10, feed: 600 },
  { type: 'feed', role: 'cut', x: 55, y: 22, z: 10, feed: 1500 },
  { type: 'rapid', role: 'rapid', x: 55, y: 22, z: 20 },
]

const mockVp = {
  setToolMarkerPosition: vi.fn<(x: number, y: number, z: number) => void>(),
  showToolMarker: vi.fn(),
  updateToolGeometry: vi.fn(),
  disposeStockSim: vi.fn(),
  disposeVoxelSim: vi.fn(),
  setStockSimVisible: vi.fn(),
  setStockSimOpacity: vi.fn(),
  initStockSim: vi.fn(() => ({ ...STOCK })),
  updateStockSimHeights: vi.fn<(h: Float32Array) => void>(),
  initVoxelSim: vi.fn(),
  syncVoxelSim: vi.fn(),
  supportsVoxelSim: vi.fn(() => false),
  setSimulationToolpathPreview: vi.fn(),
}

function seed(): void {
  const setup: Setup = {
    id: 'setup-p192',
    name: 'P1-92 two operations',
    wcs: makeWcs(),
    stock: {
      type: 'rectangular', width: 60, height: 30, depth: 12,
      offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum',
    },
    operations: [
      makeOp({ id: 'op-adaptive', name: 'Adaptive', type: 'adaptive_clearing_2d', toolId: TOOL.id, toolpathMoves: ADAPTIVE }),
      makeOp({ id: 'op-pocket', name: 'Pocket', type: 'pocket_2d', toolId: TOOL.id, toolpathMoves: POCKET }),
    ],
    notes: '',
  }
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        machine: { ...s.project.machine, rapidRate: 5000 },
        setups: [setup],
        activeSetupId: setup.id,
        activeOperationId: null, // the whole setup plays, as the owner's Full Suite run did
      },
      toolLibrary: [TOOL],
      holders: [],
      viewer: { ...s.viewer, mode: 'simulation', stockSimEnabled: true, stockSimResolution: 1 },
      appSettings: { ...s.appSettings, displayUnits: 'mm', simulationEngine: 'heightmap' },
    }))
  })
}

// The bar is 1000 px wide. The adaptive takes most of the time but is drawn on 0-300 px, the
// pocket on 308-1000 px: the drawn boxes, not the time shares, are what the operator aims at.
const BAR = { left: 100, width: 1000 }
const DRAWN = [{ left: 100, right: 400 }, { left: 408, right: 1100 }]
function rect(left: number, right: number): DOMRect {
  return { left, right, top: 0, bottom: 8, width: right - left, height: 8, x: left, y: 0, toJSON: () => ({}) } as DOMRect
}
function drawBar(): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('ui2-playback-scrubber')) return rect(BAR.left, BAR.left + BAR.width)
    if (this.classList.contains('ui2-playback-seg')) {
      const i = [...document.querySelectorAll('.ui2-playback-seg')].indexOf(this)
      return rect(DRAWN[i].left, DRAWN[i].right)
    }
    return rect(0, 0)
  })
}

const strip = () => screen.getByTestId('sim-strip-scrubber') as HTMLInputElement
const panel = () => document.querySelector('.sim-panel') as HTMLElement
const marker = () => mockVp.setToolMarkerPosition.mock.calls.at(-1)!
const stock = () => mockVp.updateStockSimHeights.mock.calls.at(-1)![0]
// The thumb's value (0 to the run's total) under a pointer at client X, as the range computes it.
const barAt = (x: number) => String(Math.round(((x - BAR.left - 1.5) / (BAR.width - 3)) * getSimSnapshot().totalMs))
const dragTo = (x: number) => act(() => { fireEvent.change(strip(), { target: { value: barAt(x) } }) })

const heightAt = (field: Float32Array, x: number, y: number) => field[y * STOCK.nx + x]

beforeEach(() => {
  resetSimController()
  act(() => { useCamStore.getState().newProject() })
  Object.values(mockVp).forEach(fn => fn.mockClear())
  Object.defineProperty(window, '__cncViewport', { configurable: true, value: mockVp })
  drawBar()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, '__cncViewport')
})

describe('P1-92: the bar maps by the drawn segments', () => {
  const segs = [{ startMs: 0, endMs: 8000 }, { startMs: 8200, endMs: 10_000 }]
  const spans = barSpans(segs, [{ left: 0, right: 30 }, { left: 34, right: 100 }], 0, 100, 10_000)

  it('a point in a drawn segment is a time in that operation, both ways', () => {
    expect(barToMs(0.15, spans, 10_000)).toBeCloseTo(4000, 6)        // middle of the first box
    expect(barToMs(0.67, spans, 10_000)).toBeCloseTo(9100, 6)        // middle of the second box
    expect(msToBar(4000, spans, 10_000)).toBeCloseTo(0.15, 9)
    expect(msToBar(9100, spans, 10_000)).toBeCloseTo(0.67, 9)
    expect(barToMs(0.32, spans, 10_000)).toBeCloseTo(8100, 6)        // the gap is the time between them
    expect(barToMs(0, spans, 10_000)).toBe(0)
    expect(barToMs(1, spans, 10_000)).toBe(10_000)
  })

  it('before layout (no widths) the bar is the time shares', () => {
    const flat = barSpans(segs, [{ left: 0, right: 0 }, { left: 0, right: 0 }], 0, 0, 10_000)
    expect(barToMs(0.5, flat, 10_000)).toBeCloseTo(5000, 6)
    expect(msToBar(9100, flat, 10_000)).toBeCloseTo(0.91, 9)
  })
})

describe('P1-92: scrubbing across an operation boundary', () => {
  it('during the drag and after it, the tool, the drawn path and the stock show the move the thumb is over', () => {
    seed()
    render(createElement('div', null, createElement(SimulationPanel), createElement(PlaybackStrip)))
    const ops = getSimSnapshot().ops
    expect(ops.map(o => o.name)).toEqual(['Adaptive', 'Pocket'])
    // The test is not vacuous: by time share the pocket would start far right of where it is drawn.
    expect(ops[0].endMs / getSimSnapshot().totalMs).toBeGreaterThan(0.7)

    // Press in the adaptive's drawn box, then drag right across the boundary into the pocket's.
    act(() => { fireEvent.pointerDown(strip()) })
    dragTo(250)
    expect(marker()[1]).toBeCloseTo(8, 6)                              // the tool is in the adaptive
    const adaptiveLayer = mockVp.setSimulationToolpathPreview.mock.calls.at(-1)![0]
    dragTo(380)
    dragTo(420)
    dragTo(754)                                                         // the middle of the pocket's box
    // During the drag: the tool is over the pocket's slot, the drawn path changed with it, and the
    // stock preview says it is one (it never claims to be exact while it lags).
    expect(marker()[1]).toBeCloseTo(22, 6)
    expect(mockVp.setSimulationToolpathPreview.mock.calls.at(-1)![0]).not.toBe(adaptiveLayer)
    expect(['preview', 'exact']).toContain(panel().getAttribute('data-stock-sync'))
    // The thumb stays under the pointer while the drag is on.
    expect(strip().value).toBe(barAt(754))

    // Release (the pointer may be off the bar by then): the stock settles exactly to that time.
    act(() => { window.dispatchEvent(new Event('pointerup')) })
    const ms = Number(panel().getAttribute('data-stock-ms'))
    expect(panel().getAttribute('data-stock-sync')).toBe('exact')
    expect(ms).toBeGreaterThan(ops[1].startMs)
    expect(ms).toBeLessThan(ops[1].endMs)
    expect(marker()[1]).toBeCloseTo(22, 6)
    const field = stock()
    expect(heightAt(field, 50, 8)).toBeCloseTo(10, 5)                   // the adaptive is fully cut
    const pocketTip = marker()[0]
    expect(heightAt(field, 8, 22)).toBeCloseTo(10, 5)                   // the pocket is cut behind the tool
    expect(heightAt(field, Math.min(57, Math.ceil(pocketTip) + 4), 22)).toBe(12) // and not ahead of it

    // And the thumb, once the drag is over, still stands in the pocket's drawn box.
    const thumbX = BAR.left + 1.5 + (Number(strip().value) / getSimSnapshot().totalMs) * (BAR.width - 3)
    expect(thumbX).toBeGreaterThan(DRAWN[1].left)
    expect(thumbX).toBeLessThan(DRAWN[1].right)
  })
})
