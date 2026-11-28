// @vitest-environment jsdom
// Owner 2026-11-08: C12, use Drill's hole-loop recognition for Thread mill.
import { readFileSync } from 'node:fs'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ImportedGeometry } from '../../types'
import { typedMock } from '../support/typedMock'
import { shown } from '../support/oneOpenSection'

const cache = vi.hoisted(() => ({ load: vi.fn<() => Promise<ArrayBuffer | null>>() }))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  loadCachedSTL: cache.load, cacheSTL: vi.fn(async () => {}), removeCachedSTL: vi.fn(async () => {}),
}))
const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key), clear: () => memory.clear(),
} })
const { buildOperationFromDraft } = await import('../../store/slices/toolpaths')
const { useCamStore, geometryForOperation } = await import('../../store')
const { newSetupAroundParts } = await import('../../ui2/setup/setupWorkflow')
const { requestOperationCreate, cancelOperationCreate, useOperationCreateTarget } = await import('../../ui2/operation-card/createTarget')
const { OperationCreateCard } = await import('../../ui2/operation-card/OperationCard')

afterEach(() => { cleanup(); cancelOperationCreate(); useCamStore.getState().closeModal() })
it('Thread mill picks the same five NEMA17 holes as Drill through the New UI card', async () => {
  const bytes = readFileSync('Sample Parts/plate.stl')
  cache.load.mockResolvedValue(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  act(() => {
    useCamStore.getState().newProject()
    useCamStore.getState().addGeometry({
      id: 'plate', name: 'NEMA17', filename: 'plate.stl', type: 'mesh', format: 'stl', loaded: true,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      boundingBox: { min: { x: -30, y: -30, z: 0 }, max: { x: 30, y: 30, z: 4 }, size: { x: 60, y: 60, z: 4 }, center: { x: 0, y: 0, z: 2 } },
    } as ImportedGeometry)
    newSetupAroundParts([{ partId: 'plate', partKind: 'geometry' }])
    requestOperationCreate('thread_mill')
  })
  render(<OperationCreateCard />)
  const select = shown('operation-card-geometry-select').querySelector('select')!
  fireEvent.change(select, { target: { value: 'plate' } })
  await waitFor(() => expect(screen.getByTestId('operation-card-loop-count').textContent).toBe('5'), { timeout: 15000 })
  const geometry = useCamStore.getState().project.geometry.find(g => g.id === 'plate')!
  const holes = geometryForOperation(geometry, 'drill').loops!.map(l => l.id)
  expect(holes).toHaveLength(5)
  expect(geometryForOperation(geometry, 'thread_mill').loops!.map(l => l.id)).toEqual(holes)
  const target = useOperationCreateTarget.getState()!
  const { op } = buildOperationFromDraft(target.setupId, target.draft, 'thread-proof')
  expect((op.params as { loopIds: string[] }).loopIds).toEqual(holes)
})

const { PartLinkCard } = await import('../../ui2/setup/objectCards')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
const { SetupStockSection } = await import('../../ui2/setup/SetupStockSection')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { setupIntent } = await import('../../ui2/setup/intent')
const { ShopLibraryWindow } = await import('../../ui2/shop-library/ShopLibraryWindow')
const { closeShopLibrary } = await import('../../ui2/shop-library/windowState')

function seedBody() {
  act(() => {
    useCamStore.getState().closeModal()
    // Clear any pending stock intent from another test.
    setupIntent.openNew()
    useCamStore.getState().closeModal()
    useCamStore.getState().newProject()
    useCamStore.getState().addGeometry({
      id: 'body', name: 'Body', type: 'mesh', format: 'stl', loaded: true,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    } as ImportedGeometry)
    newSetupAroundParts([{ partId: 'body', partKind: 'geometry' }])
  })
}

it('From part in the stock chooser opens the existing source picker; Cancel keeps the original stock', async () => {
  seedBody()
  const before = useCamStore.getState().project
  const stockView = render(<SetupStockSection setup={before.setups[0]} />)
  fireEvent.click(screen.getByTestId('setup-stock-kind-part'))
  expect(useCamStore.getState().activeModal).toBe('new-setup')
  stockView.unmount()
  render(<><SetupDialog /><SetupFormCard /></>)
  expect(screen.getByTestId('setup-new-stock-part').getAttribute('aria-checked')).toBe('true')
  // Opening this route must require a source, rather than silently reuse an old stock.
  expect(screen.getByTestId('setup-new-stock-part-pick').querySelector('select')!.value).toBe('')
  fireEvent.change(screen.getByTestId('setup-new-stock-part-pick').querySelector('select')!, { target: { value: 'body' } })
  await waitFor(() => expect(useCamStore.getState().project.sceneStock.autoStocks!.length).toBe(before.sceneStock.autoStocks!.length + 1))
  fireEvent.click(screen.getAllByRole('button', { name: /^Cancel$/ }).at(-1)!)
  await waitFor(() => expect(useCamStore.getState().project.stocks).toEqual(before.stocks))
  expect(useCamStore.getState().project.setups).toEqual(before.setups)
  expect(SETUP_COMMANDS.find(c => c.id === 'setup.stock.fromPart')?.labelKey).toBe('ui2-setup.wo3294:stockFromPartCommand')
})

it('the empty Clamps library offers Mark as holding for the selected body, then Make clamp in Properties', async () => {
  seedBody()
  act(() => {
    useCamStore.getState().closeModal()
    useCamStore.getState().setSelectedGeometry('body')
    void SETUP_COMMANDS.find(c => c.id === 'setup.workholding.clamp')!.run({ workspace: 'setup' })
  })
  render(<ShopLibraryWindow />)
  expect(screen.getByTestId('sl-empty').textContent).toContain('Make clamp in Properties')
  expect(screen.getByTestId('sl-clamp-from-body').textContent).toContain('Mark as holding')
  fireEvent.click(screen.getByTestId('sl-clamp-from-body'))
  expect(useCamStore.getState().project.geometry.find(g => g.id === 'body')!.workholding).toBe(true)
  expect(screen.queryByTestId('sl-browser')).toBeNull()
  closeShopLibrary()
})

it('the part card offers the same From part route beside Auto and Fixed', () => {
  seedBody()
  act(() => useCamStore.getState().setSelectedGeometry('body'))
  const view = render(<PartLinkCard />)
  fireEvent.click(screen.getByTestId('link-card-stock-kind-part'))
  expect(useCamStore.getState().activeModal).toBe('new-setup')
  view.unmount()
})
