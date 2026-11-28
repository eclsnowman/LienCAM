// @vitest-environment jsdom
// New UI part menu locks and Setup stock controls use the production lock actions.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
import { typedMock } from '../support/typedMock'
import type { ImportedGeometry } from '../../types'

vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => new ArrayBuffer(84)),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
await import('../../ui2/registry')
const { PartsSection: DesignTree } = await import('../../ui2/setup/sections')
const { SetupObjectCard } = await import('../../ui2/setup/objectCards')
const { makeWcs, makeStock } = await import('../post/helpers')
const { useCamStore } = await import('../../store')
const { useUiPrefs } = await import('../../store/uiPrefs')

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
  delete (window as unknown as { __cncViewport?: unknown }).__cncViewport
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

describe('New UI geometry lock menu', () => {
  it.each([false, true])('toggles the geometry lock (initially locked: %s)', locked => {
    const geo = meshGeo({ id: 'part', name: 'Shop vise', locked })
    act(() => useCamStore.getState().addGeometry(geo))
    render(<><DesignTree /><ContextMenuHost /></>)
    fireEvent.click(screen.getByTestId('browser-menu-part:part'))
    fireEvent.click(screen.getByRole('menuitem', { name: locked ? 'Unlock' : 'Lock in place' }))
    expect(useCamStore.getState().project.geometry.find(g => g.id === geo.id)?.locked === true).toBe(!locked)
  })
})

function seedStock(locked = false) {
  act(() => {
    useCamStore.getState().addFixedStock({ id: 'stock', name: 'Block', width: 100, height: 60, depth: 40, position: { x: 0, y: 0, z: 0 }, locked })
    useCamStore.setState(s => ({ project: { ...s.project, activeSetupId: 'setup', setups: [{ id: 'setup', name: 'Setup', notes: '', stock: makeStock(), operations: [], wcs: { ...makeWcs(), stockId: 'stock' } }] } }))
  })
}

it('locks and unlocks stock through the Setup stock control', () => {
  seedStock()
  render(<SetupObjectCard />)
  fireEvent.click(screen.getByTestId('setup-stock-lock').querySelector('input')!)
  expect(useCamStore.getState().project.sceneStock.fixedStocks![0].locked).toBe(true)
  expect(screen.getByTestId('setup-stock-move').getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(screen.getByTestId('setup-stock-lock').querySelector('input')!)
  expect(useCamStore.getState().project.sceneStock.fixedStocks![0].locked).toBeFalsy()
})

it('a locked stock position is read-only and cannot rebuild the view at a refused position', () => {
  seedStock(true)
  const rebuildStock = vi.fn()
  ;(window as unknown as Record<string, unknown>).__cncViewport = { rebuildStock } as never
  render(<SetupObjectCard />)
  const input = screen.getByTestId('setup-stock-position-x').querySelector('input')!
  expect(input.readOnly).toBe(true)
  rebuildStock.mockClear()
  fireEvent.focus(input)
  fireEvent.change(input, { target: { value: '55' } })
  fireEvent.blur(input)
  expect(useCamStore.getState().project.sceneStock.fixedStocks![0].position).toEqual({ x: 0, y: 0, z: 0 })
  expect(rebuildStock).not.toHaveBeenCalled()
})
