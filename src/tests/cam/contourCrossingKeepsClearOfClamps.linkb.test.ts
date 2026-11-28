// @vitest-environment node
//
// Spec L3 / ST6 / LK2 (safety, rank 1): a Contour stretch that earlier operations already
// emptied is crossed at rapid. That crossing is a link, so the shared linker proves it, and
// the proof includes the modelled workholding: no crossing may sweep the tool through a clamp.
//
// Production route: a real COMPUTE_CONTOUR request through the real toolpath worker.
// The part is a U. Its notch was already emptied, so the pass inside the notch cuts nothing.
// A fixture pin stands in the mouth of the notch, well clear of the programmed path
// (13 mm from the cutter's edge) but on the straight line across the mouth.

import { beforeAll, describe, expect, it } from 'vitest'
import type { ToolpathMove } from '../../types'
import { createStockState } from '../../lib/cam/stockState'

type Handler = ((event: { data: unknown }) => unknown) | null
let post: (message: unknown) => Promise<{ type: string; moves?: ToolpathMove[]; error?: string; message?: string; notices?: string[] }>

beforeAll(async () => {
  const g = globalThis as unknown as { self: { postMessage: (m: unknown) => void; onmessage: Handler } }
  let resolve: ((value: never) => void) | null = null
  g.self = { postMessage: message => { const type = (message as { type?: string }).type
    if (type === 'TOOLPATH_COMPLETE' || type === 'TOOLPATH_ERROR') resolve?.(message as never) }, onmessage: null }
  await import('../../lib/cam/toolpathWorker')
  post = message => new Promise(done => { resolve = done as never; void g.self.onmessage?.({ data: message }) })
})

const U = [[0, 0], [100, 0], [100, 60], [70, 60], [70, 30], [30, 30], [30, 60], [0, 60]].map(([x, y]) => ({ x, y }))
const PIN = { minX: 48, maxX: 52, minY: 58, maxY: 62, minZ: 0, maxZ: 25 }
const TOOL_RADIUS = 3, ALLOWANCE = 0.25

function box(b: typeof PIN) {
  const p = [[b.minX, b.minY, b.minZ], [b.maxX, b.minY, b.minZ], [b.maxX, b.maxY, b.minZ], [b.minX, b.maxY, b.minZ],
    [b.minX, b.minY, b.maxZ], [b.maxX, b.minY, b.maxZ], [b.maxX, b.maxY, b.maxZ], [b.minX, b.maxY, b.maxZ]].flat()
  const i = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]
  return { positions: new Float32Array(p), indices: new Uint32Array(i) }
}

function request(workholding: ReturnType<typeof box>[]) {
  // The blank as an earlier operation left it: the notch is gone, 5 mm wider than the part's.
  const remaining = createStockState({ minX: -10, minY: -10, minZ: 0, maxX: 110, maxY: 70, maxZ: 10 }, 0.5, 4_000_000)
  for (let j = 0; j < remaining.ny; j++) for (let i = 0; i < remaining.nx; i++) {
    const x = remaining.bounds.minX + (i + 0.5) * remaining.resolutionMm, y = remaining.bounds.minY + (j + 0.5) * remaining.resolutionMm
    if (x > 25 && x < 75 && y > 25) remaining.topZ[j * remaining.nx + i] = 0
  }
  return { type: 'COMPUTE_CONTOUR', payload: {
    opId: 'contour', setupId: 'setup', wcsOrigin: { x: 0, y: 0, z: 10 }, wcsLabel: 'G54',
    heights: { clearanceHeight: 15, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 5,
      topHeight: 0, topHeightMode: 'absolute', bottomHeight: -5, bottomHeightMode: 'absolute' },
    passes: { stepdown: 5, stepover: 3, stockToLeave: 0, floorStockToLeave: 0, finishPasses: 1, springPasses: 0, overlapMm: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 10, leadInRadius: 0, leadOutRadius: 0,
      retractType: 'full', transitionType: 'safe_height' },
    feedrateOverride: { enabled: false, rpm: 10000, feedRate: 800, plungeRate: 150, rampFeedrate: 225,
      leadInFeedrate: 800, leadOutFeedrate: 800, fastTraverseFeedrate: 5000, finishFeedrate: 800 },
    tool: { id: 't', name: '6 mm flat end mill', type: 'flat_end_mill', diameter: 6, shankDiameter: 6, overallLength: 50,
      fluteLength: 18, shoulderLength: 0, numberOfFlutes: 2, cornerRadius: 0, material: 'carbide', coating: 'none',
      toolNumber: 1, cutHand: 'right', feedsAndSpeeds: { default: { rpm: 10000, feedRate: 800, plungeRate: 150,
        depthOfCut: 5, stepover: 3, rampAngle: 2, coolant: 'air' } } },
    loops: [{ id: 'u', points: U, closed: true }],
    stockBlock: { min: { x: -10, y: -10, z: 0 }, max: { x: 110, y: 70, z: 10 } },
    remainingStock: remaining, clearanceAllowanceMm: ALLOWANCE, workholding,
    machineRapidRate: 5000, stockBottomZ: -10,
    params: { side: 'outer', direction: 'climb', loopIds: ['u'], tabs: false, clearanceAllowanceMm: ALLOWANCE },
  } }
}

/** Shortest XY distance from segment a-b to the pin's footprint. */
function gapToPin(a: { x: number; y: number }, b: { x: number; y: number }): number {
  let best = Infinity
  const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.05))
  for (let k = 0; k <= steps; k++) {
    const x = a.x + (b.x - a.x) * k / steps, y = a.y + (b.y - a.y) * k / steps
    const dx = Math.max(PIN.minX - x, 0, x - PIN.maxX), dy = Math.max(PIN.minY - y, 0, y - PIN.maxY)
    best = Math.min(best, Math.hypot(dx, dy))
  }
  return best
}
const crossings = (moves: ToolpathMove[]) => moves.flatMap((move, i) =>
  i > 0 && move.type === 'rapid' && move.z < PIN.maxZ && Math.min(moves[i - 1].z, move.z) < 10 &&
    (moves[i - 1].x !== move.x || moves[i - 1].y !== move.y) ? [{ from: moves[i - 1], to: move }] : [])

describe('Contour open-air crossing is proved against workholding (L3, ST6)', () => {
  it('without workholding the emptied notch is crossed at rapid, below the stock top', async () => {
    const done = await post(request([]))
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    expect(crossings(done.moves!).length).toBeGreaterThan(0)
  })

  it('with a pin in the notch mouth, no rapid passes within the cutter radius plus allowance of it', async () => {
    const done = await post(request([box(PIN)]))
    expect(done.type, done.error ?? done.message).toBe('TOOLPATH_COMPLETE')
    const low = crossings(done.moves!)
    const hits = low.filter(c => gapToPin(c.from, c.to) < TOOL_RADIUS + ALLOWANCE)
    expect(hits.map(c => `rapid (${c.from.x.toFixed(1)}, ${c.from.y.toFixed(1)}, z ${c.from.z.toFixed(1)}) -> ` +
      `(${c.to.x.toFixed(1)}, ${c.to.y.toFixed(1)}, z ${c.to.z.toFixed(1)}) passes ${gapToPin(c.from, c.to).toFixed(2)} mm from the pin`)).toEqual([])
    // The notch is still not fed through: the crossing goes round the pin at rapid.
    expect(low.length).toBeGreaterThan(0)
  })
})
