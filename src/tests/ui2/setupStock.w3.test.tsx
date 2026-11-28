// @vitest-environment jsdom
// W3 (workflow plan decision 3, the owner 2026-10-31): a setup's stock is edited only in the setup card.
// Read through the Setup lane's one registration, the way the shell reads it:
//   1 The Stock group has one Stock button: no Auto stock / Fixed stock rows in its menu, and the
//     project-level Stocks list is gone from the browser.
//   2 The setup card's Stock section edits the stock: Auto (offsets) and Fixed (size, place, lock).
//   3 Auto <-> Fixed from the card: the setup gets a stock of that kind, its parts go with it, and the
//      stock it left is removed when no setup uses it.
//   4 The parts the setup links can be put in or taken out of its stock from the card.
//   5 A stock two setups share says "Shared with ..." in each card, so an edit there is not silent.
//   6 Picking a stock (tree row or the view) opens the setup card that owns it; the Part card and the
//     part's right-click no longer move parts between project stocks.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry, Setup } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { resolveMessage } = await import('../../notices')
const { useClampUi } = await import('../../components/workholding/ClampEditor')
const { addAutoStockRow, setPartStock } = await import('../../store/slices/setup')
const { workspaceRegistry } = await import('../../ui2/registry')
const { menuItems } = await import('../../ui2/context-menu/menuItems')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }

function geo(id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name: id[0].toUpperCase() + id.slice(1), filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true, ...pose,
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    ...extra,
  } as ImportedGeometry
}

/** Plate and Knob in Auto Stock 1. Setup A links both and cuts Auto Stock 1; with `shared`, Setup B
 *  (a flip) cuts the same stock. */
function job(shared = false): { stockId: string } {
  let stockId = ''
  act(() => {
    for (const id of ['plate', 'knob']) state().addGeometry(geo(id))
    stockId = addAutoStockRow(n => `Auto Stock ${n}`)
    setPartStock('plate', stockId); setPartStock('knob', stockId)
    const link = (id: string, partId: string) => ({ id, partId, partKind: 'geometry' as const, pose, turn: 'none' as const })
    const setup = (id: string, name: string, label: string) => ({
      id, name, wcs: { label, stockId }, stock: {}, operations: [], notes: '',
      partLinks: [link(`${id}-plate`, 'plate'), link(`${id}-knob`, 'knob')],
    }) as unknown as Setup
    const setups = shared ? [setup('sa', 'Setup A', 'G54'), setup('sb', 'Setup B', 'G55')] : [setup('sa', 'Setup A', 'G54')]
    useCamStore.setState(st => ({ project: { ...st.project, setups, activeSetupId: 'sa' } }))
  })
  return { stockId }
}

/** The Properties card the shell would show now. */
const shownCard = () => (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).find(c => c.matches(state()))
function renderShown() {
  const card = shownCard()
  expect(card?.kind).toBe('setup')
  const C = card!.Component
  return render(<C />)
}
const typeInto = (testId: string, value: string) => {
  const input = within(screen.getByTestId(testId)).getByRole('textbox')
  fireEvent.change(input, { target: { value } })
  fireEvent.blur(input)
}
const stockSection = () => screen.getByTestId('setup-card-stock')
const kindButton = (kind: 'auto' | 'fixed') => within(stockSection()).queryByTestId(`setup-stock-kind-${kind}`)

beforeEach(() => {
  act(() => {
    state().closeModal()
    state().newProject()
    state().setWorkspace('cam')
    useClampUi.getState().selectClamp(null)
  })
})
afterEach(() => { cleanup() })

