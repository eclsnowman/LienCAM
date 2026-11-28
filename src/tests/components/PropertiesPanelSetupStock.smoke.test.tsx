// @vitest-environment jsdom
// New UI Setup card stock conflicts, name editing and Work origin handoff.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import { makeOp } from '../post/helpers'
import type { BoundingBox, PhysicalStock, Setup, Operation, ImportedGeometry } from '../../types'
import { shown } from '../support/oneOpenSection'

// jsdom's built-in localStorage is broken under vitest's node launch flags, and
// the Zustand store uses persist() which writes on every set(). Install a minimal
// in-memory Storage shim BEFORE importing the store. Pure test scaffolding; no app
// change. (Mirrors PropertiesPanelNest.smoke.test.tsx.)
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

const { SetupObjectCard: PropertiesPanel } = await import('../../ui2/setup/objectCards')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
const { useCamStore } = await import('../../store')

afterEach(cleanup)

// The store is a process singleton; reset to a clean project before each test so
// the tests are order-independent.
beforeEach(() => {
  act(() => {
    useCamStore.getState().newProject()
  })
})

function box(w: number, h: number, d: number): BoundingBox {
  return {
    min: { x: 0, y: 0, z: 0 }, max: { x: w, y: h, z: d },
    size: { x: w, y: h, z: d }, center: { x: w / 2, y: h / 2, z: d / 2 },
  }
}

function explicitStock(id: string, name: string): PhysicalStock {
  return {
    id, name, mode: 'explicit', bounds: box(100, 100, 20), position: { x: 0, y: 0, z: 0 },
  }
}

function geo(id: string, name: string, stockId: string): ImportedGeometry {
  return {
    id, name, filename: `${id}.stl`, type: 'mesh', format: 'stl',
    boundingBox: box(10, 10, 10),
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    stockId, stockIdLocked: true,
  } as unknown as ImportedGeometry
}

function op(id: string, geometryId: string): Operation {
  return makeOp({ id, name: id, toolId: 't1', params: { geometryId }, status: 'ready', toolpathMoves: [{ type: 'rapid', x: 1, y: 2, z: 3 }] })
}

// Seed N geometries (each bound to its own stock) + a setup with one op per
// geometry, then select that setup so SetupProperties renders.
function seedSetup(
  stockIds: string[],
  wcsUpdates: Partial<Setup['wcs']> = {},
): Setup {
  const stocks: PhysicalStock[] = stockIds.map((sid, i) => explicitStock(sid, `Stock ${i + 1}`))
  const geos: ImportedGeometry[] = stockIds.map((sid, i) => geo(`g-${i}`, `Part ${i + 1}`, sid))
  const ops: Operation[] = geos.map((g, i) => op(`op-${i}`, g.id))
  // wcs.label + stock.type are read by the existing SetupProperties rows; supply
  // minimal runtime values so the (pre-existing) summary renders.
  const setup = {
    id: 'setup-1', name: 'Setup A', operations: ops,
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 1, y: 2, z: 3 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'manual' },
      ...wcsUpdates,
    },
    stock: { type: 'auto' }, notes: '',
  } as unknown as Setup
  act(() => {
    useCamStore.setState((s) => ({
      project: { ...s.project, stocks, geometry: geos, setups: [setup] },
    }))
    useCamStore.getState().setActiveSetup(setup.id)
  })
  return setup
}

describe('PropertiesPanel setup one-stock-per-setup banner render smoke', () => {
  it('mounts the setup view without throwing (guards hooks-order)', () => {
    seedSetup(['stock-a'])
    render(<PropertiesPanel />)
    expect(screen.getByTestId('setup-card')).not.toBeNull()
    expect((shown('setup-card-name').querySelector('input') as HTMLInputElement).value).toBe('Setup A')
  })

  it('(a) a setup spanning TWO stocks renders the conflict banner with the reason', () => {
    seedSetup(['stock-a', 'stock-b'])
    render(<PropertiesPanel />)
    const banner = screen.getByTestId('setup-card-stock-conflict')
    expect(banner).not.toBeNull()
    expect(banner.textContent).toContain('spans multiple stocks')
    // The reason names both bound stocks.
    expect(banner.textContent).toContain('Stock 1')
    expect(banner.textContent).toContain('Stock 2')
  })

  it('(b) a single-stock setup renders NO conflict banner', () => {
    seedSetup(['stock-a'])
    render(<PropertiesPanel />)
    expect(screen.queryByTestId('setup-card-stock-conflict')).toBeNull()
  })

  it('edits the setup name through updateSetup and records an undo entry', () => {
    seedSetup(['stock-a'])
    render(<PropertiesPanel />)
    const input = shown('setup-card-name').querySelector('input') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'Second setup' } })
    fireEvent.blur(input)

    expect(useCamStore.getState().project.setups[0].name).toBe('Second setup')
    act(() => useCamStore.getState().undo())
    expect(useCamStore.getState().project.setups[0].name).toBe('Setup A')
  })

  it.each(['x', 'y', 'z'] as const)('edits manual WCS %s through Work origin and invalidates old paths', async axis => {
    seedSetup(['stock-a'])
    render(<><PropertiesPanel /><SetupDialog /><SetupFormCard /></>)
    fireEvent.click(shown('setup-card-origin-row'))
    const input = screen.getByTestId(`setup-origin-${axis}`).querySelector('input')!
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '14' } })
    fireEvent.blur(input)
    fireEvent.click(screen.getByRole('button', { name: 'OK' }))
    await waitFor(() => expect(useCamStore.getState().activeModal).toBeNull())
    const changed = useCamStore.getState().project.setups[0]
    expect(changed.wcs.origin).toEqual({ x: 1, y: 2, z: 3, [axis]: 14 })
    expect(changed.wcs.originBinding).toEqual({ kind: 'manual' })
    expect(changed.wcs.stockId).toBeUndefined()
    expect(changed.wcs.snapGeoId).toBeUndefined()
    expect(changed.operations[0].status).toBe('outdated')
    expect(changed.operations[0].toolpathMoves).toBeUndefined()
    act(() => useCamStore.getState().undo())
    expect(useCamStore.getState().project.setups[0].wcs.origin).toEqual({ x: 1, y: 2, z: 3 })
  })

  it.each([
    [{ originBinding: { kind: 'stock_corner', stockId: 'stock-a', cornerRow: 0, cornerCol: 0, cornerFace: 'top' } }, 'stock corner'],
    [{ originBinding: { kind: 'part_feature', geoId: 'g-0', featureRef: { kind: 'vertex', localPt: { x: 0, y: 0, z: 0 } } } }, 'model vertex'],
    [{ originBinding: undefined, stockId: 'stock-a', cornerRow: 0, cornerCol: 0, cornerFace: 'top' }, 'stock corner'],
    [{ originBinding: undefined, snapGeoId: 'g-0', snapLocalPt: { x: 0, y: 0, z: 0 } }, 'model vertex'],
  ] as const)('keeps a bound origin read-only and directs it to Edit setup', (wcsUpdates, _label) => {
    seedSetup(['stock-a'], wcsUpdates as Partial<Setup['wcs']>)
    render(<PropertiesPanel />)
    expect(screen.getByTestId('setup-card-origin').querySelector('input')).toBeNull()
    fireEvent.click(shown('setup-card-origin-row'))
    expect(useCamStore.getState().activeModal).toBe('edit-setup')
    expect(useCamStore.getState().editingSetupId).toBe('setup-1')
  })
})
