// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'
import { openSectionWith, resetOneOpenSections } from '../support/oneOpenSection'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v),
  removeItem: (k: string) => mem.delete(k), clear: () => mem.clear(),
} })
const { useCamStore } = await import('../../store')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { SetupObjectCard } = await import('../../ui2/setup/objectCards')
const { newSetupWithStock, newSetupAroundParts } = await import('../../ui2/setup/setupWorkflow')
const { setSetupStockKind, setSetupStockOffsets } = await import('../../ui2/setup/setupStock')
const { BedCard, TableGearCard, PartLinkCard, HoldDownCard } = await import('../../ui2/setup/objectCards')
const { newBedOn } = await import('../../ui2/beds/newBed')
const { placeShopItem } = await import('../../ui2/shop-library/project')
const { sampleShop, clampFile } = await import('../fixtures/M3-C1/fixtures')
const { importIntoSetup } = await import('../../ui2/setup/setupWorkflow')
const { makeCardStock, discardCardStock } = await import('../../ui2/setup/cardStock')
const { useClampUi, selectClamp, ClampPlacer, edgeMarkerKey } = await import('../../components/workholding/ClampEditor')
const { placeAnotherVise } = await import('../../components/workholding/WorkholdingReuse')
const { objectPick } = await import('../../ui2/setup/objectPick')
const { linkPartToSetup } = await import('../../store/slices/setup')
const s = () => useCamStore.getState()
const names = { auto: (n: number) => `Auto Stock ${n}`, fixed: (n: number) => `Stock ${n}` }
const fixed = () => s().project.sceneStock.fixedStocks[0]
const size = () => { const f = fixed(); return [f.width, f.height, f.depth] }
const switchTo = (kind: 'auto' | 'fixed') => setSetupStockKind(s().project.activeSetupId!, kind, names)
function stockCommand() { SETUP_COMMANDS.find(c => c.id === 'setup.stock')!.run({} as never) }
function part() {
  s().addGeometry({ id: 'part', name: 'Part', filename: 'part.stl', type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
  } as ImportedGeometry)
}
beforeEach(() => { resetOneOpenSections(); act(() => { discardCardStock(); s().closeModal(); s().newProject(); s().setWorkspace('cam'); useClampUi.getState().stopPlacing(); useClampUi.getState().selectClamp(null); objectPick.pickBed(null) }) })
afterEach(() => { cleanup(); Reflect.deleteProperty(window, '__cncViewport') })

it('Stock > Auto > Fixed > Cancel restores the exact blank project and all history stacks', () => {
  const before = s()
  act(stockCommand)
  render(<SetupObjectCard />)
  fireEvent.click(screen.getByTestId('setup-stock-kind-auto'))
  fireEvent.click(screen.getByTestId('setup-stock-kind-fixed'))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(s().project).toEqual(before.project)
  for (const key of ['projectHistory', 'projectFuture', 'sketchHistory', 'sketchFuture', 'toolSlicesHistory', 'toolSlicesFuture', 'canUndo', 'canRedo'] as const) expect(s()[key], key).toEqual(before[key])
  act(() => { s().undo(); s().redo() })
  expect(s().project.setups).toHaveLength(0)
  expect(s().project.sceneStock.fixedStocks).toHaveLength(0)
})

it('a just-created card offers Cancel immediately, before any field is edited', () => {
  act(stockCommand)
  render(<SetupObjectCard />)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(s().project.setups).toHaveLength(0)
})

it('OK retains the newly created setup and stock and their normal undo', () => {
  act(stockCommand)
  render(<SetupObjectCard />)
  fireEvent.click(screen.getByTestId('setup-stock-kind-auto'))
  fireEvent.click(screen.getByRole('button', { name: 'OK' }))
  expect(s().project.setups).toHaveLength(1)
  expect(s().project.sceneStock.autoStocks?.some(a => a.id === s().project.setups[0].wcs.stockId)).toBe(true)
  expect(s().canUndo).toBe(true)
})

it.each([false, true])('Fixed > Auto > Fixed remembers custom size and position (part=%s)', withPart => {
  if (withPart) part()
  newSetupWithStock('fixed')
  const f = fixed()
  const position = { x: 13, y: 17, z: -4 }
  s().updateFixedStock(f.id, { width: 123, height: 87, depth: 29, position })
  if (withPart) s().setStockMembership('part', f.id)
  switchTo('auto'); switchTo('fixed')
  expect(size()).toEqual([123, 87, 29])
  expect(fixed().position).toEqual(position)
  switchTo('auto'); switchTo('fixed')
  expect(size()).toEqual([123, 87, 29])
})

it('an empty auto stock becomes the fresh fixed default from sceneStock', () => {
  newSetupWithStock('auto')
  const scene = s().project.sceneStock
  switchTo('fixed')
  expect(size()).toEqual([scene.fixedWidth, scene.fixedHeight, scene.fixedDepth])
})

it('an auto stock with a part becomes its bounding box plus the current margins', () => {
  part()
  const id = newSetupAroundParts([{ partId: 'part', partKind: 'geometry' }])!
  setSetupStockOffsets(id, { xy: 7, top: 3, bottom: 2 })
  switchTo('fixed')
  expect(size()).toEqual([54, 34, 15])
  expect(fixed().position).toEqual({ x: -7, y: -7, z: -2 })
})

