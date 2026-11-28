// @vitest-environment jsdom
//
// The owner 11-02, "a part is a part": the view toolbar gives a 2D part the same row a 3D part gets
// (Move, Rotate, Drop to floor, Lay on face, Settle, Projection plane), and the Setup ribbon draws
// the Place tools and Import part as full-size buttons. On a 2D part Drop / Lay / Settle lay it flat
// on the stock (the ribbon's commands); Projection plane, which slices a 3D part, is greyed with why.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

// jsdom's localStorage is broken under vitest's node launch flags (same shim as the B10 test).
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { useCamStore } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { ViewToolbar } = await import('../../ui2/view/ViewToolbar')
const { partLinksOf } = await import('../../lib/project/beds')

import type { ImportedGeometry, Setup } from '../../types'

const state = () => useCamStore.getState()
const zero = { x: 0, y: 0, z: 0 }

function plainSetup(id: string): Setup {
  return {
    id, name: id,
    wcs: {
      id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, fixtureOffsetOwner: 'setup',
      origin: { x: 0, y: 0, z: 18 }, stockId: 'plate',
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: { type: 'rectangular', width: 100, height: 60, depth: 18, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'plywood' },
    operations: [], notes: '',
  } as unknown as Setup
}

const row = (id: string, format: string, extra: Partial<ImportedGeometry> = {}) =>
  ({ id, name: id, format, position: { x: 4, y: 4, z: 2 }, rotation: { x: 90, y: 0, z: 0 },
    boundingBox: { min: zero, max: { x: 40, y: 30, z: 0 }, center: { x: 20, y: 15, z: 0 }, size: { x: 40, y: 30, z: 0 } }, ...extra }) as unknown as ImportedGeometry

function seed(): void {
  // C-22 repin: a setup saves the parts it holds when it is made, so the parts and the stock come
  // first (the setup was made empty before, and read its parts from the stock later)
  useCamStore.setState(st => ({ project: { ...st.project,
    stocks: [{ id: 'plate', name: 'Plate', mode: 'explicit', position: zero, bounds: { size: { x: 100, y: 60, z: 18 } } } as never],
    geometry: [...st.project.geometry, row('gasket', 'dxf', { stockId: 'plate' }), row('cover-row', 'model', { modelItemId: 'cover' })],
    modelItems: [{ id: 'cover', name: 'Cover' }] as never,
  } }))
  state().addSetup(plainSetup('setup-a'))
  useCamStore.setState(st => ({ project: { ...st.project, activeSetupId: 'setup-a' } }))
}

const select = (id: string) => useCamStore.setState(st => ({ viewer: { ...st.viewer, selectedGeometryId: id } }))
const links = () => partLinksOf(state().project, state().project.setups[0])

beforeEach(() => {
  setDocumentStorage(new InMemoryDocumentStorage())
  resetDocumentHolder()
  state().newProject()
  seed()
})
afterEach(() => cleanup())

describe('every part gets the same placement row (the owner 11-02)', () => {
  const ROW = ['part-move', 'part-rotate', 'part-drop', 'part-lay', 'part-settle']
  const shown = () => ROW.filter(id => screen.queryByTestId(`ui2-vtool-${id}`) !== null)

  it('a 2D part gets Move, Rotate, Drop, Lay and Settle, the same as a 3D part', () => {
    select('cover-row')
    const { unmount } = render(<ViewToolbar />)
    const solidRow = shown()
    unmount()
    select('gasket')
    render(<ViewToolbar />)
    expect(shown()).toEqual(ROW)
    expect(shown()).toEqual(solidRow)
  })

  it('Drop on a 2D part lays it flat on the stock bottom; Settle sits it on the top', () => {
    select('gasket')
    render(<ViewToolbar />)
    fireEvent.click(screen.getByTestId('ui2-vtool-part-drop'))
    const dropped = links().find(l => l.partId === 'gasket')
    expect(dropped?.zAnchor).toEqual({ at: 'stock-bottom' })
    expect(dropped?.pose.rotation).toEqual(zero)
    fireEvent.click(screen.getByTestId('ui2-vtool-part-settle'))
    expect(links().find(l => l.partId === 'gasket')?.zAnchor).toEqual({ at: 'stock-top' })
  })

  it('the Setup ribbon draws Place and Import part as full-size buttons', async () => {
    const { registration } = await import('../../ui2/setup/registration')
    const group = (id: string) => (registration.ribbonGroups ?? []).find(g => g.id === id)
    expect(group('setup-place')?.actions.map(a => [a.commandId, a.form])).toEqual([
      ['setup.place.move', 'big'], ['setup.place.rotate', 'big'], ['setup.place.dropToFloor', 'big'],
      ['setup.place.layOnFace', 'big'], ['setup.place.settle', 'big'],
    ])
    expect(group('setup-stock')?.actions.find(a => a.commandId === 'setup.import')?.form).toBe('big')
  })
})
