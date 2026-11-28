// @vitest-environment jsdom
//
// WO-3378: the smallest inside corner, the narrowest gap and which library tools fit them. Known
// geometry: a pocket with 3 mm inside corners and a 6 mm slot, both cut into a plate; the numbers
// must match within 0.01 mm. Through the production surfaces: the Toolpath view's readout for the
// selected part and for the active operation's own loops, the marks it draws at the spots, and the
// operation card's tool list, which marks the tools that would leave material in the corners.
//
// The measure and the readout are new modules; they load through import.meta.glob so the tree
// before the change fails at an assertion here, not at an import.
import { readFileSync } from 'node:fs'
import { act, cleanup, render, screen } from '@testing-library/react'
import type { ComponentType } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { useUiPrefs } from '../../store/uiPrefs'
import type { Loop2D, LoopSegment, Tool, Vec2 } from '../../types'

type Measure = typeof import('../../lib/geometry/cornerGap')
const MEASURE = import.meta.glob<Measure>('../../lib/geometry/cornerGap.ts')
const PICK = import.meta.glob<typeof import('../../ui2/toolpath/cornerGapPick')>('../../ui2/toolpath/cornerGapPick.ts')
const VIEW = import.meta.glob<{ CornerGapOverlay: ComponentType }>('../../ui2/toolpath/cornerGap.tsx')

async function measure(): Promise<Measure> {
  const load = MEASURE['../../lib/geometry/cornerGap.ts']
  expect(load, 'a measure of inside corners and gaps exists').toBeDefined()
  return load!()
}
async function overlay(): Promise<ComponentType> {
  const load = VIEW['../../ui2/toolpath/cornerGap.tsx']
  expect(load, 'the view shows the corner and gap of what is picked').toBeDefined()
  return (await load!()).CornerGapOverlay
}

/** A rounded rectangle, counter-clockwise, as line and arc segments (r = 0: sharp corners). */
function roundedRect(id: string, type: Loop2D['type'], x0: number, y0: number, x1: number, y1: number, r: number): Loop2D {
  const segs: LoopSegment[] = []
  const arc = (to: Vec2, center: Vec2) => { if (r > 0) segs.push({ type: 'arc', to, center, radius: r, clockwise: false }) }
  const start = { x: x0 + r, y: y0 }
  segs.push({ type: 'line', to: { x: x1 - r, y: y0 } })
  arc({ x: x1, y: y0 + r }, { x: x1 - r, y: y0 + r })
  segs.push({ type: 'line', to: { x: x1, y: y1 - r } })
  arc({ x: x1 - r, y: y1 }, { x: x1 - r, y: y1 - r })
  segs.push({ type: 'line', to: { x: x0 + r, y: y1 } })
  arc({ x: x0, y: y1 - r }, { x: x0 + r, y: y1 - r })
  segs.push({ type: 'line', to: { x: x0, y: y0 + r } })
  arc(start, { x: x0 + r, y: y0 + r })
  const points = [start, ...segs.map(s => s.to)]
  return { id, type, closed: true, layerId: 'L', area: (x1 - x0) * (y1 - y0), points, segments: segs }
}

const plate = roundedRect('outline', 'contour', 0, 0, 100, 60, 0)
const pocket = roundedRect('pocket', 'hole', 10, 10, 50, 30, 3)
/** A 6 mm slot with full round ends (R3). */
const slot = roundedRect('slot', 'hole', 60, 10, 90, 16, 3)

const tool = (id: string, diameter: number, toolNumber: number): Tool => ({
  id, name: `${diameter} mm flat`, type: 'flat_end_mill', diameter, toolNumber, numberOfFlutes: 2,
  fluteLength: 15, shankDiameter: diameter, overallLength: 50, material: 'carbide', coating: 'none',
} as unknown as Tool)
const TOOLS = [tool('t8', 8, 1), tool('t6', 6, 2), tool('t5', 5, 3), tool('t3', 3, 4)]

