// Owner 2026-11-08: "Each bed gets its own collapsible area in the tree." Parts are nested, not a registered peer section.
// @vitest-environment jsdom
// WO-3294 fix round 3 (owner rule: the screen matches the approved M1 Setup picture). Read only through
// the lane's one registration, the way the shell reads it:
//   1 Ribbon groups in the picture's order (Setup, Stock, Workholding, Import), big icon tiles, the
//     Import group's stacked rows, Workholding's extra tools behind the caption's ▾ menu.
//   2 The Browser card is titled Setups on the Setup tab, with Search and New setup in its header.
//   3 The Work origin card is docked in Properties in its own card frame: setup pill, Cancel and OK.
//   4 Setup chips in the status strip; a click makes a setup the active one.
//   5 The Setups tree holds each setup's stock (with its size) and Work origin; the Stock section lists
//     only stock no setup machines; part sizes live in hover details; the Work origin row is lit while edited.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { PartsSection } = await import('../../ui2/setup/sections')
// the registry first: it collects the lane's registration, which in turn reads the registry
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { browserFrame } = await import('../../ui2/browser/frameState')
const { resolveMessage } = await import('../../notices')
const { addFixedStockRow } = await import('../../store/slices/setup')
const { connectAppUnitPrefs } = await import('../../lib/units/format/appPrefs')
connectAppUnitPrefs()

function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
  } as ImportedGeometry
}
const state = () => useCamStore.getState()
type Action = { readonly id: string; readonly form?: string }
const group = (id: string) => (registration.ribbonGroups ?? []).find(g => g.id === id)
const forms = (id: string) => Object.fromEntries((group(id)?.actions ?? []).map((a: Action) => [a.id, a.form ?? 'text']))
const section = (id: string) => (registration.browserSections ?? []).find(s => s.id === id)
/** The card the shell draws for the current state: the first match in order. */
const shownCard = () => (registration.propertiesCards ?? []).slice().sort((a, b) => a.order - b.order).find(c => c.matches(state()))
const setupHost = () => (registration.windows ?? []).find(w => w.replaces === 'setup')

/** The Setup host window and whichever Properties card the shell would draw now. */
function SetupScreen() {
  const Host = setupHost()?.Component
  const card = useCamStore(s => (registration.propertiesCards ?? []).slice().sort((a, b) => a.order - b.order).find(c => c.matches(s)))
  const Card = card?.Component
  return <>{Host && <Host />}{Card && <Card />}</>
}

/** Creates a setup through whatever Setup surface the registration offers (the save button). */
function createSetup(): string {
  act(() => { state().openModal('new-setup') })
  render(<SetupScreen />)
  fireEvent.click(screen.getByRole('button', { name: /^(ok|create setup)$/i }))
  cleanup()
  return state().project.activeSetupId ?? ''
}

beforeEach(() => {
  act(() => {
    browserFrame.reset()
    state().newProject()
    state().setDisplayUnits('mm')
    state().closeModal()
    state().setWorkspace('cam')
    state().addGeometry(geo('bracket'))
  })
})
afterEach(() => { cleanup(); state().setDisplayUnits('mm') })

describe('ribbon groups as in the plan page (M3 B8, plan-bed.png; it supersedes the M1 Setup band)', () => {
  it('orders Bed, Setup, Place, Stock, Workholding and draws big icon tiles', () => {
    expect((registration.ribbonGroups ?? []).filter(g => g.mode === undefined).map(g => g.id))
      .toEqual(['setup-bed', 'setup-setup', 'setup-place', 'setup-stock', 'setup-workholding'])
    expect(forms('setup-bed')).toEqual({ newBed: 'big', machineKit: 'small', tableGrid: 'small', enterNest: 'small' })
    expect(forms('setup-setup')).toEqual({
      newSetup: 'big', workOrigin: 'big', flipSide: 'big',
    })
    // The owner 11-02: placing parts is everyday work, so Place is its own full-size group
    expect(forms('setup-place')).toEqual({
      'place.move': 'big', 'place.rotate': 'big', 'place.dropToFloor': 'big', 'place.layOnFace': 'big', 'place.settle': 'big',
    })
    expect(forms('setup-stock')).toEqual({
      // W3: one Stock button; Auto and Fixed are picked in the setup card
      // Owner 2026-11-08 C1: search indexes the ribbon menu as well as its visible tiles.
      stock: 'big', 'stock.fromPart': 'menu', linkPart: 'big', import: 'big', importSolid: 'menu', importFlat: 'menu',
    })
  })

  it('stacks Seat stock, Place another and Mark as holding beside the big Vise, Clamps and Fixture tiles', () => {
    expect(forms('setup-workholding')).toEqual({
      'workholding.vise': 'big', 'workholding.clamp': 'big', 'workholding.fixture': 'big',
      'workholding.seat': 'small', 'workholding.placeAnother': 'small', 'workholding.mark': 'small',
      // WO-3469 (owner 11-06 card: multiple vises available): the Starter vises menu entry
      'workholding.starters': 'menu',
    })
  })
})

