// @vitest-environment jsdom
// Part editor audit (11-04): a part with a solid picked in Setup (also right after Edit part > Done)
// showed the old "PROPERTIES" form. It now gets a kit card: name, size, Position and Rotation that
// move the part's placement, Edit part as the footer's ghost, Remove in the card's menu.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import type { ImportedGeometry } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')

const state = () => useCamStore.getState()
const zero = { x: 0, y: 0, z: 0 }
const bbox = { min: zero, max: { x: 70, y: 44, z: 15 }, size: { x: 70, y: 44, z: 15 }, center: { x: 35, y: 22, z: 7.5 } }

function modelPart(): void {
  act(() => {
    useCamStore.setState(st => ({ project: { ...st.project,
      modelItems: [...(st.project.modelItems ?? []), { id: 'mi1', name: 'Bracket' } as never],
      modelItemPlacements: [{ modelItemId: 'mi1', position: { x: 10, y: 20, z: 0 }, rotation: zero } as never],
    } }))
    state().addGeometry({
      id: 'body1', name: 'Bracket body', filename: '', type: 'model', format: 'model', loaded: true, modelItemId: 'mi1',
      position: zero, rotation: zero, boundingBox: bbox,
    } as unknown as ImportedGeometry)
    state().setSelectedGeometry('body1')
  })
}

const matching = () => (registration.propertiesCards ?? []).filter(c => c.workspace === 'setup').sort((a, b) => a.order - b.order).filter(c => c.matches(state()))

beforeEach(() => { act(() => { state().closeModal(); state().newProject(); state().setWorkspace('cam') }) })
afterEach(() => { cleanup() })

describe('part editor audit: a part with a solid gets a kit card in Setup', () => {
  it('shows the part card, not the old Properties form', () => {
    modelPart()
    const card = matching()[0]
    expect(card?.kind).toBe('model-part')
    const C = card!.Component
    render(<C />)
    expect(screen.getByTestId('model-part-size').textContent).toContain('70 x 44 x 15')
    expect(within(screen.getByTestId('model-part-name')).getByRole('textbox')).toHaveProperty('value', 'Bracket')
    // Owner 2026-11-08: stale formatting pins follow the kit's current display policy.
    expect(Number((within(screen.getByTestId('model-part-position-x')).getByRole('textbox') as HTMLInputElement).value)).toBe(10)
  })

  it('a typed position moves the part placement; a new name renames the part', () => {
    modelPart()
    const C = matching()[0]!.Component
    render(<C />)
    const x = within(screen.getByTestId('model-part-position-x')).getByRole('textbox')
    fireEvent.change(x, { target: { value: '25' } }); fireEvent.blur(x)
    expect(state().project.modelItemPlacements?.find(p => p.modelItemId === 'mi1')?.position.x).toBe(25)
    const name = within(screen.getByTestId('model-part-name')).getByRole('textbox')
    fireEvent.change(name, { target: { value: 'Bracket B' } }); fireEvent.blur(name)
    expect(state().project.modelItems?.find(m => m.id === 'mi1')?.name).toBe('Bracket B')
  })
})

describe('part editor audit: an older part whose body carries no part id', () => {
  it('still gets the kit card (the shipped Full Suite sample has one)', () => {
    act(() => {
      useCamStore.setState(st => ({ project: { ...st.project, modelItems: [{ id: 'legacy', name: 'Modeled Part' } as never] } }))
      state().addGeometry({ id: 'modelbody:F1', name: 'Extrude F1', filename: '', type: 'model', format: 'model', loaded: true,
        position: zero, rotation: zero, boundingBox: bbox } as unknown as ImportedGeometry)
      state().setSelectedGeometry('modelbody:F1')
    })
    expect(matching()[0]?.kind).toBe('model-part')
    const C = matching()[0]!.Component
    render(<C />)
    expect(within(screen.getByTestId('model-part-name')).getByRole('textbox')).toHaveProperty('value', 'Modeled Part')
  })
})
