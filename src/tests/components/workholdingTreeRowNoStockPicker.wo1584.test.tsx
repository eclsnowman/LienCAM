// @vitest-environment jsdom
// Owner 2026-10-31 / ADR-0040: the New UI setup Stock section excludes
// workholding from its parts list and follows reclassification immediately.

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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, cleanup, act, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry } from '../../types'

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

const { SetupStockSection } = await import('../../ui2/setup/SetupStockSection')
const { makeWcs, makeStock } = await import('../post/helpers')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')
const { DERIVED_STOCK_ID } = await import('../../store/migrateHierarchy')

afterEach(cleanup)

beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
    useUiPrefs.setState({
      treeStockExpanded: true, treeGeometryExpanded: true, treeSetupsExpanded: true,
      collapsedPartIds: [], collapsedFolderIds: [], collapsedNestIds: [],
      expandedSeedIds: [], expandedSetupIds: [], expandedStockIds: [],
    })
  })
})

function meshGeo(over: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id: 'geo-part-1', name: 'Bracket', filename: 'bracket.stl', type: 'mesh', format: 'stl',
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 },
      size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 },
    },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    ...over,
  } as ImportedGeometry
}

// Owner 2026-10-31 / ADR-0040: stock membership lives in the setup Stock
// section. Its parts list must exclude workholding and respond to reclassification.
function Stock() {
  const setup = useCamStore(s => s.project.setups.find(x => x.id === 's1')!)
  return <SetupStockSection setup={setup} />
}
function seed() {
  act(() => {
    useCamStore.getState().addGeometry(meshGeo({ id: 'part-1', name: 'Bracket' }))
    useCamStore.getState().addGeometry(meshGeo({ id: 'vise-1', name: 'Fixture vise', workholding: true }))
    useCamStore.getState().addSetup({
      id: 's1', name: 'Setup A', wcs: makeWcs({ stockId: DERIVED_STOCK_ID }), stock: makeStock(), operations: [], notes: '',
      partLinks: ['part-1', 'vise-1'].map(id => ({ id: `link-${id}`, partId: id, partKind: 'geometry', pose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, turn: 'none' })),
    })
  })
}

describe('WO-1584 workholding is never offered as a stock member', () => {
  it('keeps the real part in the Stock list and excludes the workholding body', () => {
    seed()
    render(<Stock />)
    expect(screen.getByTestId('setup-stock-part-part-1')).toBeTruthy()
    expect(screen.queryByTestId('setup-stock-part-vise-1')).toBeNull()
  })

  it('unmarking restores the body to the default auto stock and its parts list', () => {
    seed()
    render(<Stock />)
    expect(screen.queryByTestId('setup-stock-part-vise-1')).toBeNull()
    act(() => useCamStore.getState().setGeometryWorkholding('vise-1', false))
    expect(screen.getByTestId('setup-stock-part-vise-1')).toBeTruthy()
    expect(screen.getByTestId('setup-stock-part-part-1')).toBeTruthy()
  })

  it('marking a part as workholding removes it from the Stock list', () => {
    seed()
    render(<Stock />)
    expect(screen.getByTestId('setup-stock-part-part-1')).toBeTruthy()
    act(() => useCamStore.getState().setGeometryWorkholding('part-1', true))
    expect(screen.queryByTestId('setup-stock-part-part-1')).toBeNull()
  })
})
