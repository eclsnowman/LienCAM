// @vitest-environment jsdom
// Owner 11-05: "If I want to make a new setup in the new UI it defaults to WCS on a stock corner, but I
// have no stock because you disable being able to set up a stock until a setup. Seems like a
// chicken-or-the-egg problem." and "New setup asks: fixed, from part with a way to select that part,
// or autostock (which would start blank if there is no part to define it). And you can always create
// a stock, place a work holding, etc."
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const wf = await import('../../ui2/setup/setupWorkflow')
const card = await import('../../ui2/setup/cardStock')
const { wcsBoundStockId } = await import('../../lib/post/workOffsets')
const { stockWorldBounds } = await import('../../store/stockAssignment')
const { PartLinkCard } = await import('../../ui2/setup/objectCards')
const { existingStocksOf } = await import('../../ui2/setup/NewSetupStockChoice')
const { NEW_STOCK } = await import('../../ui2/setup/importWhere')
const { partLinksOf } = await import('../../lib/project/beds')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
const { act } = await import('@testing-library/react')

const state = () => useCamStore.getState()
const project = () => state().project
const stock = (id: string) => (project().stocks ?? []).find(s => s.id === id)
const solid = (id: string): ImportedGeometry => ({
  id, name: id, filename: `${id}.step`, type: 'mesh', format: 'step', loaded: true,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 40, z: 20 }, size: { x: 60, y: 40, z: 20 }, center: { x: 30, y: 20, z: 10 } },
} as unknown as ImportedGeometry)

beforeEach(() => { card.discardCardStock(); state().newProject() })
afterEach(() => cleanup())

describe('Stock with no setup yet', () => {
  it('is ready, and makes Setup A on a new fixed block, its origin on the block\'s corner', async () => {
    const cmd = SETUP_COMMANDS.find(c => c.id === 'setup.stock')!
    expect(cmd.availability({} as never).ready).toBe(true)
    expect(project().setups).toHaveLength(0)
    await cmd.run({ workspace: 'setup' })
    expect(project().setups).toHaveLength(1)
    const setup = project().setups[0]
    const id = wcsBoundStockId(setup.wcs)!
    expect(stock(id)?.mode).toBe('explicit')
    const box = stockWorldBounds(stock(id)!)
    expect(setup.wcs.origin).toEqual({ x: box.min.x, y: box.min.y, z: box.max.z })
    expect(project().activeSetupId).toBe(setup.id)
  })

  it('with a setup, opens that setup\'s stock and makes nothing', async () => {
    wf.newSetupWithStock('auto')
    const before = project().setups.length
    await SETUP_COMMANDS.find(c => c.id === 'setup.stock')!.run({ workspace: 'setup' })
    expect(project().setups).toHaveLength(before)
  })
})

describe('New setup > Stock: Fixed, Part, Auto', () => {
  it('a second fixed block lands 10 mm clear of the first, never on top of it', () => {
    const setupId = wf.newSetupWithStock('fixed')!
    const a = wcsBoundStockId(project().setups.find(s => s.id === setupId)!.wcs)!
    const b = card.makeCardStock('fixed')!
    const boxA = stockWorldBounds(stock(a)!), boxB = stockWorldBounds(stock(b)!)
    expect(boxB.min.x).toBeCloseTo(boxA.max.x + wf.IMPORT_GAP_MM, 6)
  })

  it('Auto starts empty: no part is in it', () => {
    const id = card.makeCardStock('auto')!
    expect(stock(id)?.mode).toBe('derived')
    expect(project().geometry.filter(g => g.stockId === id)).toHaveLength(0)
  })

  it('Part wraps the part picked', () => {
    state().addGeometry(solid('p'))
    const id = card.makeCardStock('part', { partId: 'p', partKind: 'geometry' })!
    expect(project().geometry.find(g => g.id === 'p')!.stockId).toBe(id)
  })

  it('a stock the card made and dropped is removed (another choice, or Cancel); one a setup cuts stays', () => {
    const first = card.makeCardStock('fixed')!
    const second = card.makeCardStock('auto')!
    expect(stock(first)).toBeUndefined()
    card.discardCardStock()
    expect(stock(second)).toBeUndefined()
    const kept = card.makeCardStock('fixed')!
    const setupId = wf.newSetupWithStock('auto')!
    const wcs = project().setups.find(s => s.id === setupId)!.wcs
    state().updateSetup(setupId, { wcs: { ...wcs, stockId: kept, originBinding: { ...wcs.originBinding!, stockId: kept } as typeof wcs.originBinding } })
    expect(wcsBoundStockId(project().setups.find(s => s.id === setupId)!.wcs)).toBe(kept)
    card.discardCardStock()
    expect(stock(kept)).toBeDefined()
  })
})

