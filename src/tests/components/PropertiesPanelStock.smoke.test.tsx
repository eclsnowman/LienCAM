// @vitest-environment jsdom
// A selected fixed stock opens its owning setup card in the New UI.
// Mount across selection changes and retain editable size, name and placement.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import type { FixedStockItem } from '../../types'

// jsdom's built-in localStorage is broken under vitest's node launch flags, and
// the Zustand store uses persist() which writes on every set(). Install a
// minimal in-memory Storage shim BEFORE importing the store. Pure test
// scaffolding; no app change. (Mirrors PropertiesPanelNest.smoke.test.tsx.)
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

const { PropertiesPanel } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')

afterEach(cleanup)

// The store is a process singleton; reset to a clean project before each test so
// the tests are order-independent.
beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
  })
})

// Add one named fixed stock and select it (sets viewer.selectedStockId).
function seedFixedStock(): FixedStockItem {
  const stock: FixedStockItem = {
    id: 'fs-pp-1',
    name: 'Block A',
    width: 120,
    height: 80,
    depth: 19,
    position: { x: 5, y: 10, z: 0 },
  }
  act(() => {
    useCamStore.getState().addFixedStock(stock)
    useCamStore.setState(s => ({ project: { ...s.project, activeSetupId: 'setup-stock', setups: [{ id: 'setup-stock', name: 'Setup stock', notes: '', stock: null, operations: [], wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } }] } } as never))
    useCamStore.getState().setSelectedStock(stock.id)
  })
  return stock
}

describe('PropertiesPanel fixed-stock editable render smoke', () => {
  it('mounts the stock branch without throwing (guards hooks-order)', () => {
    seedFixedStock()
    // A throw here (e.g. a hooks-order crash) fails the test.
    render(<PropertiesPanel />)
    expect(screen.getByTestId('setup-card-stock')).toBeTruthy()
  })

  it('renders the stock name', () => {
    seedFixedStock()
    render(<PropertiesPanel />)
    expect((screen.getByTestId('setup-stock-name').querySelector('input') as HTMLInputElement).value).toBe('Block A')
  })

  it('renders editable Width/Height/Depth + position rows', () => {
    seedFixedStock()
    render(<PropertiesPanel />)
    for (const axis of ['x', 'y', 'z']) {
      expect(screen.getByTestId(`setup-stock-size-${axis}`).querySelector('input')).toBeTruthy()
      expect(screen.getByTestId(`setup-stock-position-${axis}`).querySelector('input')).toBeTruthy()
    }
  })

  it('writes through updateFixedStock when a field changes the store value', () => {
    const stock = seedFixedStock()
    render(<PropertiesPanel />)
    const input = screen.getByTestId('setup-stock-position-x').querySelector('input')!
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '42' } })
    fireEvent.blur(input)
    const updated = useCamStore.getState().project.sceneStock.fixedStocks.find((fs) => fs.id === stock.id)
    expect(updated?.position.x).toBe(42)
  })
})
