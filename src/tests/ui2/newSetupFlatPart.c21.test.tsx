// @vitest-environment jsdom
// Review C-21 (rank 28): a 2D part made in Design (New part, a rectangle and a circle, Done) made
// an empty setup: New setup said "No stock bounds available", and New setup from this part gave a
// sizeless stock and no geometry to cut. Two causes, both pinned here:
//   1 New part never asked Done to write the drawing to the part's 2D row (a part opened in the
//     editor does), so the part had no row at all;
//   2 New setup from this part joined only imported rows to its stock, never a flat part's row.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry } from '../../types'
import type { MenuTarget } from '../../ui2/registry/types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
const watched = vi.hoisted(() => [] as string[])
vi.mock('../../store/slices/partEditor', async (actual) => {
  const real = await actual<typeof import('../../store/slices/partEditor')>()
  return typedMock<typeof import('../../store/slices/partEditor')>({
    ...real, watchPartForWriteBack: (id: string) => { watched.push(id); real.watchPartForWriteBack(id) },
  })
})

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { createDefaultRegistry } = await import('../../ui2/registry/default')
await import('../../ui2/registry')
const { newPart } = await import('../../ui2/model/newPart')
const { wcsBoundStockId } = await import('../../lib/post/workOffsets')
const { stockWorldBounds } = await import('../../store/stockAssignment')
const { stockMembersOf } = await import('../../ui2/setup/stockMembers')
const { geometryChoices } = await import('../../store/slices/toolpaths')
const { registration } = await import('../../ui2/setup/registration')

const state = () => useCamStore.getState()
const registry = createDefaultRegistry()

beforeEach(() => {
  act(() => { mem.clear(); state().newProject(); state().setWorkspace('cam') })
  watched.length = 0
})
afterEach(() => { cleanup() })

/** What Done writes for a part drawn in Design: its 2D row, owned by the part (partEditor's
 *  writePartSketchesToRow), here a 40 x 20 rectangle. */
function flatPartRow(partId: string): ImportedGeometry {
  const pts = [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 }, { x: 0, y: 20 }]
  return {
    id: 'row-1', name: 'Part 1', filename: '', type: 'curves_2d', format: 'sketch', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 0 }, size: { x: 40, y: 20, z: 0 }, center: { x: 20, y: 10, z: 0 } },
    layers2d: [{ id: 'L', name: 'Sketch', visible: true, sourceType: 'sketch' }],
    loops: [{ id: 'row-1:0', layerId: 'L', closed: true, points: pts }],
    partItemId: partId,
  } as unknown as ImportedGeometry
}

describe('C-21: a flat part made in Design can be machined from New setup', () => {
  it('New part asks Done to write the drawing to the part (as opening a part does)', () => {
    let id = ''
    act(() => { id = newPart() })
    expect(watched).toEqual([id])
  })

  it('New setup from this part wraps its stock around the part\'s 2D row, and Contour can pick it', () => {
    let partId = ''
    act(() => { partId = state().addModelItem() })
    act(() => { state().setWorkspace('cam') })
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, flatPartRow(partId)] } })) })
    const target: MenuTarget = { kind: 'part', partId, partKind: 'model-item' }
    const cmd = registry.objectMenu(target, 'setup').find(c => c.id === 'part.newSetupFromThis')
    expect(cmd, 'New setup from this part is offered').toBeDefined()
    act(() => { cmd!.run({ workspace: 'setup', target }) })
    const setup = state().project.setups.at(-1)!
    const stock = (state().project.stocks ?? []).find(st => st.id === wcsBoundStockId(setup.wcs))!
    expect(stock.mode).toBe('derived')
    expect(state().project.geometry.find(g => g.id === 'row-1')?.stockId).toBe(stock.id)
    const box = stockWorldBounds(stock)
    expect(box.max.x - box.min.x).toBeGreaterThanOrEqual(40)
    expect(box.max.y - box.min.y).toBeGreaterThanOrEqual(20)
    expect(stockMembersOf(state().project, stock.id).map(g => g.id)).toEqual(['row-1'])
    expect(geometryChoices('contour', {}).map(c => c.name)).toContain('Part 1')
  })

  it('the setup tree shows the part once: its link row, "in this stock" (Architect follow-up)', () => {
    let partId = ''
    act(() => { partId = state().addModelItem() })
    act(() => { state().setWorkspace('cam') })
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, geometry: [...s.project.geometry, flatPartRow(partId)] } })) })
    const target: MenuTarget = { kind: 'part', partId, partKind: 'model-item' }
    act(() => { registry.objectMenu(target, 'setup').find(c => c.id === 'part.newSetupFromThis')!.run({ workspace: 'setup', target }) })
    const setup = state().project.setups.at(-1)!
    const Setups = (registration.browserSections ?? []).find(x => x.id === 'setup-setups')!.Component
    render(<Setups />)
    expect(screen.queryByTestId(`browser-row-stock-member:${setup.id}:row-1`), 'the profile row is not a second row under the stock').toBeNull()
    const link = screen.getAllByTestId(new RegExp(`^browser-row-part-link:${setup.id}:`))
    expect(link).toHaveLength(1)
    expect(link[0].textContent).toContain('in this stock')
  })
})
