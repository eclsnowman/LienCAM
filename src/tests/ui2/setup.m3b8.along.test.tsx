// @vitest-environment jsdom
// M3 B8: a hold-down's "Along edge" is the percent along the clamp's own edge of the outline, as
// plan-clamps.png draws it (two toe clamps on each long edge of a 320 x 220 sheet, at 25 % and 75 %),
// not the percent of the whole outline. The stored fraction stays a fraction of the whole outline.
//   1 edgeSpotAtFraction / fractionAlongEdge: the edge a fraction is on and the way back, round trip.
//   2 The hold-down card and the Project tree read 25 % and 75 % for the four clamps.
//   3 Typing 50 % moves the clamp to the middle of the same edge, not to the middle of the outline.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { PhysicalStock, Project, Setup, WorkholdingInstance } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { useClampUi } = await import('../../components/workholding/ClampEditor')
const clamps = await import('../../lib/workholding/clamps')
const { buildBedTree } = await import('../../ui2/setup/bedTree')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const ZERO = { x: 0, y: 0, z: 0 }
const sheet = { id: 'sheet', name: 'Sheet', mode: 'explicit', position: ZERO, bounds: { min: ZERO, max: { x: 320, y: 220, z: 6 }, size: { x: 320, y: 220, z: 6 }, center: { x: 160, y: 110, z: 3 } } } as PhysicalStock
// outline: front edge 0..320, right 320..540, back 540..860, left 860..1080 (mm from the front-left corner)
const OUTLINE = 1080
const PLAN = [['t1', 80], ['t2', 240], ['t3', 620], ['t4', 780]] as const

const clamp = (id: string, atMm: number): WorkholdingInstance => ({
  id, definitionId: 'toe', definitionRevision: 1, setupScope: { kind: 'setups', setupIds: ['sc'] }, worldPose: pose, jointValuesMm: {},
  placement: { kind: 'boundary', target: { kind: 'stock', id: 'sheet', loopId: 'outline' }, fraction: atMm / OUTLINE, normalOffsetMm: 6, yawOffsetDeg: 0, lastResolvedWorldPose: pose },
})

function sheetJob(): void {
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        stocks: [sheet],
        beds: [{ id: 'b2', name: 'Bed 2', setupIds: ['sc'], tableItemIds: [] }],
        setups: [{ id: 'sc', name: 'Setup C · Sheet 1', wcs: { label: 'G54', stockId: 'sheet' }, stock: {}, operations: [], notes: '', partLinks: [] } as unknown as Setup],
        activeSetupId: 'sc',
        workholding: {
          definitions: [{ id: 'toe', revision: 1, name: 'Toe clamp', kind: 'clamp', components: [] }],
          instances: PLAN.map(([id, at]) => clamp(id, at)),
        },
      } as Project,
    }))
  })
}

const boundary = () => clamps.resolveClampBoundary(state().project, { kind: 'stock', id: 'sheet', loopId: 'outline' })!
const fractionOf = (id: string) => {
  const p = state().project.workholding!.instances.find(i => i.id === id)!.placement
  return p?.kind === 'boundary' ? p.fraction : NaN
}
const card = () => {
  const C = (registration.propertiesCards ?? []).find(c => c.kind === 'hold-down')!.Component
  render(<C />)
  return screen.getByTestId('holddown-card')
}
const along = (el: HTMLElement) => within(el).getByTestId('holddown-card-along').querySelector('input') as HTMLInputElement

beforeEach(() => {
  act(() => {
    state().newProject()
    state().setWorkspace('cam')
    useClampUi.getState().selectClamp(null)
  })
  sheetJob()
})
afterEach(() => { cleanup() })

describe('Along edge: the percent along the clamp\'s own edge (plan-clamps.png)', () => {
  it('finds the edge a fraction is on, and comes back to the same fraction', () => {
    expect(typeof clamps.edgeSpotAtFraction).toBe('function')
    expect(typeof clamps.fractionAlongEdge).toBe('function')
    const b = boundary()
    expect(clamps.edgeSpotAtFraction(b, 80 / OUTLINE)).toMatchObject({ index: 0, along: 0.25 })
    expect(clamps.edgeSpotAtFraction(b, 620 / OUTLINE).index).toBe(2)
    expect(clamps.edgeSpotAtFraction(b, 620 / OUTLINE).along).toBeCloseTo(0.25, 9)
    expect(clamps.edgeSpotAtFraction(b, 970 / OUTLINE).index).toBe(3)
    expect(clamps.edgeSpotAtFraction(b, 970 / OUTLINE).along).toBeCloseTo(0.5, 9)
    for (const f of [0.01, 0.2, 0.33, 0.5, 0.61, 0.9, 0.99]) {
      const spot = clamps.edgeSpotAtFraction(b, f)
      expect(clamps.fractionAlongEdge(b, f, spot.along)).toBeCloseTo(f, 9)
      expect(clamps.edgeSpotAtFraction(b, clamps.fractionAlongEdge(b, f, 0.5)).index).toBe(spot.index)
    }
    // the far end of the last edge stays on that edge (it does not wrap to the front edge)
    expect(clamps.edgeSpotAtFraction(b, clamps.fractionAlongEdge(b, 0.95, 1)).index).toBe(3)
  })

  it('the card and the tree read 25 % and 75 % for the clamps on each long edge', () => {
    const rows = buildBedTree(state().project)[0].setups[0].holdDowns
    expect(rows.map(r => [r.instance.id, r.alongPercent])).toEqual([['t1', 25], ['t2', 75], ['t3', 25], ['t4', 75]])
    for (const [id, , want] of [['t1', 0, '25'], ['t2', 0, '75'], ['t3', 0, '25'], ['t4', 0, '75']] as const) {
      act(() => { useClampUi.getState().selectClamp(id) })
      const el = card()
      expect(along(el).value).toMatch(new RegExp(`^${want}\\b`))
      expect(within(el).getByTestId('holddown-card-placed').textContent).toContain(`${want} %`)
      cleanup()
    }
  })

  it('typing 50 % moves the clamp to the middle of its own edge', () => {
    act(() => { useClampUi.getState().selectClamp('t3') })
    const input = along(card())
    act(() => {
      fireEvent.focus(input)
      fireEvent.change(input, { target: { value: '50' } })
      fireEvent.keyDown(input, { key: 'Enter' })
    })
    // the back edge runs 540..860 mm: its middle is 700 mm along the outline
    expect(fractionOf('t3') * OUTLINE).toBeCloseTo(700, 6)
    expect(clamps.edgeSpotAtFraction(boundary(), fractionOf('t3')).index).toBe(2)
    expect(along(screen.getByTestId('holddown-card')).value).toMatch(/^50\b/)
  })
})
