// @vitest-environment jsdom
// Review rank 74 (A-26):
//   1 Looking at a setup always showed Cancel and OK. A Setup card now shows them only once it has
//     changed something; its edits already apply as you type.
//   2 A picked layer showed the old Properties form. It now gets a kit card: Name, Colour, Loops and
//     Locked rows that apply at once, Edit part as the footer's ghost, Delete in the card's menu.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry, Setup } from '../../types'
import { shown } from '../support/oneOpenSection'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { addAutoStockRow, setPartStock } = await import('../../store/slices/setup')
const { useClampUi } = await import('../../components/workholding/ClampEditor')

const state = () => useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const bbox = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 0 }, size: { x: 40, y: 20, z: 0 }, center: { x: 20, y: 10, z: 0 } }

function job(): void {
  act(() => {
    state().addGeometry({
      id: 'plate', name: 'Plate', filename: 'plate.dxf', type: 'sketch', format: 'dxf', loaded: true, ...pose, boundingBox: bbox,
      layers2d: [{ id: 'L1', name: 'Outline', color: '#00ffff', visible: true }],
      loops: [{ id: 'p1', layerId: 'L1', points: [], closed: true }, { id: 'p2', layerId: 'L1', points: [], closed: true }],
    } as unknown as ImportedGeometry)
    const stockId = addAutoStockRow(n => `Auto Stock ${n}`)
    setPartStock('plate', stockId)
    const setup = { id: 'sa', name: 'Setup A', wcs: { label: 'G54', stockId }, stock: {}, operations: [], notes: '',
      partLinks: [{ id: 'sa-plate', partId: 'plate', partKind: 'geometry', pose, turn: 'none' }] } as unknown as Setup
    useCamStore.setState(st => ({ project: { ...st.project, setups: [setup], activeSetupId: 'sa' } }))
  })
}

const shownCard = () => (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).find(c => c.matches(state()))
const footerButtons = (testId: string) => [...screen.getByTestId(testId).querySelectorAll('.kit-card-footer button')].map(b => b.textContent?.trim())

beforeEach(() => {
  act(() => { state().closeModal(); state().newProject(); state().setWorkspace('cam'); useClampUi.getState().selectClamp(null) })
})
afterEach(() => { cleanup() })

describe('A-26: a card you only look at has no Cancel or OK', () => {
  it('the Setup card shows Cancel and OK only after a change', () => {
    job()
    const card = shownCard()
    expect(card?.kind).toBe('setup')
    const C = card!.Component
    render(<C />)
    expect(footerButtons('setup-card')).toEqual(['Edit work origin'])
    const input = within(shown('setup-card-name')).getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Setup A2' } }); fireEvent.blur(input)
    expect(state().project.setups[0].name).toBe('Setup A2')
    expect(footerButtons('setup-card')).toEqual(['Edit work origin', 'Cancel', 'OK'])
  })
})

describe('A-26: a change from elsewhere is not the card\'s change', () => {
  it('a part back from Design re-bakes and its stock follows: no Cancel or OK until the operator acts', () => {
    job()
    const C = shownCard()!.Component
    render(<C />)
    // what a Discard or Done leaves behind a moment later: new setups / stocks / geometry arrays
    act(() => {
      useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(x => ({ ...x })),
        stocks: [...(st.project.stocks ?? [])], geometry: st.project.geometry.map(g => ({ ...g })) } }))
    })
    expect(footerButtons('setup-card')).toEqual(['Edit work origin'])
    // and Cancel after a real edit goes back to the settled project, not to the one before the re-bake
    const input = within(shown('setup-card-name')).getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Setup A2' } }); fireEvent.blur(input)
    expect(footerButtons('setup-card')).toEqual(['Edit work origin', 'Cancel', 'OK'])
  })
})

describe('A-26: a part placed in a setup', () => {
  it('its card shows Cancel and OK only after a change (it always showed them, also right after Edit part > Done)', () => {
    job()
    act(() => { state().setSelectedGeometry('plate') })
    const card = shownCard()
    expect(card?.kind).toBe('part-link')
    const C = card!.Component
    render(<C />)
    const footer = () => [...document.querySelectorAll('.kit-card-footer button')].map(b => b.textContent?.trim())
    expect(footer()).not.toContain('Cancel')
    expect(footer()).not.toContain('OK')
  })
})

describe('A-26: a picked layer gets a kit card', () => {
  it('shows the layer in property rows that apply at once, with no Cancel or OK', () => {
    job()
    act(() => { state().setSelectedLayer('L1', 'plate') })
    const card = shownCard()
    expect(card?.kind).toBe('layer')
    const C = card!.Component
    render(<C />)
    expect(screen.getByTestId('layer-card-tag').textContent).toBe('Plate')
    expect(screen.getByTestId('layer-card-loops').textContent).toBe('2')
    expect(screen.getByTestId('layer-card-colour').textContent).toContain('#00ffff')
    const name = within(screen.getByTestId('layer-card-name')).getByRole('textbox')
    fireEvent.change(name, { target: { value: 'Holes' } }); fireEvent.blur(name)
    expect(state().project.geometry[0].layers2d?.[0].name).toBe('Holes')
    fireEvent.click(screen.getByTestId('layer-card-locked').querySelector('button, input') ?? screen.getByTestId('layer-card-locked'))
    expect(state().project.geometry[0].layers2d?.[0].locked).toBe(true)
    expect(footerButtons('layer-card')).not.toContain('Cancel')
    expect(footerButtons('layer-card')).not.toContain('OK')
  })
})