describe('one Stock button (W3)', () => {
  it('the Stock group holds Stock and Link part, and its menu no longer makes project stock rows', () => {
    const group = (registration.ribbonGroups ?? []).find(g => g.id === 'setup-stock')!
    const ids = group.actions.map(a => a.commandId)
    expect(ids).toContain('setup.stock')
    expect(ids).not.toContain('setup.stock.auto')
    expect(ids).not.toContain('setup.stock.fixed')
    // Owner 2026-11-08 C1: expose the existing From part workflow in search.
    expect((registration.commands ?? []).map(c => c.id).filter(id => id.startsWith('setup.stock.'))).toEqual(['setup.stock.fromPart'])
  })

  it('the browser has no project-level Stocks list', () => {
    expect((registration.browserSections ?? []).map(s => s.id)).not.toContain('setup-stock')
  })

  it('Stock opens the active setup\'s card, which holds the stock', () => {
    job()
    act(() => { state().setSelectedGeometry('plate') })
    const stock = (registration.commands ?? []).find(c => c.id === 'setup.stock')!
    act(() => { void stock.run({} as Parameters<typeof stock.run>[0]) })
    expect(state().activeModal).not.toBe('edit-setup')
    renderShown()
    expect(kindButton('auto')?.getAttribute('aria-checked') ?? kindButton('auto')?.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('the setup card edits its stock (W3)', () => {
  it('Auto: the offsets write the setup\'s auto stock', () => {
    const { stockId } = job()
    renderShown()
    expect(kindButton('auto')).not.toBeNull()
    expect(kindButton('auto')!.querySelector('[data-icon="stock-auto"] svg')).not.toBeNull()
    expect(kindButton('fixed')!.querySelector('[data-icon="stock-fixed"] svg')).not.toBeNull()
    // P7-20: four equal side margins save as the one Sides margin, as before
    for (const side of ['left', 'right', 'front', 'back']) typeInto(`setup-stock-offset-${side}`, '7')
    typeInto('setup-stock-offset-top', '2')
    typeInto('setup-stock-offset-bottom', '1')
    const auto = state().project.sceneStock.autoStocks!.find(a => a.id === stockId)!
    expect([auto.autoOffsetXY, auto.autoOffsetZTop, auto.autoOffsetZBottom]).toEqual([7, 2, 1])
    expect(auto.autoOffsetSides).toBeUndefined()
  })

  it('Fixed: the setup gets a fixed block around its parts; the auto stock it left is removed', () => {
    const { stockId } = job()
    renderShown()
    expect(kindButton('fixed')).not.toBeNull()
    act(() => { fireEvent.click(kindButton('fixed')!) })
    const setup = state().project.setups.find(s => s.id === 'sa')!
    const fixed = state().project.sceneStock.fixedStocks.find(f => f.id === setup.wcs.stockId)
    expect(fixed).toBeDefined()
    expect(fixed!.width).toBeGreaterThan(0)
    expect(state().project.sceneStock.autoStocks ?? []).not.toContainEqual(expect.objectContaining({ id: stockId }))
    expect(state().project.geometry.filter(g => g.stockId === fixed!.id).map(g => g.id).sort()).toEqual(['knob', 'plate'])
    // and the fixed block is edited there too
    typeInto('setup-stock-size-x', '120')
    typeInto('setup-stock-position-z', '-5')
    act(() => { fireEvent.click(within(screen.getByTestId('setup-stock-lock')).getByRole('checkbox')) })
    const after = state().project.sceneStock.fixedStocks.find(f => f.id === fixed!.id)!
    expect([after.width, after.position.z, after.locked]).toEqual([120, -5, true])
    // and back to Auto
    act(() => { fireEvent.click(kindButton('auto')!) })
    const back = state().project.setups.find(s => s.id === 'sa')!.wcs.stockId
    expect(state().project.sceneStock.autoStocks!.some(a => a.id === back)).toBe(true)
    expect(state().project.sceneStock.fixedStocks.some(f => f.id === fixed!.id)).toBe(false)
  })

  it('a setup with no stock gets one from the card', () => {
    act(() => {
      state().addGeometry(geo('plate'))
      const setup = { id: 'sa', name: 'Setup A', wcs: { label: 'G54' }, stock: {}, operations: [], notes: '',
        partLinks: [{ id: 'l', partId: 'plate', partKind: 'geometry', pose, turn: 'none' }] } as unknown as Setup
      useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'sa' } }))
    })
    renderShown()
    expect(kindButton('auto')).not.toBeNull()
    act(() => { fireEvent.click(kindButton('auto')!) })
    const id = state().project.setups[0].wcs.stockId
    expect(state().project.sceneStock.autoStocks!.some(a => a.id === id)).toBe(true)
    expect(state().project.geometry.find(g => g.id === 'plate')!.stockId).toBe(id)
  })

  // Owner 11-05: one "Parts in stock" list, a trash can right of each part (it was a checkbox list
  // plus a separate Parts section). Repinned from the checkbox in-and-out test: a part goes back
  // into the stock from its own card's Stock choice now, so this list only takes parts out.
  it('one Parts in stock list: a row selects its part, its trash can takes it out of the stock', () => {
    job()
    renderShown()
    const card = screen.getByTestId('setup-card')
    // before: a Parts section repeated the list
    expect(within(card).queryByTestId('setup-card-parts')).toBeNull()
    const row = screen.getByTestId('setup-stock-part-knob')
    expect(row.querySelector('input[type="checkbox"]')).toBeNull()
    act(() => { fireEvent.click(row) })
    expect(state().viewer.selectedGeometryId).toBe('knob')
    const trash = screen.getByTestId('setup-stock-part-remove-knob')
    expect(trash.getAttribute('aria-label')).toBe('Take Knob out of this stock')
    act(() => { fireEvent.click(trash) })
    expect(state().project.geometry.find(g => g.id === 'knob')!.stockId).toBeUndefined()
    expect(screen.queryByTestId('setup-stock-part-knob')).toBeNull()
  })

  it('a shared stock says which other setups cut it', () => {
    job(true)
    renderShown()
    expect(within(stockSection()).queryByTestId('setup-stock-shared')?.textContent).toBe('Shared with Setup B')
    cleanup()
    act(() => { state().setActiveSetup('sb') })
    renderShown()
    expect(within(stockSection()).queryByTestId('setup-stock-shared')?.textContent).toBe('Shared with Setup A')
  })

  it('an unshared stock has no shared line', () => {
    job()
    renderShown()
    expect(within(stockSection()).queryByTestId('setup-stock-shared')).toBeNull()
  })
})

describe('no stock editing outside the setup card (W3)', () => {
  it('picking a stock opens the card of the setup that cuts it', () => {
    const { stockId } = job(true)
    act(() => { state().setActiveSetup('sb'); state().setSelectedStock(stockId) })
    const card = (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).find(c => c.matches(state()))!
    const C = card.Component
    render(<C />)
    expect(screen.queryByTestId('stock-card')).toBeNull()
    expect(screen.getByTestId('setup-card').textContent).toContain('Setup B')
    expect(kindButton('auto')).not.toBeNull()
  })

  it('the Part card has no Owning stock row and a part\'s right-click has no Move to stock', () => {
    job()
    act(() => { state().setSelectedGeometry('plate') })
    const part = (registration.propertiesCards ?? []).find(c => c.id === 'setup-part')!
    const C = part.Component
    render(<C />)
    expect(screen.queryByTestId('part-stock')).toBeNull()
    const items = menuItems(workspaceRegistry, { workspace: 'setup', target: { kind: 'part', partId: 'plate', partKind: 'geometry' } })
    expect(items.map(i => i.id)).not.toContain('part.moveToStock')
    expect(resolveMessage('ui2-setup.m3b8:secStock')).toBe('Stock')
  })
})

describe('audit round 1 (rule 11): nothing the stock rows did is lost (W3)', () => {
  it('Remove stock takes the setup\'s named stock away', () => {
    const { stockId } = job()
    renderShown()
    expect(within(stockSection()).queryByTestId('setup-stock-remove')).not.toBeNull()
    act(() => { fireEvent.click(within(stockSection()).getByTestId('setup-stock-remove')) })
    expect((state().project.sceneStock.autoStocks ?? []).some(a => a.id === stockId)).toBe(false)
    expect(state().project.setups[0].wcs.stockId).not.toBe(stockId)
  })

  it('a fixed stock a nest drives says its size follows the nest', () => {
    job()
    renderShown()
    act(() => { fireEvent.click(kindButton('fixed')!) })
    const fixedId = state().project.setups[0].wcs.stockId!
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, nests: [{ id: 'n1', name: 'Nest 1', boundStockId: fixedId } as never] } })) })
    expect(within(stockSection()).queryByTestId('setup-stock-nest-binding')?.textContent).toBe('Set by Nest 1')
    // no prose under the row (owner 11-18): the sentence is the readout's tooltip
    expect(within(stockSection()).queryByTestId('setup-stock-nest-binding')?.getAttribute('data-tooltip')).toBe('Width/Height are nest-driven by "Nest 1" and regenerate on re-pack.')
  })
})
