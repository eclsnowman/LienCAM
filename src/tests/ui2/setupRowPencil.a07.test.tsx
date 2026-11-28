// @vitest-environment jsdom
// Workflow review A-07: the Setup row's pencil, labelled Edit, and a double-click both opened the
// Work origin editor, while a plain click showed the setup. Now the pencil renames the setup in
// place, a double-click shows the setup's panel, and the Work origin row keeps the origin editor.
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
// the registry first: it collects the lane's registration, which in turn reads the registry
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
/** The Setup host and its Work origin card, as the shell mounts them (window + Properties card). */
const SetupHost = () => <><SetupDialog /><SetupFormCard /></>
const { SetupsSection } = await import('../../ui2/setup/sections')
const { browserFrame } = await import('../../ui2/browser/frameState')

function geo(id: string): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
  } as ImportedGeometry
}
const state = () => useCamStore.getState()
const card = (kind: string) => (registration.propertiesCards ?? []).find(c => c.kind === kind)!
/** The first card the shell would draw for the current state (it takes the first match in order). */
const shown = () => (registration.propertiesCards ?? []).slice().sort((a, b) => a.order - b.order).find(c => c.matches(state()))?.kind

function makeSetup(): void {
  act(() => { state().openModal('new-setup') })
  render(<SetupHost />)
  fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
  cleanup()
}

beforeEach(() => {
  act(() => {
    browserFrame.reset()
    useCamStore.getState().newProject()
    useCamStore.getState().closeModal()
    useCamStore.getState().setWorkspace('cam')
    useCamStore.getState().addGeometry(geo('a'))
  })
})
afterEach(cleanup)

describe('A-07 the setup row: the pencil renames, a double-click opens the setup', () => {
  it('the pencil is Rename and opens the name field, not the Work origin editor', () => {
    makeSetup()
    const id = state().project.activeSetupId!
    act(() => { state().setSelectedGeometry(null) })
    render(<SetupsSection />)
    const row = screen.getByTestId(`browser-row-setup:${id}`)
    fireEvent.click(within(row).getByRole('button', { name: 'Rename' }))
    expect(state().activeModal).not.toBe('edit-setup')
    expect(screen.getByRole('textbox')).toBeTruthy()
    void card
  })

  it('a double-click shows the setup panel, not the Work origin editor', () => {
    makeSetup()
    const id = state().project.activeSetupId!
    act(() => { state().setSelectedGeometry('a') })
    render(<SetupsSection />)
    fireEvent.doubleClick(screen.getByTestId(`browser-row-setup:${id}`))
    expect(state().activeModal).not.toBe('edit-setup')
    expect(shown()).toBe('setup')
  })
})
