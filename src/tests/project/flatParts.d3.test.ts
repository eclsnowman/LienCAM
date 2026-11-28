// Design parts lane D3: which parts are 2D (no height of their own) and where one sits in Z.
import { describe, expect, it } from 'vitest'
import type { ImportedGeometry, Project, Setup } from '../../types'
import { flatPartWorldZ, isFlatLink, isFlatRow, laidFlat } from '../../lib/project/flatParts'

const zero = { x: 0, y: 0, z: 0 }
const row = (id: string, format: string, extra: Partial<ImportedGeometry> = {}) =>
  ({ id, name: id, format, position: zero, rotation: zero, ...extra }) as unknown as ImportedGeometry
const setup = (wcs: Record<string, unknown>) => ({ id: 'A', wcs: { origin: { x: 0, y: 0, z: 30 }, ...wcs } }) as unknown as Setup
const project = (geometry: ImportedGeometry[], withStock = true) => ({
  geometry,
  setups: [setup({ stockId: 'plate' })],
  stocks: withStock ? [{ id: 'plate', name: 'Plate', mode: 'explicit', position: { x: 0, y: 0, z: 10 }, bounds: { size: { x: 100, y: 100, z: 20 } } }] : [],
}) as unknown as Project

describe('2D parts (Design parts D3)', () => {
  it('drawings and Design parts without a body are 2D; solids and Design parts with a body are not', () => {
    const p = project([row('g', 'dxf'), row('s', 'svg'), row('k', 'sketch'), row('b', 'stl'), row('m', 'model', { modelItemId: 'mi' }),
      row('n', 'model', { modelItemId: 'solid', modelBody: {} as ImportedGeometry['modelBody'] })])
    expect(p.geometry.map(g => isFlatRow(p, g))).toEqual([true, true, true, false, true, false])
    expect(isFlatLink(p, { partId: 'mi', partKind: 'model-item' })).toBe(true)
    expect(isFlatLink(p, { partId: 'solid', partKind: 'model-item' })).toBe(false)
    expect(isFlatLink(p, { partId: 'gone', partKind: 'model-item' })).toBe(false)
    expect(isFlatLink(p, { partId: 'g', partKind: 'geometry' })).toBe(true)
  })

  it('sits on the stock top or bottom, or a height above work zero; with no stock only a height places it', () => {
    const p = project([])
    expect(flatPartWorldZ(p, p.setups[0], { at: 'stock-top' })).toBe(30)
    expect(flatPartWorldZ(p, p.setups[0], { at: 'stock-bottom' })).toBe(10)
    expect(flatPartWorldZ(p, setup({ stockId: 'plate', cornerRow: 0, cornerCol: 0, cornerFace: 'bottom' }), { at: 'height', heightMm: 3 })).toBe(13)
    const bare = project([], false)
    expect(flatPartWorldZ(bare, bare.setups[0], { at: 'stock-top' })).toBeNull()
    expect(flatPartWorldZ(bare, bare.setups[0], { at: 'height', heightMm: 2 })).toBe(32)
  })

  it('lies flat: tilt about X and Y goes, the turn about Z stays', () => {
    expect(laidFlat({ position: { x: 1, y: 2, z: 3 }, rotation: { x: 90, y: -45, z: 30 } })).toEqual({ position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 30 } })
  })
})
