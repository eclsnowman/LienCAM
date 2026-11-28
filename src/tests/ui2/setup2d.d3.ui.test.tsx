// @vitest-environment jsdom
//
// Design parts lane D3, the screens: Link part takes any part (a Design part links as its model
// item); Drop to floor, Lay on face and Settle act on a 2D part (they lay it flat on the stock's
// bottom or top) instead of refusing it; the part's Properties card says where it sits.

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
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { PartLinkCard } = await import('../../ui2/setup/objectCards')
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

const command = (id: string) => {
  const c = SETUP_COMMANDS.find(x => x.id === id)
  if (!c) throw new Error(id)
  return c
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

describe('2D parts in Setup screens (Design parts D3)', () => {
  it('Link part links a Design part with no body as its model item, laid flat', () => {
    useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(s => ({ ...s, partLinks: [] })) } }))
    select('cover-row')
    expect(command('setup.linkPart').availability({} as never)).toMatchObject({ ready: true })
    command('setup.linkPart').run({} as never)
    expect(links()).toMatchObject([{ partId: 'cover', partKind: 'model-item', pose: { rotation: { x: 0, y: 0, z: 0 } } }])
    expect(command('setup.linkPart').availability({} as never)).toMatchObject({ ready: false })
  })

  it('Settle, Lay on face and Drop to floor lay a drawing flat on the stock top or bottom', () => {
    select('gasket')
    for (const id of ['setup.place.settle', 'setup.place.layOnFace', 'setup.place.dropToFloor']) {
      expect(command(id).availability({} as never), id).toMatchObject({ ready: true })
    }
    command('setup.place.dropToFloor').run({} as never)
    const dropped = links().find(l => l.partId === 'gasket')
    expect(dropped?.zAnchor).toEqual({ at: 'stock-bottom' })
    expect(dropped?.pose.rotation).toEqual(zero)
    command('setup.place.settle').run({} as never)
    expect(links().find(l => l.partId === 'gasket')?.zAnchor).toEqual({ at: 'stock-top' })
  })

  it('the Properties card of a linked drawing says where it sits, and a height can be typed', () => {
    select('gasket')
    render(<PartLinkCard />)
    expect(screen.queryByTestId('link-card-pos-z')).toBeNull()
    const sits = screen.getByTestId('link-card-sits-at')
    fireEvent.click(sits.querySelector('[data-value="height"]') ?? screen.getByRole('radio', { name: 'Height' }))
    expect(links().find(l => l.partId === 'gasket')?.zAnchor).toEqual({ at: 'height', heightMm: 0 })
    expect(screen.getByTestId('link-card-height')).toBeTruthy()
  })

  it('the Placed section summary tells where the part sits, not only its flip (spec 6.4)', () => {
    select('gasket')
    render(<PartLinkCard />)
    const summary = screen.getByTestId('link-card-placed').querySelector('.kit-section-summary')?.textContent ?? ''
    // before: 'None' (the Flip value alone)
    expect(summary).toMatch(/^X -?[\d.]+ · Y -?[\d.]+ · (Top|Bottom|Z -?[\d.]+)$/)
  })

  it('a 3D part keeps its Z field and no Sits at', () => {
    useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry, row('bracket', 'stl', { stockId: 'plate' })] } }))
    select('bracket')
    render(<PartLinkCard />)
    expect(screen.queryByTestId('link-card-sits-at')).toBeNull()
  })
})