describe('Browser card header', () => {
  // M3 B1: the plan page titles the card Project (it holds beds, not only setups)
  it('is titled Project on the Setup tab and holds Search and New setup', () => {
    const header = (registration.browserSections ?? []).find(s => (s as { placement?: string }).placement === 'header'
      && (s.workspace === 'setup' || (Array.isArray(s.workspace) && s.workspace.includes('setup'))))
    expect(header).toBeDefined()
    expect(resolveMessage(header!.titleKey)).toBe('Project')
    act(() => { state().setWorkspace('cam') })
    const Tools = header!.Component
    render(<Tools />)
    expect(screen.getByTestId('browser-search-toggle')).toBeTruthy()
    fireEvent.click(screen.getByTestId('browser-add-setup'))
    expect(state().activeModal).toBe('new-setup')
  })
})

describe('Work origin card docked in Properties', () => {
  it('replaces the centred Setup window: its own card frame with the setup pill, Cancel and OK', () => {
    act(() => { state().openModal('new-setup') })
    const card = shownCard()
    expect(card?.kind).toBe('work-origin')
    expect((card as { frame?: string } | undefined)?.frame).toBe('own')
    render(<SetupScreen />)
    expect(screen.getByTestId('setup-pill').textContent).toBe('Setup 1')
    expect(screen.getAllByRole('button', { name: /^cancel$/i }).length).toBeGreaterThan(0)
    const before = state().project.setups.length
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    expect(state().project.setups.length).toBe(before + 1)
  })
})

describe('setup chips in the status strip', () => {
  it('draws one chip per setup and a click makes it the active setup', () => {
    const first = createSetup()
    const second = createSetup()
    const chips = (registration.stripItems ?? []).find(i => i.id === 'setup-chips')
    expect(chips).toBeDefined()
    const Chips = chips!.Component
    render(<Chips />)
    expect(screen.getByTestId(`setup-chip-${first}`)).toBeTruthy()
    fireEvent.click(screen.getByTestId(`setup-chip-${first}`))
    expect(state().project.activeSetupId).toBe(first)
    expect(screen.getByTestId(`setup-chip-${first}`).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId(`setup-chip-${second}`).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('Setups tree rows', () => {
  it.each(['mm', 'inch'] as const)('keeps large decimal sizes in %s hover details and selected-part Properties', unit => {
    const scale = unit === 'inch' ? 25.4 : 1
    const size = { x: 750.125 * scale, y: 720.25 * scale, z: 115.375 * scale }
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.map(g => ({
        ...g, boundingBox: { ...g.boundingBox, size, max: size },
      })) } }))
      state().setDisplayUnits(unit)
    })
    const expected = `750.125 x 720.25 x 115.375 ${unit === 'inch' ? 'in' : 'mm'}`
    for (const linked of [false, true]) {
      if (linked) createSetup()
      render(<><PartsSection /><SetupScreen /></>)
      const part = screen.getByTestId('browser-row-part:bracket')
      expect(part.querySelector('.kit-browserrow-meta')).toBeNull()
      expect(part.closest('[data-tooltip]')?.getAttribute('data-tooltip')).toBe(expected)
      fireEvent.click(part)
      expect(screen.getByTestId(linked ? 'link-card-size' : 'part-size').textContent?.trim()).toBe(expected)
      cleanup()
    }
  })

  // Owner 2026-11-09: keep part sizes off the row; use hover details and Properties.
  it('shows part sizes in hover details, and a setup-bound stock under its setup with its size', () => {
    act(() => { addFixedStockRow(n => `Fixed stock ${n}`) })
    const Parts = PartsSection
    render(<Parts />)
    const part = screen.getByTestId('browser-row-part:bracket')
    expect(part.querySelector('.kit-browserrow-meta')).toBeNull()
    expect(part.textContent).not.toContain('40')
    expect(part.closest('[data-tooltip]')?.getAttribute('data-tooltip')).toBe('40 x 20 x 10 mm')
    cleanup()
    const setupId = createSetup()
    const stockId = state().project.setups.find(s => s.id === setupId)!.wcs.stockId
    expect(stockId).toBeTruthy()
    const Setups = section('setup-setups')!.Component
    // W3: the project-level Stocks group is gone; the setup's own stock row stays
    render(<Setups />)
    expect(screen.getByTestId(`browser-row-setup-stock:${setupId}`).textContent).toMatch(/\d+ × \d+ × \d+/)
  })

  it('lights the Work origin row of the setup the card edits', () => {
    const setupId = createSetup()
    const Setups = section('setup-setups')!.Component
    act(() => { state().openEditSetup(setupId) })
    render(<Setups />)
    expect(screen.getByTestId(`browser-row-setup-origin:${setupId}`).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByTestId(`browser-row-setup:${setupId}`).getAttribute('aria-selected')).not.toBe('true')
  })
})