const cancel = () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
const ok = () => fireEvent.click(screen.getByRole('button', { name: 'OK' }))
const rename = (id: string, value: string) => {
  openSectionWith(id)
  const input = within(screen.getByTestId(id)).getByRole('textbox')
  fireEvent.change(input, { target: { value } }); fireEvent.blur(input)
}

it('OK finishes creation: Cancel on a later edit keeps the accepted setup', () => {
  act(stockCommand)
  render(<SetupObjectCard />)
  ok()
  const before = s()
  rename('setup-card-name', 'Changed')
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it('an existing setup opened by Stock cancels edits, preserving its original undo and redo', () => {
  act(stockCommand)
  render(<SetupObjectCard />); ok(); cleanup()
  act(() => { part(); s().undo() })
  const before = s()
  act(stockCommand)
  render(<SetupObjectCard />)
  fireEvent.click(screen.getByTestId('setup-stock-kind-auto'))
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
  expect(s().projectFuture).toEqual(before.projectFuture)
  expect(s().canRedo).toBe(before.canRedo)
})

it('New bed > Cancel removes the bed and restores its history', async () => {
  const before = s()
  await act(async () => { await newBedOn({ ...s().project.machine, kit: [] }) })
  render(<BedCard />)
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it.each(['vise', 'fixture'] as const)('library %s placement > Cancel removes imported gear and shape rows', async kind => {
  const before = s()
  const item = sampleShop().find(i => i.kind === kind)!
  await act(async () => { await placeShopItem(item, { kind, bedId: null, setupId: null, label: 'Place', empty: 'Empty' }) })
  render(<TableGearCard />)
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it('Link part > Cancel removes the new link but retains the pre-existing part and setup', () => {
  act(() => { stockCommand(); part() })
  render(<SetupObjectCard />); ok(); cleanup()
  act(() => { s().setSelectedGeometry('part') })
  const before = s()
  act(() => { SETUP_COMMANDS.find(c => c.id === 'setup.linkPart')!.run({} as never) })
  render(<PartLinkCard />)
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it('alternate Link part entry points capture creation through the shared action', () => {
  act(() => { stockCommand(); part() })
  render(<SetupObjectCard />); ok(); cleanup()
  act(() => { s().setSelectedGeometry('part') })
  const before = s()
  act(() => { linkPartToSetup(s().project.activeSetupId!, { partId: 'part', partKind: 'geometry' }) })
  render(<PartLinkCard />)
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it.each([false, true])('part import > Cancel restores before import (existing setup=%s)', async existing => {
  if (existing) { act(stockCommand); render(<SetupObjectCard />); ok(); cleanup() }
  const before = s()
  await act(async () => { await importIntoSetup(async () => { part() }) })
  render(existing ? <PartLinkCard /> : <SetupObjectCard />)
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it('New setup stock choice > Cancel leaves no created stock in project or undo history', () => {
  const before = s()
  makeCardStock('fixed'); makeCardStock('auto'); discardCardStock()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
  expect(s().projectFuture).toEqual(before.projectFuture)
})

it('the part-link card stock-kind consumer cancels stock and membership changes too', () => {
  act(() => { part(); newSetupAroundParts([{ partId: 'part', partKind: 'geometry' }]) })
  render(<SetupObjectCard />); ok(); cleanup()
  act(() => { s().setSelectedGeometry('part') })
  const before = s()
  render(<PartLinkCard />)
  fireEvent.click(screen.getByTestId('link-card-stock-kind-fixed'))
  cancel()
  expect(s().project.sceneStock).toEqual(before.project.sceneStock)
  expect(s().project.stocks).toEqual(before.project.stocks)
  expect(s().project.geometry).toEqual(before.project.geometry)
  expect(s().project.setups).toEqual(before.project.setups)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it('Place another vise > Cancel retains the original vise', async () => {
  await act(async () => { await placeShopItem(sampleShop().find(i => i.kind === 'vise')!, { kind: 'vise', bedId: null, setupId: null, label: 'Place', empty: 'Empty' }) })
  render(<TableGearCard />); ok()
  const before = s()
  act(() => { placeAnotherVise(s().project.workholding!.instances[0].id) })
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})

it('the shared hold-down card cancels a newly placed clamp and its history', async () => {
  act(stockCommand)
  render(<SetupObjectCard />); ok(); cleanup()
  let definitionId = ''
  await act(async () => { definitionId = (await s().importWorkholdingFile(JSON.stringify(clampFile())))!.definitionId })
  let add: (key: string, fraction: number) => void = () => { throw new Error('Placer did not enter marker mode') }
  Reflect.set(window, '__cncViewport', {
    enterContourTabEditMode: (callbacks: { onAdd: typeof add }) => { add = callbacks.onAdd },
    setContourTabMarkers: () => {}, exitContourTabEditMode: () => {},
  })
  act(() => { useClampUi.getState().startPlacing({ definitionId, targetKind: 'stock' }) })
  const before = s()
  render(<ClampPlacer />)
  act(() => { add(edgeMarkerKey({ kind: 'stock', id: fixed().id, loopId: 'outline' }), 0.25); useClampUi.getState().stopPlacing(); selectClamp(s().project.workholding!.instances.at(-1)!.id) })
  render(<HoldDownCard />)
  cancel()
  expect(s().project).toEqual(before.project)
  expect(s().projectHistory).toEqual(before.projectHistory)
})
