// @vitest-environment jsdom
// rc1 (B3 G5 journey, defect 1): a part modelled in Design before any setup existed sat in no
// stock (the catch-all), so after Setup > Link part its Adaptive and Contour were refused with
// "target belongs to stock 'stock-derived-migrated', not this Setup's stock". Link part now puts
// the part's rows in the setup's stock, whatever the order of modelling and import (spec S1, ADR 0026).
import { act } from '@testing-library/react'
import { beforeEach, expect, it } from 'vitest'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v),
  removeItem: (k: string) => mem.delete(k), clear: () => mem.clear(),
} })
const { useCamStore } = await import('../../store')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { linkPartToSetup } = await import('../../store/slices/setup')
const { effectiveStockIdForCompute } = await import('../../store/stockAssignment')
const { stockIdOfSetup } = await import('../../ui2/setup/setupStock')
const s = () => useCamStore.getState()

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 60, z: 15 }, size: { x: 100, y: 60, z: 15 }, center: { x: 50, y: 30, z: 7.5 } }

beforeEach(() => { act(() => { s().closeModal(); s().newProject(); s().setWorkspace('cam') }) })

it('Link part puts a part modelled before the setup into that setup\'s stock', () => {
  // The part first: a modelled body, in no setup and no stock.
  act(() => {
    s().addGeometry({ id: 'body-F1', name: 'Extrude F1', filename: 'Part 1', type: 'model', format: 'model', modelItemId: 'part-1',
      loaded: true, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: box } as ImportedGeometry)
  })
  // Then a setup with its own stock (as an import makes Setup A with an auto stock).
  act(() => { SETUP_COMMANDS.find(c => c.id === 'setup.stock')!.run({} as never) })
  const setup = s().project.setups[0]
  const stockId = stockIdOfSetup(setup)
  expect(stockId).not.toBeNull()
  const computeStock = () => effectiveStockIdForCompute(s().project.geometry.find(g => g.id === 'body-F1')!, s().project.nests ?? [], s().project.stocks ?? [])
  expect(computeStock()).not.toBe(stockId)
  act(() => { linkPartToSetup(setup.id, { partId: 'part-1', partKind: 'model-item' }) })
  expect(computeStock()).toBe(stockId)
})