describe('WO-3378 the measure, on known geometry', () => {
  it('a pocket with 3 mm inside corners: smallest corner 3.00, narrowest gap 20.00', async () => {
    const m = await measure()
    const r = m.cornerGapReport([pocket])
    expect(r.corner?.radius).toBeCloseTo(3, 2)
    expect(r.gap?.width).toBeCloseTo(20, 2)
  })

  it('a 6 mm slot: corner 3.00 and gap 6.00, within 0.01 mm', async () => {
    const m = await measure()
    const r = m.cornerGapReport([slot])
    expect(Math.abs(r.corner!.radius - 3)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(r.gap!.width - 6)).toBeLessThanOrEqual(0.01)
  })

  it('the plate with both: the slot sets the gap; the outline has no inside corner and the plate wall is not a gap', async () => {
    const m = await measure()
    const r = m.cornerGapReport([plate, pocket, slot])
    expect(Math.abs(r.corner!.radius - 3)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(r.gap!.width - 6)).toBeLessThanOrEqual(0.01)
    expect(r.gap!.loopIds).toEqual(['slot', 'slot'])
    expect(m.cornerGapReport([plate]).corner, 'a plain outline cut from outside has no inside corner').toBeUndefined()
  })

  it('a sharp-cornered pocket stored as points only: corner 0 (a round tool always leaves material)', async () => {
    const m = await measure()
    const sharp = roundedRect('sharp', 'hole', 0, 0, 30, 12, 0)
    const r = m.cornerGapReport([{ ...sharp, segments: undefined }])
    expect(r.corner?.radius).toBe(0)
    expect(Math.abs(r.gap!.width - 12)).toBeLessThanOrEqual(0.01)
  })

  it('the NEMA17 plate of the Full Suite sample (its holes stored as uneven points): each hole measures its labelled size within 0.01 mm', async () => {
    const m = await measure()
    const sample = JSON.parse(readFileSync('Example Projects/Full Suite.camproject', 'utf8')) as {
      geometry: { id: string; name: string; loops: Loop2D[] }[]
      setups: { operations: { name: string; params: { geometryId?: string; loopIds?: string[] } }[] }[]
    }
    const plateGeo = sample.geometry.find(g => g.name === 'Plate')!
    const opLoops = (name: string) => {
      const op = sample.setups.flatMap(s => s.operations).find(o => o.name === name)!
      return plateGeo.loops.filter(l => op.params.loopIds!.includes(l.id))
    }
    // the operations name the size they cut: a 22.4 mm boss, an 8 mm shaft, M3 clearance (3.6 mm)
    for (const [name, size] of [['Plate - 22.4mm boss relief', 22.4], ['Plate - 8mm shaft clearance', 8], ['Plate - four M3 clearance holes', 3.6]] as const) {
      const r = m.cornerGapReport(opLoops(name))
      expect(Math.abs(r.gap!.width - size), `${name}: across`).toBeLessThanOrEqual(0.01)
      expect(Math.abs(r.corner!.radius - size / 2), `${name}: round`).toBeLessThanOrEqual(0.01)
    }
    // the whole plate: the M3 holes set both; its square outline, cut from outside, sets neither
    const whole = m.cornerGapReport(plateGeo.loops)
    expect(Math.abs(whole.gap!.width - 3.6)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(whole.corner!.radius - 1.8)).toBeLessThanOrEqual(0.01)
    expect(m.cornerGapReport(opLoops('Plate - expose outside edge'))).toEqual({})
  })

  it('a tool fits when its radius is within the corner and its width within the gap', async () => {
    const m = await measure()
    const r = m.cornerGapReport([plate, pocket, slot])
    expect(TOOLS.map(t => m.toolFit(r, t.diameter))).toEqual([
      { clearsCorners: false, fitsGap: false },
      { clearsCorners: true, fitsGap: true },
      { clearsCorners: true, fitsGap: true },
      { clearsCorners: true, fitsGap: true },
    ])
  })
})

// ── the production surfaces ────────────────────────────────────────────────

function loadProject(withOperation: boolean) {
  act(() => {
    useCamStore.setState(s => ({
      toolLibrary: TOOLS,
      viewer: { ...s.viewer, selectedGeometryId: withOperation ? null : 'plate' },
      project: {
        ...s.project,
        geometry: [{ id: 'plate', name: 'Plate', type: 'curves_2d', loops: [plate, pocket, slot], layers2d: [] }] as never,
        setups: [{
          ...(s.project.setups[0] ?? {}), id: 'setup-1', name: 'Setup 1',
          operations: withOperation ? [{ id: 'op-1', name: 'Pocket 1', type: 'pocket', toolId: 't8', params: { geometryId: 'plate', loopIds: ['pocket'] } }] : [],
        }] as never,
        activeSetupId: 'setup-1',
        activeOperationId: withOperation ? 'op-1' : null,
      },
    }))
  })
}

