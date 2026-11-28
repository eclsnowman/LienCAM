// @vitest-environment jsdom
//
// Workflow review ranks 46-77, the Setup batch:
//   C-18  a work zero at the stock centre was still called 'stock corner' in the tree and the card
//   A-16  Rotate had a handle only: the part's card now has a Turn box with -90 and +90
//   A-17  Drop to floor, Lay on face and Settle were on for a flat part that already lay there, and
//         did nothing; now they are off and say where the part lies
//   A-33  the Browser's Search opened without the cursor in its box
//   A-25  a layer's colour picker opened at the window's top-left corner, not at the layer's row
//   A-32  an import and the setup made around it took two Undos
//   B-21  the Setup view kept its old framing after the setup's part grew in Design

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { PartLinkCard, SetupObjectCard } = await import('../../ui2/setup/objectCards')
const { SetupsSection } = await import('../../ui2/setup/sections')
const { BrowserFrame, BrowserHeaderTools } = await import('../../ui2/browser/BrowserFrame')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { colourPicker } = await import('../../ui2/setup/layerCommands')
const { importIntoSetup } = await import('../../ui2/setup/setupWorkflow')
const { partLinksOf } = await import('../../lib/project/beds')
const { linkPartToSetup } = await import('../../store/slices/setup')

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
  ({ id, name: id, filename: `${id}.${format}`, format, loaded: true, position: { x: 4, y: 4, z: 2 }, rotation: { x: 90, y: 0, z: 0 },
    boundingBox: { min: zero, max: { x: 40, y: 30, z: 0 }, center: { x: 20, y: 15, z: 0 }, size: { x: 40, y: 30, z: 0 } }, ...extra }) as unknown as ImportedGeometry

