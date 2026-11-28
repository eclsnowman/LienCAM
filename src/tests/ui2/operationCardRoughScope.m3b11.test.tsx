// @vitest-environment jsdom
//
// M3 B11 round 5 (parity audit row 13): the Adaptive rough's roughing scope is on the Operation
// card as the full editor shows it, a named choice of two, not an unnamed on/off box.
// - The Geometry section has a "Roughing scope" row with "Clear all stock" and "Around part"; its
//   help says what each clears (everything that is not the part / every accessible side).
// - Picking one stores the same useStockBoundary the full editor stores (true / false); the edge
//   overrun shows only for Clear all stock, as before.
// - The Geometry section's summary names the scope, open or folded.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup, Tool } from '../../types'
import { openSection, resetOneOpenSections } from '../support/oneOpenSection'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 }, size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as unknown as PhysicalStock
const flat = { id: 'flat', name: '6 mm flat', type: 'flat_end_mill', diameter: 6, fluteLength: 25, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 2, feedsAndSpeeds: { default: { feedRate: 1200, plungeRate: 400, rpm: 12000 } } } as unknown as Tool
const tray = { id: 'tray', name: 'Tray', filename: 'Tray.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } as unknown as ImportedGeometry

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 4 } },
  } as unknown as Setup
  useCamStore.setState({ toolLibrary: [flat], computeOperationToolpath: vi.fn(),
    project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [tray] } })
}

const draftParams = () => (card.useOperationCreateTarget.getState()?.draft.params ?? {}) as Record<string, unknown>
const storedParams = () => (useCamStore.getState().project.setups[0].operations[0].params ?? {}) as Record<string, unknown>
// #1288: the Roughing scope sits in Geometry, opened first as the operator does
const scope = () => { openSection('opschema-group-geometry'); return screen.queryByRole('radiogroup', { name: 'Roughing scope' }) }
const geometryCaption = () => screen.getByTestId('opschema-group-geometry').querySelector('.kit-section-summary')?.textContent ?? ''

beforeEach(() => {
  resetOneOpenSections()
  act(() => useCamStore.getState().newProject())
  card.cancelOperationCreate()
  seed()
})
afterEach(cleanup)

describe('M3 B11 the Adaptive rough card picks its roughing scope', () => {
  it('shows a Roughing scope choice of Clear all stock and Around part, not an on/off box', () => {
    act(() => card.requestOperationCreate('adaptive_3d'))
    render(<card.OperationCreateCard />)
    const group = scope()
    expect(group, 'a Roughing scope choice in the Geometry section').not.toBeNull()
    expect(screen.getByTestId('opschema-group-geometry').contains(group)).toBe(true)
    const options = within(group!).getAllByRole('radio').map(r => r.textContent)
    expect(options).toEqual(['Clear all stock', 'Around part'])
    // round 6: a new rough on the setup's one solid roughs the whole part
    expect(within(group!).getByRole('radio', { name: 'Clear all stock' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('checkbox', { name: 'Clear all stock' }), 'no unnamed on/off box').toBeNull()
    // the help says what each clears, in the full editor's words
    const help = screen.getByTestId('opschema-params.useStockBoundary-help')
    expect(help.getAttribute('aria-label')).toContain('Roughing scope')
  })

  it('stores the full editor\'s value for each choice and shows the edge overrun only for Clear all stock', () => {
    act(() => card.requestOperationCreate('adaptive_3d'))
    render(<card.OperationCreateCard />)
    expect(scope(), 'a Roughing scope choice').not.toBeNull()
    fireEvent.click(within(scope()!).getByRole('radio', { name: 'Around part' }))
    expect(draftParams().useStockBoundary).toBe(false)
    expect(within(scope()!).getByRole('radio', { name: 'Around part' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByRole('textbox', { name: 'Edge overrun' })).toBeNull()
    fireEvent.click(within(scope()!).getByRole('radio', { name: 'Clear all stock' }))
    expect(draftParams().useStockBoundary).toBe(true)
    expect(screen.getByRole('textbox', { name: 'Edge overrun' })).toBeTruthy()
  })

  it('a stored rough shows its scope, changes it in place and names it in the Geometry summary', () => {
    act(() => card.requestOperationCreate('adaptive_3d'))
    const target = card.editDraft(card.useOperationCreateTarget.getState()!, 'geometrySelections', 'tray')
    const made = card.createFromDraft(target)
    if (!made.ok) throw new Error(made.reason)
    act(() => useCamStore.getState().setActiveOperation(made.id))
    render(<card.OperationPropertiesCard />)
    expect(geometryCaption()).toContain('Clear all stock')
    fireEvent.click(within(scope()!).getByRole('radio', { name: 'Around part' }))
    expect(storedParams().useStockBoundary).toBe(false)
    expect(within(scope()!).getByRole('radio', { name: 'Around part' }).getAttribute('aria-checked')).toBe('true')
    expect(geometryCaption()).toContain('Around part')
  })

  it('the help names both choices and what each clears, in every language', async () => {
    const { resolveMessage } = await import('../../notices')
    const text = resolveMessage('ui2-operation-card-3d.wo3307:help.roughingScope' as never)
    expect(text).toContain('Clear all stock')
    expect(text).toContain('Around part')
    expect(text).toContain('every accessible side')
    for (const lang of ['de', 'es', 'fr']) {
      const mod = await import(`../../i18n/locales/${lang}/ui2-operation-card-3d.wo3307.ts`)
      const words = mod.default as { field: Record<string, string>; help: Record<string, string> }
      expect(words.field.roughingScope, lang).toBeTruthy()
      expect(words.help.roughingScope, lang).toBeTruthy()
      expect(words.field.aroundPart, lang).toBeTruthy()
    }
  })
})
