// @vitest-environment jsdom
// Workflow review C-02: a flat drawing (DXF, SVG, sketch) has no height, so the stock a flat import
// makes takes its thickness from the auto margins alone (5 mm by default) and nothing said so. The
// setup card's Stock section now shows that thickness as one Thickness field when the stock holds
// only flat drawings, and editing it sets the stock's thickness. A stock holding a solid shows none.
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
const { SetupStockSection } = await import('../../ui2/setup/SetupStockSection')
const { addAutoStockRow, setPartStock } = await import('../../store/slices/setup')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const flat = { id: 'plate', name: 'Plate', filename: 'plate.dxf', type: 'curves_2d', format: 'dxf', loaded: true, ...pose,
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 60, y: 40, z: 0 }, size: { x: 60, y: 40, z: 0 }, center: { x: 30, y: 20, z: 0 } },
  loops: [] } as unknown as ImportedGeometry
const solid = { id: 'knob', name: 'Knob', filename: 'knob.stl', type: 'mesh', format: 'stl', loaded: true, ...pose,
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
} as unknown as ImportedGeometry

function job(parts: ImportedGeometry[]): { stockId: string } {
  let stockId = ''
  act(() => {
    for (const g of parts) state().addGeometry(g)
    stockId = addAutoStockRow(n => `Auto Stock ${n}`)
    for (const g of parts) setPartStock(g.id, stockId)
    const setup = { id: 'sa', name: 'Setup A', wcs: { label: 'G54', stockId }, stock: {}, operations: [], notes: '',
      partLinks: parts.map(g => ({ id: `sa-${g.id}`, partId: g.id, partKind: 'geometry' as const, pose, turn: 'none' as const })) } as unknown as Setup
    useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'sa' } }))
  })
  return { stockId }
}
const setup = () => state().project.setups[0]
const auto = (id: string) => state().project.sceneStock.autoStocks!.find(a => a.id === id)!

beforeEach(() => { act(() => { state().closeModal(); state().newProject() }) })
afterEach(() => { cleanup() })

describe('C-02 the stock of a flat drawing shows its thickness', () => {
  it('shows Thickness (Top + Bottom) and sets it', () => {
    const { stockId } = job([flat])
    render(<SetupStockSection setup={setup()} />)
    const field = within(screen.getByTestId('setup-stock-thickness')).getByRole('textbox') as HTMLInputElement
    expect(Number(field.value)).toBeCloseTo(auto(stockId).autoOffsetZTop + (auto(stockId).autoOffsetZBottom ?? 0), 6)
    expect(screen.getByTestId('setup-stock-thickness-hint').textContent).toBe('Flat drawing: set how thick the stock is')
    fireEvent.change(field, { target: { value: '12' } })
    fireEvent.blur(field)
    expect(auto(stockId).autoOffsetZTop + (auto(stockId).autoOffsetZBottom ?? 0)).toBeCloseTo(12, 6)
  })

  it('a stock holding a solid shows no Thickness', () => {
    job([flat, solid])
    render(<SetupStockSection setup={setup()} />)
    expect(screen.queryByTestId('setup-stock-thickness')).toBeNull()
  })
})