beforeEach(() => {
  window.history.replaceState(null, '', '/?newui=1')
  Reflect.set(window, '__cncViewport', { partPointToScreen: (_g: string, p: { x: number; y: number }) => ({ x: p.x * 4, y: 400 - p.y * 4 }) })
})
afterEach(() => { cleanup(); Reflect.deleteProperty(window, '__cncViewport') })

describe('WO-3378 in the view', () => {
  it('keeps the two anchored feature measures and removes the permanent corner notice', async () => {
    const Overlay = await overlay()
    loadProject(false)
    render(<div data-testid="ui2-view"><Overlay /></div>)
    expect(screen.queryByTestId('ui2-corner-gap')).toBeNull()
    expect(screen.getByTestId('ui2-corner-gap-corner-tag').textContent).toContain('3.00')
    expect(screen.getByTestId('ui2-corner-gap-gap-tag').textContent).toContain('6.00')
    expect(screen.getByTestId('ui2-corner-gap-ring')).toBeTruthy()
    expect(screen.getByTestId('ui2-corner-gap-line')).toBeTruthy()
    for (const id of ['corner', 'gap']) expect(screen.getByTestId(`ui2-corner-gap-${id}-tag`).dataset.densityPriority).toBe('3')
    act(() => useUiPrefs.getState().setEditInView(false))
    expect(screen.queryByTestId('ui2-corner-gap-gap-tag')).toBeNull()
    expect(screen.queryByTestId('ui2-corner-gap-line')).toBeNull()
    act(() => useUiPrefs.getState().setEditInView(true))
  })

  it('the active operation measures its own loops and leaves the warning in properties', async () => {
    const Overlay = await overlay()
    loadProject(true)
    render(<div data-testid="ui2-view"><Overlay /></div>)
    expect(screen.getByTestId('ui2-corner-gap-gap-tag').textContent).toContain('20.00')
    expect(screen.queryByTestId('ui2-corner-gap-warning')).toBeNull()
    const { cornerToolNote } = await PICK['../../ui2/toolpath/cornerGapPick.ts']!()
    const op = useCamStore.getState().project.setups[0].operations[0]
    expect(cornerToolNote(useCamStore.getState().project, op, TOOLS[0])).toMatch(/leaves material in corners/)
  })
})

describe('WO-3378 at 3840 (G1 captures: the marks sat 1.5 times too far out)', () => {
  it('the marks divide the screen point once by the view\'s zoom (Auto 1.5), as the in-view handles do', async () => {
    const Overlay = await overlay()
    loadProject(false)
    const ring = () => Number(screen.getByTestId('ui2-corner-gap-ring').getAttribute('cx'))
    render(<div data-testid="ui2-view"><Overlay /></div>)
    const flat = ring()
    expect(flat).toBeGreaterThan(0)
    cleanup()
    Object.defineProperty(HTMLElement.prototype, 'currentCSSZoom', { configurable: true, get(this: HTMLElement) { return this.dataset.testid === 'ui2-view' ? 1.5 : 1 } })
    try {
      render(<div data-testid="ui2-view"><Overlay /></div>)
      expect(ring()).toBeCloseTo(flat / 1.5, 3)
    } finally { Reflect.deleteProperty(HTMLElement.prototype, 'currentCSSZoom') }
  })
})

describe('WO-3378 in the operation card tool list', () => {
  it('marks the tool that would leave material in the corners', async () => {
    const load = PICK['../../ui2/toolpath/cornerGapPick.ts']
    expect(load, 'the operation card can ask whether a tool fits the operation').toBeDefined()
    loadProject(true)
    const { cornerToolNote } = await load!()
    const op = useCamStore.getState().project.setups[0].operations[0]
    expect(cornerToolNote(useCamStore.getState().project, op, TOOLS[0])).toMatch(/leaves material in corners/)
    expect(cornerToolNote(useCamStore.getState().project, op, TOOLS[1])).toBe('')
  })
})
