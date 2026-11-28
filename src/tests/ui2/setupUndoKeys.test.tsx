// @vitest-environment jsdom
//
// Setup undo keys: in the New UI, Ctrl+Z after moving a part in Setup did nothing, although the
// app bar's Undo was ready. The classic window takes these keys in its top toolbar, which the New
// UI does not mount; only the part editor had its own. The New UI shell now owns Ctrl+Z, Ctrl+Y and
// Ctrl+Shift+Z for the project history, through the same step the app bar's buttons take.
//
// The key route here is the shipped one: the real Ui2Shell is rendered (its panels stood in, as in
// the other shell tests) and a real keydown goes to the document, where the shell's one shortcut
// listener reads it. The move is the gizmo release's own store write (Viewport's drag-end commit calls
// updateGeometryTransform); the live drag itself is in src/tests/evidence/setup-undo-keys/.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: el } = await import('react')
  const { typedMock: tm } = await import('../support/typedMock')
  const stand = (id: string) => () => el('div', { 'data-testid': id })
  return tm<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => el('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: stand('host-viewport'),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: () => el('div', { 'data-testid': 'host-windows' }),
    useAppWiring: () => {},
  })
})
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

// jsdom's localStorage is broken under vitest's node launch flags (same shim as the D3 test).
const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { useCamStore } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { WorkspaceRegistryProvider, createDefaultRegistry } = await import('../../ui2/registry')
const { Ui2Shell } = await import('../../ui2/shell')
const { PartLinkCard } = await import('../../ui2/setup/objectCards')
const { SETUP_COMMANDS } = await import('../../ui2/setup/commands')
const { historyChord, isTextEntry } = await import('../../ui2/shell/undoKeys')
const { GcodeEditor } = await import('../../components/gcode/GcodeEditor')
const { useState } = await import('react')

/** The G-code editor as a host mounts it: it owns its text and its own undo. */
function GcodeHost() {
  const [text, setText] = useState('G0 X0\nG1 X1 F100\nM30')
  return <><GcodeEditor value={text} onChange={setText} testId="ed" /><output data-testid="ed-host-text">{text}</output></>
}

import type { ImportedGeometry, Setup } from '../../types'

const state = () => useCamStore.getState()
const zero = { x: 0, y: 0, z: 0 }

