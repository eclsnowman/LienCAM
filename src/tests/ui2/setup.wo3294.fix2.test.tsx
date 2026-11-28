// @vitest-environment jsdom
// WO-3294 fix round 2 (audit): two Properties-card selection defects, matched to main's cascade.
//   1 The Setup card shows for an actual setup selection only; a layer, nest or geometry folder selection
//     keeps the active setup but must reach that object's own properties (no Setup card).
//   2 A Project row click is forgotten on any selection change: part A, Project, part B, part A shows the
//     Part card, not the Project notes again.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react'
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
    useCamStore.getState().addGeometry(geo('b'))
  })
})
afterEach(cleanup)

describe('Setup card matches an actual setup selection only', () => {
  it('shows after a setup row is selected in the Browser', () => {
    makeSetup()
    const id = state().project.activeSetupId!
    act(() => { state().setSelectedGeometry(null) })
    render(<SetupsSection />)
    fireEvent.click(screen.getByTestId(`browser-row-setup:${id}`))
    expect(card('setup').matches(state())).toBe(true)
  })

  it('does not show for a selected layer', () => {
    makeSetup()
    act(() => { state().setSelectedLayer('layer-1', 'a') })
    expect(card('setup').matches(state())).toBe(false)
  })

  it('does not show for a selected nest', () => {
    makeSetup()
    act(() => { state().setSelectedNest('nest-1') })
    expect(card('setup').matches(state())).toBe(false)
  })

  it('does not show for a selected geometry folder', () => {
    makeSetup()
    let folderId = ''
    act(() => { folderId = state().addGeometryFolder('Fixtures'); state().setSelectedFolder(folderId, 'geometry') })
    expect(card('setup').matches(state())).toBe(false)
  })
})

describe('Project row click is forgotten on any selection change', () => {
  it('part A, Project, part B, part A shows the Part card', async () => {
    // Beds and Project tree: the project is the document tab; its right-click Project info opens the card
    const projectSection = (registration.browserSections ?? []).find(s => s.id === 'setup-setups')!
    const Section = projectSection.Component
    act(() => { state().setSelectedGeometry('a') })
    expect(shown()).toBe('part')
    render(<Section />)
    expect(screen.queryByTestId('browser-row-project')).toBeNull()
    const { BED_COMMANDS } = await import('../../ui2/beds/bedCommands')
    act(() => { void BED_COMMANDS.find(c => c.id === 'project.info')!.run({ workspace: 'setup', target: { kind: 'project' } }) })
    expect(shown()).toBe('project')
    act(() => { state().setSelectedGeometry('b') })
    expect(shown()).toBe('part')
    act(() => { state().setSelectedGeometry('a') })
    expect(shown()).toBe('part')
  })
})