describe('The part card switches its Auto stock to Fixed', () => {
  it('the part keeps its X/Y/Z; the block takes the auto stock\'s box and the setup cuts it', () => {
    state().addGeometry({ ...solid('p'), position: { x: 25, y: 15, z: 0 } } as ImportedGeometry)
    const setupId = wf.newSetupAroundParts([{ partId: 'p', partKind: 'geometry' }])!
    const setup = () => project().setups.find(s => s.id === setupId)!
    const autoId = wcsBoundStockId(setup().wcs)!
    expect(stock(autoId)?.mode).toBe('derived')
    const autoBox = stockWorldBounds(stock(autoId)!)
    const part = () => project().geometry.find(g => g.id === 'p')!
    const at = { ...part().position }
    useCamStore.setState(st => ({ viewer: { ...st.viewer, selectedGeometryId: 'p' } }))
    render(<PartLinkCard />)
    // before: the part card had no stock choice; only the setup card's Stock section switched it
    const fixed = screen.queryByTestId('link-card-stock-kind-fixed')
    expect(fixed, 'a Fixed choice on the part card').not.toBeNull()
    fireEvent.click(fixed!.querySelector('button') ?? fixed!)
    const fixedId = wcsBoundStockId(setup().wcs)!
    expect(fixedId).not.toBe(autoId)
    expect(stock(fixedId)?.mode).toBe('explicit')
    expect(part().stockId).toBe(fixedId)
    expect(part().position).toEqual(at)
    const box = stockWorldBounds(stock(fixedId)!)
    for (const k of ['x', 'y', 'z'] as const) {
      expect(box.min[k]).toBeCloseTo(autoBox.min[k], 6)
      expect(box.max[k]).toBeCloseTo(autoBox.max[k], 6)
    }
  })
})