function plainSetup(id: string): Setup {
  return {
    id, name: id,
    wcs: {
      id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, fixtureOffsetOwner: 'setup',
      origin: { x: 0, y: 0, z: 18 }, stockId: 'plate',
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: { type: 'rectangular', width: 125, height: 90, depth: 8, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    operations: [], notes: '',
  } as unknown as Setup
}

const plate = { id: 'fixture-plate', name: 'fixture-plate', format: 'stl', stockId: 'plate', position: { x: 0, y: 0, z: -8 }, rotation: zero,
  boundingBox: { min: zero, max: { x: 121, y: 86, z: 8 }, center: { x: 60.5, y: 43, z: 4 }, size: { x: 121, y: 86, z: 8 } } } as unknown as ImportedGeometry

const gasket = { ...plate, id: 'gasket', name: 'gasket', format: 'dxf', position: zero,
  boundingBox: { min: zero, max: { x: 40, y: 30, z: 0 }, center: { x: 20, y: 15, z: 0 }, size: { x: 40, y: 30, z: 0 } } } as unknown as ImportedGeometry

function seed(): void {
  useCamStore.setState(st => ({ project: { ...st.project,
    stocks: [{ id: 'plate', name: 'Stock 1', mode: 'explicit', position: zero, bounds: { size: { x: 125, y: 90, z: 8 } } } as never],
    geometry: [...st.project.geometry, plate, gasket],
  } }))
  state().addSetup(plainSetup('setup-1'))
  // as the fixture plate example: the setup stores no links, so it reads its parts at their scene
  // pose (the card's X, Y, Z are the part's own); with no stock row every part row is in it
  useCamStore.setState(st => ({ project: { ...st.project, activeSetupId: 'setup-1', stocks: [],
    setups: st.project.setups.map(x => { const { partLinks: _stored, ...rest } = x; return rest as Setup }) }, workspace: 'cam' }))
  state().setSelectedGeometry('fixture-plate')
}

const geo = () => state().project.geometry.find(g => g.id === 'fixture-plate')!
/** What a Move gizmo drag writes on release (Viewport's handlePartTransformChange for a part row). */
const dragTo = (z: number) => act(() => { state().updateGeometryTransform('fixture-plate', { ...geo().position, z }, { ...geo().rotation }) })
const key = (init: KeyboardEventInit, target: Element = document.body) => act(() => { fireEvent.keyDown(target, init) })
const cardZ = () => (screen.getByTestId('link-card-pos-z').querySelector('input') ?? screen.getByTestId('link-card-pos-z')) as HTMLInputElement

function mountShell(withCard: boolean) {
  return render(
    <WorkspaceRegistryProvider registry={createDefaultRegistry({ modules: {} })}>
      <Ui2Shell />
      {withCard && <PartLinkCard />}
    </WorkspaceRegistryProvider>,
  )
}

beforeEach(() => {
  window.history.replaceState(null, '', '/?newui=1')
  setDocumentStorage(new InMemoryDocumentStorage())
  resetDocumentHolder()
  state().newProject()
  seed()
})
afterEach(() => cleanup())

describe('Setup: Ctrl+Z undoes a part move in the New UI', () => {
  it('card open: drag-move, Ctrl+Z puts the part back and the card follows; Ctrl+Y and Ctrl+Shift+Z redo', () => {
    mountShell(true)
    expect(cardZ().value).toMatch(/^-8(\.00)?$/)
    dragTo(30.53)
    expect(geo().position.z).toBeCloseTo(30.53)
    expect(cardZ().value).toMatch(/^30\.53$/)
    key({ key: 'z', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(-8)
    expect(cardZ().value).toMatch(/^-8(\.00)?$/)
    expect(screen.getByTestId('link-card')).toBeTruthy()
    key({ key: 'y', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(30.53)
    key({ key: 'z', ctrlKey: true })
    key({ key: 'Z', ctrlKey: true, shiftKey: true })
    expect(geo().position.z).toBeCloseTo(30.53)
    expect(cardZ().value).toMatch(/^30\.53$/)
  })

  it('card closed: drag-move, Ctrl+Z puts the part back; Cmd+Z works the same', () => {
    mountShell(false)
    expect(screen.queryByTestId('link-card')).toBeNull()
    dragTo(30.53)
    key({ key: 'z', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(-8)
    key({ key: 'y', ctrlKey: true })
    dragTo(12)
    key({ key: 'z', metaKey: true })
    expect(geo().position.z).toBeCloseTo(30.53)
  })

  it('one press is one step: two moves need two presses', () => {
    mountShell(false)
    dragTo(10)
    dragTo(20)
    key({ key: 'z', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(10)
    key({ key: 'z', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(-8)
  })

  it('inside a text field Ctrl+Z is the field\'s own: the project is left alone', () => {
    mountShell(true)
    dragTo(30.53)
    const field = cardZ()
    field.focus()
    key({ key: 'z', ctrlKey: true }, field)
    expect(geo().position.z).toBeCloseTo(30.53)
    // a focused checkbox does not take text: the project's undo answers there
    const box = document.createElement('input'); box.type = 'checkbox'; document.body.appendChild(box); box.focus()
    key({ key: 'z', ctrlKey: true }, box)
    expect(geo().position.z).toBeCloseTo(-8)
    box.remove()
  })

  it('the part editor\'s own key owner stops the press first: it is not a second undo', () => {
    mountShell(false)
    dragTo(10)
    dragTo(20)
    // what SolidsWorkbenchPage's capture-phase owner does with a Ctrl+Z it takes
    const claim = (e: KeyboardEvent) => { e.preventDefault(); e.stopImmediatePropagation() }
    window.addEventListener('keydown', claim, { capture: true })
    try { key({ key: 'z', ctrlKey: true }) } finally { window.removeEventListener('keydown', claim, { capture: true }) }
    expect(geo().position.z).toBeCloseTo(20)
  })

  it('a card button that was just pressed (Flip: Over X) does not hold the key: Ctrl+Z undoes', () => {
    mountShell(true)
    const before = JSON.stringify(state().project.setups[0].partLinks)
    const overX = (screen.getByTestId('link-card-turn').querySelector('[data-value="x"]') ?? screen.getByRole('radio', { name: 'Over X' })) as HTMLElement
    overX.focus()
    fireEvent.click(overX)
    expect(JSON.stringify(state().project.setups[0].partLinks)).not.toBe(before)
    key({ key: 'z', ctrlKey: true }, overX)
    expect(JSON.stringify(state().project.setups[0].partLinks)).toBe(before)
  })

  it('focus in the G-code editor: Ctrl+Z / Ctrl+Y step the editor\'s text, never the project', () => {
    render(
      <WorkspaceRegistryProvider registry={createDefaultRegistry({ modules: {} })}>
        <Ui2Shell />
        <GcodeHost />
      </WorkspaceRegistryProvider>,
    )
    dragTo(30.53)
    const area = screen.getByTestId('ed-text') as HTMLTextAreaElement
    area.focus()
    act(() => { fireEvent.change(area, { target: { value: 'G0 X0\nG1 X1 F100\nM0\nM30' } }) })
    expect(screen.getByTestId('ed-host-text').textContent).toBe('G0 X0\nG1 X1 F100\nM0\nM30')
    key({ key: 'z', ctrlKey: true }, area)
    expect(screen.getByTestId('ed-host-text').textContent).toBe('G0 X0\nG1 X1 F100\nM30')
    expect(geo().position.z).toBeCloseTo(30.53)
    key({ key: 'y', ctrlKey: true }, area)
    expect(screen.getByTestId('ed-host-text').textContent).toBe('G0 X0\nG1 X1 F100\nM0\nM30')
    expect(geo().position.z).toBeCloseTo(30.53)
    // focus back on the page: the project's undo answers again
    area.blur()
    key({ key: 'z', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(-8)
  })

  it('the shell keeps one keydown listener: the history keys ride the shortcut listener', () => {
    const added = vi.spyOn(window, 'addEventListener')
    const addedDoc = vi.spyOn(document, 'addEventListener')
    try {
      mountShell(false)
      // The Escape-only long-job cancel listener never sees the history keys.
      const keydowns = [...added.mock.calls, ...addedDoc.mock.calls]
        .filter(c => c[0] === 'keydown' && !String(c[1]).includes('cancelLongJobOnEscape'))
      expect(keydowns.length).toBe(1)
    } finally { added.mockRestore(); addedDoc.mockRestore() }
  })

  it('the part editor keeps its own history: in the part workspace the shell does not step the project', () => {
    mountShell(false)
    dragTo(10)
    act(() => { useCamStore.setState({ workspace: 'part' }) })
    key({ key: 'z', ctrlKey: true })
    expect(geo().position.z).toBeCloseTo(10)
  })

  it('Drop to floor, Lay on face (a drawing laid flat) and Flip are each one Ctrl+Z', () => {
    mountShell(true)
    dragTo(30.53)
    const run = (id: string) => act(() => { SETUP_COMMANDS.find(c => c.id === id)!.run({} as never) })
    // Flip on the card (Over X): the link's turn
    const turnBefore = JSON.stringify(state().project.setups[0].partLinks)
    fireEvent.click(screen.getByTestId('link-card-turn').querySelector('[data-value="x"]') ?? screen.getByRole('radio', { name: 'Over X' }))
    expect(JSON.stringify(state().project.setups[0].partLinks)).not.toBe(turnBefore)
    key({ key: 'z', ctrlKey: true })
    expect(JSON.stringify(state().project.setups[0].partLinks)).toBe(turnBefore)
    // Drop to floor and Lay on face on a 3D part go through the view (gizmo math); the live walk
    // proves those. A drawing is laid flat by the store, so it is checked here.
    act(() => { state().setSelectedGeometry('gasket') })
    for (const id of ['setup.place.dropToFloor', 'setup.place.layOnFace']) {
      const before = JSON.stringify(state().project.setups)
      run(id)
      expect(JSON.stringify(state().project.setups), id).not.toBe(before)
      key({ key: 'z', ctrlKey: true })
      expect(JSON.stringify(state().project.setups), id).toBe(before)
    }
  })
})

describe('the chord rule', () => {
  it('reads Ctrl/Cmd+Z as undo and Ctrl+Y, Ctrl+Shift+Z as redo; Alt or a plain Z is nothing', () => {
    const k = (key: string, m: Partial<KeyboardEvent> = {}) => historyChord({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...m })
    expect(k('z', { ctrlKey: true })).toBe('undo')
    expect(k('z', { metaKey: true })).toBe('undo')
    expect(k('Z', { ctrlKey: true, shiftKey: true })).toBe('redo')
    expect(k('y', { ctrlKey: true })).toBe('redo')
    expect(k('z')).toBeNull()
    expect(k('z', { ctrlKey: true, altKey: true })).toBeNull()
    expect(k('y', { ctrlKey: true, shiftKey: true })).toBeNull()
  })

  it('text entry is a text input, a textarea or editable content', () => {
    const el = (html: string) => { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild }
    expect(isTextEntry(el('<input>'))).toBe(true)
    expect(isTextEntry(el('<input type="number">'))).toBe(true)
    expect(isTextEntry(el('<textarea></textarea>'))).toBe(true)
    expect(isTextEntry(el('<input type="checkbox">'))).toBe(false)
    expect(isTextEntry(el('<button></button>'))).toBe(false)
    expect(isTextEntry(document.body)).toBe(false)
  })
})
