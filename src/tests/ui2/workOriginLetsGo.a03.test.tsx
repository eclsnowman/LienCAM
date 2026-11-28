// @vitest-environment jsdom
// A-03 (workflow review rank 9): with the Work origin editor open, clicking Stock 1, a part or an
// operation lit the object in the view but Properties kept showing Work origin, and Escape did
// nothing (the view's Escape command ran first and left the editor open). Now a pick elsewhere
// closes the editor so Properties shows what was picked, and Escape cancels it.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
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
const { clearViewSelection } = await import('../../ui2/view/registration')

const state = () => useCamStore.getState()
function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
  } as ImportedGeometry
}

/** The Setup host and whichever Properties card the shell would draw now. */
function SetupScreen() {
  const Host = (registration.windows ?? []).find(w => w.replaces === 'setup')?.Component
  const card = useCamStore(s => (registration.propertiesCards ?? []).slice().sort((a, b) => a.order - b.order).find(c => c.matches(s)))
  const Card = card?.Component
  return <>{Host && <Host />}{Card && <Card />}</>
}

/** A setup made through the card's Create, then opened in the Work origin editor. */
function openOriginEditor(): string {
  act(() => { state().openModal('new-setup') })
  render(<SetupScreen />)
  fireEvent.click(screen.getByRole('button', { name: /^(ok|create setup)$/i }))
  const id = state().project.activeSetupId!
  act(() => { state().openEditSetup(id) })
  expect(state().activeModal).toBe('edit-setup')
  return id
}

beforeEach(() => {
  act(() => {
    state().newProject()
    state().closeModal()
    state().setWorkspace('cam')
    state().addGeometry(geo('bracket'))
  })
})
afterEach(cleanup)

describe('A-03: the Work origin editor lets go of Properties', () => {
  it('picking a part closes it', () => {
    openOriginEditor()
    act(() => { state().setSelectedGeometry('bracket') })
    // before the fix: still 'edit-setup', so Properties kept the Work origin card
    expect(state().activeModal).toBeNull()
  })

  it('picking the stock closes it', () => {
    const id = openOriginEditor()
    const stockId = state().project.setups.find(s => s.id === id)!.wcs.stockId!
    act(() => { state().setSelectedStock(stockId) })
    expect(state().activeModal).toBeNull()
  })

  it('Escape cancels it', () => {
    openOriginEditor()
    act(() => { void clearViewSelection.run({ workspace: 'setup' } as never) })
    expect(state().activeModal).toBeNull()
  })
})
