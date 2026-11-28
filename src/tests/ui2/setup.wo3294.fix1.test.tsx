// @vitest-environment jsdom
// WO-3294 fix round 1 (audit): three functions the New UI lost against main.
//   1 Move and Rotate are offered for any selected geometry (workholding, DXF, SVG, sketch), as main's
//     viewport toolbar does; Drop to floor, Lay on face and Settle stay off for flat (DXF, SVG, DWG) parts only.
//   2 Gizmo, drag to a point off the stock corner, Done, Save stores that point as a manual origin
//     (not a stock_corner binding that would re-derive it).
//   3 The Project notes are reachable: a Project row in the Browser selects them, the Project card shows
//     while that selection stands, and any other selection takes the Properties card back.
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
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { SetupDialog } = await import('../../ui2/setup/SetupDialog')
const { SetupFormCard } = await import('../../ui2/setup/SetupFormCard')
/** The Setup host and its Work origin card, as the shell mounts them (window + Properties card). */
const SetupHost = () => <><SetupDialog /><SetupFormCard /></>
const { browserFrame } = await import('../../ui2/browser/frameState')

function geo(id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name: id, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    ...extra,
  } as ImportedGeometry
}
const state = () => useCamStore.getState()
const command = (id: string) => SETUP_COMMANDS.find(c => c.id === id)!
const ready = (id: string) => command(id).availability({} as never).ready

beforeEach(() => {
  act(() => {
    browserFrame.reset()
    useCamStore.getState().newProject()
    useCamStore.getState().closeModal()
    useCamStore.getState().setWorkspace('cam')
  })
})
afterEach(() => {
  cleanup()
  delete (window as unknown as Record<string, unknown>).__cncViewport
})

describe('Place group follows the viewport toolbar of main', () => {
  it('offers Move and Rotate for a workholding body, a DXF drawing, an SVG drawing and a sketch', () => {
    const cases: Partial<ImportedGeometry>[] = [{ workholding: true }, { format: 'dxf' }, { format: 'svg' }, { format: 'sketch' }]
    cases.forEach((extra, i) => {
      const id = `g${i}`
      act(() => { state().addGeometry(geo(id, extra)); state().setSelectedGeometry(id) })
      expect(ready('setup.place.move'), `Move for ${JSON.stringify(extra)}`).toBe(true)
      expect(ready('setup.place.rotate'), `Rotate for ${JSON.stringify(extra)}`).toBe(true)
    })
  })

  // Design parts D3 (the owner 10-31: a 2D part is not a lesser part; move and settle work on it in
  // Setup): Drop to floor, Lay on face and Settle are on for a flat drawing too (they lay it flat).
  it('keeps Drop to floor, Lay on face and Settle on for a flat drawing and a workholding body, off with nothing selected', () => {
    // Review A-17 (repin, rule 7): on a drawing that already lies flat the three did nothing and said
    // nothing; they are now off and say so. A drawing that is not lying flat keeps them on, as before.
    act(() => { state().addGeometry(geo('flat', { format: 'dxf', rotation: { x: 90, y: 0, z: 0 } })); state().setSelectedGeometry('flat') })
    for (const id of ['setup.place.dropToFloor', 'setup.place.layOnFace', 'setup.place.settle']) expect(ready(id), id).toBe(true)
    act(() => { state().addGeometry(geo('lying', { format: 'dxf' })); state().setSelectedGeometry('lying') })
    for (const id of ['setup.place.dropToFloor', 'setup.place.layOnFace', 'setup.place.settle']) expect(ready(id), id).toBe(false)
    act(() => { state().addGeometry(geo('holder', { workholding: true })); state().setSelectedGeometry('holder') })
    for (const id of ['setup.place.dropToFloor', 'setup.place.layOnFace', 'setup.place.settle']) expect(ready(id), id).toBe(true)
    act(() => { state().setSelectedGeometry(null) })
    expect(ready('setup.place.move')).toBe(false)
    expect(ready('setup.place.settle')).toBe(false)
  })
})

describe('Setup card gizmo keeps the manual origin', () => {
  it('stores the dragged point as a manual origin after Done and Create', () => {
    let drag: ((p: { x: number; y: number; z: number }) => void) | null = null
    ;(window as unknown as Record<string, unknown>).__cncViewport = {
      enterWCSGizmoMode: (_origin: unknown, cb: (p: { x: number; y: number; z: number }) => void) => { drag = cb },
      exitWCSGizmoMode: () => {}, setWCSOrigin: () => {},
    }
    act(() => { state().addGeometry(geo('p1')) })
    render(<SetupHost />)
    act(() => { state().openModal('new-setup') })
    fireEvent.click(screen.getByTestId('setup-origin-mode-gizmo'))
    expect(screen.getByTestId('setup-gizmo-banner')).toBeTruthy()
    expect(drag).not.toBeNull()
    act(() => { drag!({ x: 12.5, y: 7.25, z: 3 }) })
    fireEvent.click(screen.getByTestId('setup-gizmo-done'))
    fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
    const saved = state().project.setups.at(-1)!
    expect(saved.wcs.originBinding?.kind).toBe('manual')
    expect(saved.wcs.origin).toMatchObject({ x: 12.5, y: 7.25, z: 3 })
  })
})

describe('Project notes are reachable', () => {
  it("the project tab's Project info selects the notes card, and any other selection takes the Properties card back", async () => {
    act(() => { state().addGeometry(geo('p1')) })
    // Beds and Project tree: the project is the document tab; its right-click Project info opens the card
    const section = (registration.browserSections ?? []).find(s => s.id === 'setup-setups')
    expect(section, 'the Setup tree is registered').toBeDefined()
    const card = (registration.propertiesCards ?? []).find(c => c.kind === 'project')
    expect(card, 'a Project card is registered').toBeDefined()
    const Section = section!.Component
    render(<Section />)
    expect(card!.matches(state())).toBe(false)
    expect(screen.queryByTestId('browser-row-project')).toBeNull()
    const { BED_COMMANDS } = await import('../../ui2/beds/bedCommands')
    act(() => { void BED_COMMANDS.find(c => c.id === 'project.info')!.run({ workspace: 'setup', target: { kind: 'project' } }) })
    expect(card!.matches(state())).toBe(true)
    act(() => { state().setSelectedGeometry('p1') })
    expect(card!.matches(state())).toBe(false)
  })

  it('the Project card edits the project name and notes', () => {
    const card = (registration.propertiesCards ?? []).find(c => c.kind === 'project')
    expect(card, 'a Project card is registered').toBeDefined()
    const Card = card!.Component
    render(<Card />)
    const notes = screen.getByTestId('project-notes')
    fireEvent.change(notes, { target: { value: 'Soft jaws, 3 mm sheet' } })
    expect(state().project.notes).toBe('Soft jaws, 3 mm sheet')
  })
})