function seed(): void {
  useCamStore.setState(st => ({ project: { ...st.project,
    stocks: [{ id: 'plate', name: 'Plate', mode: 'explicit', position: zero, bounds: { min: zero, max: { x: 100, y: 60, z: 18 }, size: { x: 100, y: 60, z: 18 } } } as never],
    geometry: [...st.project.geometry, row('gasket', 'dxf', { stockId: 'plate' }), row('bracket', 'stl', { stockId: 'plate', rotation: zero })],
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
const linkOf = (id: string) => links().find(l => l.partId === id)

beforeEach(() => {
  setDocumentStorage(new InMemoryDocumentStorage())
  resetDocumentHolder()
  state().newProject()
  seed()
})
afterEach(() => { cleanup(); browserFrame.setSearchOpen(false); vi.useRealTimers() })

describe('C-18: the work zero is named by where it is', () => {
  const bindAt = (cornerRow: number, cornerCol: number) => useCamStore.setState(st => ({ project: { ...st.project,
    setups: st.project.setups.map(s => ({ ...s, wcs: { ...s.wcs, cornerRow, cornerCol, cornerFace: 'top' as const,
      originBinding: { kind: 'stock_corner' as const, stockId: 'plate', cornerRow, cornerCol, cornerFace: 'top' as const } } })) } }))

  it('a zero at the stock centre reads "stock centre" in the tree and on the setup card', () => {
    bindAt(1, 1)
    render(<><SetupsSection /><SetupObjectCard setupId="setup-a" /></>)
    const text = document.body.textContent ?? ''
    // before: both said 'stock corner'
    expect(text).not.toMatch(/stock corner/)
    expect(text.match(/stock centre/g)?.length ?? 0).toBeGreaterThanOrEqual(2)
  })

  it('a zero on the middle of a side reads "stock side centre"; a corner stays "stock corner"', () => {
    bindAt(2, 1)
    const { unmount } = render(<SetupObjectCard setupId="setup-a" />)
    expect(document.body.textContent).toMatch(/stock side centre/)
    unmount()
    bindAt(2, 0)
    render(<SetupObjectCard setupId="setup-a" />)
    expect(document.body.textContent).toMatch(/stock corner/)
  })
})

describe('A-16: a part turns by a typed angle', () => {
  it('the part card has a Turn box with -90 and +90', () => {
    select('bracket')
    render(<PartLinkCard />)
    const plus = screen.queryByTestId('link-card-turn-plus')
    // before: Rotate was a handle only, no box and no buttons
    expect(plus, 'a +90 button').not.toBeNull()
    fireEvent.click(plus!.querySelector('button') ?? plus!)
    expect(linkOf('bracket')?.pose.rotation.z).toBe(90)
    const minus = screen.getByTestId('link-card-turn-minus')
    fireEvent.click(minus.querySelector('button') ?? minus)
    fireEvent.click(minus.querySelector('button') ?? minus)
    expect(linkOf('bracket')?.pose.rotation.z).toBe(-90)
    expect(screen.getByTestId('link-card-turn-z').querySelector('input')).not.toBeNull()
  })
})

describe('A-17: Drop to floor, Lay on face and Settle on a flat part that already lies there', () => {
  it('are off and say where the part lies, and the other anchor stays on', () => {
    select('gasket')
    command('setup.place.dropToFloor').run({} as never)
    expect(linkOf('gasket')?.zAnchor).toEqual({ at: 'stock-bottom' })
    const drop = command('setup.place.dropToFloor').availability({} as never)
    // before: ready, and a press did nothing and said nothing
    expect(drop).toMatchObject({ ready: false })
    expect(String((drop as { reason?: unknown }).reason)).toMatch(/reasonFlatOnStockBottom/)
    expect(command('setup.place.settle').availability({} as never)).toMatchObject({ ready: true })
    command('setup.place.settle').run({} as never)
    expect(command('setup.place.settle').availability({} as never)).toMatchObject({ ready: false })
    expect(command('setup.place.layOnFace').availability({} as never)).toMatchObject({ ready: false })
    expect(command('setup.place.dropToFloor').availability({} as never)).toMatchObject({ ready: true })
  })

  it('a 3D part keeps all three on', () => {
    select('bracket')
    for (const id of ['setup.place.settle', 'setup.place.layOnFace', 'setup.place.dropToFloor']) {
      expect(command(id).availability({} as never), id).toMatchObject({ ready: true })
    }
  })
})

describe('A-33: Search opens with the cursor in its box', () => {
  it('typing after the press goes into the search box', () => {
    render(<><BrowserHeaderTools /><BrowserFrame /></>)
    fireEvent.click(screen.getByTestId('browser-search-toggle'))
    const input = screen.getByTestId('browser-search').querySelector('input')
    expect(document.activeElement).toBe(input)
  })
})

describe('A-25: a layer colour picker opens at the layer row', () => {
  it('the picker input sits under the row it was asked from', () => {
    const anchor = document.createElement('div')
    anchor.getBoundingClientRect = () => ({ left: 210, top: 300, right: 400, bottom: 324, width: 190, height: 24, x: 210, y: 300, toJSON: () => ({}) })
    document.body.appendChild(anchor)
    const call = colourPicker.pick as (initial: string, onPick: (c: string) => void, at?: Element | null) => void
    call('#ff0000', () => {}, anchor)
    const input = document.querySelector<HTMLInputElement>('[data-testid="layer-colour-input"]')
    // before: no position, so the browser drew its picker at the window's top-left corner
    expect(input?.style.left).toBe('210px')
    expect(input?.style.top).toBe('324px')
    input?.remove(); anchor.remove()
  })
})

describe('A-32: an import and the setup made around it are one undo step', () => {
  it('one Undo takes the part and its setup away together', async () => {
    state().newProject()
    expect(state().project.setups).toHaveLength(0)
    await importIntoSetup(async () => { state().addGeometry(row('plate-dxf', 'dxf', { rotation: zero })) })
    expect(state().project.geometry.map(g => g.id)).toContain('plate-dxf')
    expect(state().project.setups.length).toBeGreaterThan(0)
    act(() => { state().undo() })
    // before: the first Undo took the setup and stock, the part stayed until a second Undo
    expect(state().project.geometry.map(g => g.id)).not.toContain('plate-dxf')
    expect(state().project.setups).toHaveLength(0)
  })
})

describe('B-21: the Setup view fits again when the setup grows', () => {
  it('a part that grew while in Design is fitted when Setup shows again', () => {
    vi.useFakeTimers()
    const fitAll = vi.fn()
    Reflect.set(window, '__cncViewport', { fitAll })
    if (!linkOf('bracket')) linkPartToSetup('setup-a', { partId: 'bracket', partKind: 'geometry' })
    act(() => { state().setWorkspace('cam'); useCamStore.setState(st => ({ viewer: { ...st.viewer, mode: 'setup' } })) })
    const Refit = (registration.windows ?? []).find(w => w.id === 'setup-refit')?.Component
    // before: nothing refitted the view
    expect(Refit, 'a refit host with the Setup windows').toBeDefined()
    render(Refit ? <Refit /> : <></>)
    act(() => { vi.advanceTimersByTime(500) })
    expect(fitAll).not.toHaveBeenCalled()
    act(() => { state().setWorkspace('part') })
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, geometry: st.project.geometry.map(g => g.id !== 'bracket' ? g : {
      ...g, boundingBox: { ...g.boundingBox!, max: { x: 40, y: 30, z: 40 }, size: { x: 40, y: 30, z: 40 } } }) } })) })
    act(() => { vi.advanceTimersByTime(500) })
    expect(fitAll).not.toHaveBeenCalled()
    act(() => { state().setWorkspace('cam') })
    act(() => { vi.advanceTimersByTime(500) })
    expect(fitAll).toHaveBeenCalledTimes(1)
    Reflect.deleteProperty(window, '__cncViewport')
  })
})