describe('Import goes into the active setup\'s stock; the part card offers the others (owner 11-05, item 4)', () => {
  const importOf = (id: string) => wf.importIntoSetup(async () => { state().addGeometry(solid(id)) })
  const stockOfPart = (id: string) => project().geometry.find(g => g.id === id)!.stockId
  const setupStock = (setupId: string) => wcsBoundStockId(project().setups.find(s => s.id === setupId)!.wcs)!
  const linked = (setupId: string, id: string) => partLinksOf(project(), project().setups.find(s => s.id === setupId)!).some(l => l.partId === id)
  const pickOnCard = (value: string) => {
    render(<PartLinkCard />)
    const pick = screen.getByTestId('link-card-stock-pick')
    const select = (pick.tagName === 'SELECT' ? pick : pick.querySelector('select'))!
    fireEvent.change(select, { target: { value } })
  }

  it('nothing blocks: the import lands in the active setup\'s stock and its card is shown', async () => {
    await importOf('a')
    const setupA = project().activeSetupId!
    await importOf('b')
    expect(stockOfPart('b')).toBe(setupStock(setupA))
    expect(linked(setupA, 'b')).toBe(true)
    // before: a centred modal asked first and the import waited on it
    expect(state().viewer.selectedGeometryId).toBe('b')
    render(<PartLinkCard />)
    const pick = screen.getByTestId('link-card-stock-pick')
    const options = [...(pick.tagName === 'SELECT' ? pick : pick.querySelector('select')!).querySelectorAll('option')].map(o => o.value)
    expect(options).toEqual([setupA, NEW_STOCK])
  })

  it('"New stock" moves the part to a new auto stock with its own setup, 10 mm clear, with a name of its own', async () => {
    await importOf('a')
    const setupA = project().activeSetupId!
    await importOf('b')
    pickOnCard(NEW_STOCK)
    expect(project().setups).toHaveLength(2)
    const setupB = project().setups.find(s => s.id !== setupA)!
    const b = setupStock(setupB.id)
    expect(stock(b)?.mode).toBe('derived')
    expect(stockOfPart('b')).toBe(b)
    expect(linked(setupA, 'b')).toBe(false)
    expect(stockOfPart('a')).toBe(setupStock(setupA))
    const boxA = stockWorldBounds(stock(setupStock(setupA))!), boxB = stockWorldBounds(stock(b)!)
    expect(boxB.min.x).toBeCloseTo(boxA.max.x + wf.IMPORT_GAP_MM, 6)
    // one name per stock, whatever its case
    const names = (project().stocks ?? []).map(st => st.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
  })

  it('another setup\'s stock takes the part, and that setup links it', async () => {
    await importOf('a')
    const setupA = project().activeSetupId!
    const setupB = wf.newSetupWithStock('auto')!
    state().setActiveSetup(setupA)
    await importOf('c')
    pickOnCard(setupB)
    expect(stockOfPart('c')).toBe(setupStock(setupB))
    expect(linked(setupB, 'c')).toBe(true)
    expect(linked(setupA, 'c')).toBe(false)
  })
})

describe('Existing lists real stocks only (picture check 11-05)', () => {
  it('an empty auto stock that no setup cuts is not listed; a fixed block is', () => {
    const empty = card.makeCardStock('auto')!
    card.keepCardStock()
    const block = card.makeCardStock('fixed')!
    card.keepCardStock()
    const ids = existingStocksOf(project()).map(st => st.id)
    expect(ids).toContain(block)
    expect(ids).not.toContain(empty)
  })

  it('new stocks never repeat a name, in any case', () => {
    wf.newSetupWithStock('auto'); wf.newSetupWithStock('auto'); wf.newSetupWithStock('fixed'); wf.newSetupWithStock('fixed')
    const names = (project().stocks ?? []).map(st => st.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('Picture recheck 11-05: names, register, a full block', () => {
  it('Setup B\'s new stock is "Auto Stock 2", even with no "Auto Stock 1" left', async () => {
    await wf.importIntoSetup(async () => { state().addGeometry(solid('a')) })
    const setupA = project().activeSetupId!
    const { setSetupStockKind } = await import('../../ui2/setup/setupStock')
    setSetupStockKind(setupA, 'fixed', { auto: n => `Auto Stock ${n}`, fixed: n => `Stock ${n}` })
    await wf.importIntoSetup(async () => { state().addGeometry(solid('b')) })
    wf.movePartToStock(setupA, { partId: 'b', partKind: 'geometry' }, NEW_STOCK)
    const setupB = project().setups.find(s => s.id !== setupA)!
    // before: "Auto Stock 1", the free name, though Setup A's stock had been Auto Stock 1
    expect(stock(wcsBoundStockId(setupB.wcs)!)?.name).toBe('Auto Stock 2')
  })

  it('a new setup opens on the next free work offset, not Setup A\'s G54', () => {
    wf.newSetupWithStock('fixed')
    expect(project().setups[0].wcs.fixtureOffset).toBe(54)
    render(<><SetupDialog /><SetupFormCard /></>)
    act(() => { state().openModal('new-setup') })
    const select = screen.getByTestId('stock-work-offset-select')
    const value = (select.tagName === 'SELECT' ? select as HTMLSelectElement : select.querySelector('select')!).value
    // before: 54, the offset Stock 1 already gives Setup A
    expect(value).toBe('55')
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    expect(project().setups.map(s => s.wcs.fixtureOffset)).toEqual([54, 55])
  })

  it('an import into a full fixed block goes past its edge, never into the block\'s other parts, and the console says so once', async () => {
    await wf.importIntoSetup(async () => { state().addGeometry(solid('a')) })
    const setupA = project().activeSetupId!
    await wf.importIntoSetup(async () => { state().addGeometry(solid('b')) })
    const { setSetupStockKind } = await import('../../ui2/setup/setupStock')
    setSetupStockKind(setupA, 'fixed', { auto: n => `Auto Stock ${n}`, fixed: n => `Stock ${n}` })
    const block = stockWorldBounds(stock(wcsBoundStockId(project().setups[0].wcs)!)!)
    const before = (state().consoleEvents ?? []).length
    await wf.importIntoSetup(async () => { state().addGeometry(solid('c')) })
    const c = project().geometry.find(g => g.id === 'c')!
    // before: a new row at Y 40, above the block and still inside its X, with no console line
    expect(c.position.y).toBeCloseTo(project().geometry.find(g => g.id === 'b')!.position.y, 6)
    expect(c.position.x).toBeGreaterThanOrEqual(block.max.x)
    const lines = (state().consoleEvents ?? []).slice(before).map(e => e.message)
    expect(lines.filter(m => /No room in Stock 1: c placed outside it/.test(m))).toHaveLength(1)
  })
})

describe('Architect ruling 11-05: the Part choice explains itself on hover', () => {
  it('hovering Part on a new setup shows "Stock sized from a picked part"', async () => {
    render(<><SetupDialog /><SetupFormCard /></>)
    act(() => { state().openModal('new-setup') })
    fireEvent.mouseEnter(screen.getByTestId('setup-new-stock-part'))
    // before: "An auto stock around a part you pick."
    expect(await screen.findByText('Stock sized from a picked part', {}, { timeout: 3000 })).toBeTruthy()
  })
})
