// @vitest-environment jsdom
//
// Standard keys in the New UI project workspaces: Ctrl+S, Delete / Backspace, Ctrl+C / V / D, Ctrl+A
// and F did nothing outside the sketch and part editor (Ctrl+S left the browser's Save page dialog).
// The shell's one key listener now takes them (ui2/shell/standardKeys.ts). A key typed in a text field
// is always the field's own.
//
// Real keydown events on the real Ui2Shell, as setupUndoKeys.test.tsx does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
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

vi.mock('../../lib/geometry2dCache', () => typedMock<typeof import('../../lib/geometry2dCache')>({
  cache2DGeometry: vi.fn(async () => {}),
  load2DGeometry: vi.fn(async () => null),
  remove2DGeometry: vi.fn(async () => {}),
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

const { resetStandardKeysClipboard, takeEscapeKey } = await import('../../ui2/shell/standardKeys')

import type { ImportedGeometry, Setup } from '../../types'

const state = () => useCamStore.getState()
const zero = { x: 0, y: 0, z: 0 }
const op = (id: string) => ({ id, name: id, type: 'face', enabled: true, params: {} }) as never

function plainSetup(id: string): Setup {
  return {
    id, name: id,
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, fixtureOffsetOwner: 'setup', origin: { x: 0, y: 0, z: 18 }, stockId: 'plate',
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
    stock: { type: 'rectangular', width: 125, height: 90, depth: 8, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    operations: [op('op-a'), op('op-b')], notes: '',
  } as unknown as Setup
}
const gasket = { id: 'gasket', name: 'gasket', format: 'dxf', stockId: 'plate', position: zero, rotation: zero,
  boundingBox: { min: zero, max: { x: 40, y: 30, z: 0 }, center: { x: 20, y: 15, z: 0 }, size: { x: 40, y: 30, z: 0 } } } as unknown as ImportedGeometry

const ops = () => state().project.setups[0].operations.map(o => o.id)
/** The listener keeps the browser's own action off a key it took: a keydown nobody prevented was not taken. */
const pressed = (init: KeyboardEventInit, target: Element = document.body): boolean => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => { target.dispatchEvent(event) })
  return event.defaultPrevented
}
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })
const mountShell = () => render(<WorkspaceRegistryProvider registry={createDefaultRegistry({ modules: {} })}><Ui2Shell /></WorkspaceRegistryProvider>)

let saves = 0
beforeEach(() => {
  window.history.replaceState(null, '', '/?newui=1')
  setDocumentStorage(new InMemoryDocumentStorage())
  resetDocumentHolder()
  resetStandardKeysClipboard()
  state().newProject()
  useCamStore.setState(st => ({ project: { ...st.project, stocks: [], geometry: [...st.project.geometry, gasket] } }))
  state().addSetup(plainSetup('setup-1'))
  useCamStore.setState(st => ({ project: { ...st.project, activeSetupId: 'setup-1', activeOperationId: 'op-a' }, workspace: 'cam' }))
  saves = 0
  useCamStore.setState({ activeModal: null })
  useCamStore.setState({ saveProjectToFile: async () => { saves++; return {} as never } })
})
afterEach(() => { cleanup(); document.body.innerHTML = ''; delete (window as unknown as Record<string, unknown>).__cncViewport })

const toolpath = () => act(() => { state().setViewerMode('toolpath') })
const simulate = () => act(() => { state().setViewerMode('simulation') })

describe('Ctrl+S saves the project from every workspace', () => {
  it.each([['setup', () => {}], ['toolpath', toolpath], ['simulate', simulate]] as const)('%s: Ctrl+S saves and keeps the browser dialog off', (_n, go) => {
    mountShell(); go()
    expect(pressed({ key: 's', ctrlKey: true })).toBe(true)
    expect(saves).toBe(1)
  })
  it('Cmd+S saves too, and Control has no exception', () => {
    mountShell(); act(() => { useCamStore.setState({ workspace: 'control' }) })
    expect(pressed({ key: 's', metaKey: true })).toBe(true)
    expect(saves).toBe(1)
  })
  it('saves from inside a text field (Save never edits text)', () => {
    mountShell(); const box = document.createElement('input'); document.body.appendChild(box); box.focus()
    expect(pressed({ key: 's', ctrlKey: true }, box)).toBe(true)
    expect(saves).toBe(1)
  })
})

describe('Toolpath and Simulate: Delete, Ctrl+D, Ctrl+C / Ctrl+V on the active operation', () => {
  it.each([['toolpath', toolpath], ['simulate', simulate]] as const)('%s: Delete removes the active operation (one undo step brings it back)', (_n, go) => {
    mountShell(); go()
    expect(pressed({ key: 'Delete' })).toBe(true)
    expect(ops()).toEqual(['op-b'])
    act(() => { state().undo() })
    expect(ops()).toEqual(['op-a', 'op-b'])
  })
  it('Backspace is Delete', () => {
    mountShell(); toolpath()
    expect(pressed({ key: 'Backspace' })).toBe(true)
    expect(ops()).toEqual(['op-b'])
  })
  it('Ctrl+D duplicates it', () => {
    mountShell(); toolpath()
    expect(pressed({ key: 'd', ctrlKey: true })).toBe(true)
    expect(ops()).toHaveLength(3)
  })
  it('Ctrl+C then Ctrl+V pastes a copy of what was copied, even after the selection moved', () => {
    mountShell(); toolpath()
    expect(pressed({ key: 'c', ctrlKey: true })).toBe(true)
    act(() => { useCamStore.setState(st => ({ project: { ...st.project, activeOperationId: 'op-b' } })) })
    expect(pressed({ key: 'v', ctrlKey: true })).toBe(true)
    expect(ops()).toHaveLength(3)
    expect(state().project.setups[0].operations.filter(o => o.name.startsWith('op-a'))).toHaveLength(2)
  })
  it('Ctrl+V with nothing copied does nothing and lets the key through', () => {
    mountShell(); toolpath()
    expect(pressed({ key: 'v', ctrlKey: true })).toBe(false)
    expect(ops()).toHaveLength(2)
  })
  it('with no operation selected Delete does nothing', () => {
    mountShell(); toolpath(); act(() => { useCamStore.setState(st => ({ project: { ...st.project, activeOperationId: null } })) })
    expect(pressed({ key: 'Delete' })).toBe(false)
    expect(ops()).toHaveLength(2)
  })
})

describe('Setup: the picked part', () => {
  it('Delete asks the part-removal question, then removes it', async () => {
    mountShell(); act(() => { state().setSelectedGeometry('gasket') })
    const ask = vi.fn(async () => true)
    useCamStore.setState({ requestConfirm: ask })
    expect(pressed({ key: 'Delete' })).toBe(true)
    await flush()
    expect(ask).toHaveBeenCalledTimes(1)
    expect(state().project.geometry.some(g => g.id === 'gasket')).toBe(false)
  })
  it('a declined question leaves the part', async () => {
    mountShell(); act(() => { state().setSelectedGeometry('gasket') })
    useCamStore.setState({ requestConfirm: vi.fn(async () => false) })
    pressed({ key: 'Backspace' }); await flush()
    expect(state().project.geometry.some(g => g.id === 'gasket')).toBe(true)
  })
  it('Ctrl+D duplicates the part', async () => {
    mountShell(); act(() => { state().setSelectedGeometry('gasket') })
    expect(pressed({ key: 'd', ctrlKey: true })).toBe(true); await flush()
    expect(state().project.geometry.filter(g => g.name.startsWith('gasket'))).toHaveLength(2)
  })
  it('a modeled entry (format model) is never deleted or duplicated by key', async () => {
    mountShell()
    useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry, { ...gasket, id: 'body', name: 'body', format: 'model' } as unknown as ImportedGeometry] } }))
    act(() => { state().setSelectedGeometry('body') })
    const ask = vi.fn(async () => true); useCamStore.setState({ requestConfirm: ask })
    expect(pressed({ key: 'Delete' })).toBe(false)
    expect(pressed({ key: 'd', ctrlKey: true })).toBe(false)
    await flush()
    expect(ask).not.toHaveBeenCalled()
    expect(state().project.geometry.filter(g => g.id === 'body' || g.name.startsWith('body'))).toHaveLength(1)
  })
  it('Ctrl+A never reaches the browser (it would select the whole page)', () => {
    mountShell()
    expect(pressed({ key: 'a', ctrlKey: true })).toBe(true)
  })
  it('F fits the view', () => {
    mountShell(); const fitAll = vi.fn()
    ;(window as unknown as Record<string, unknown>).__cncViewport = { fitAll }
    expect(pressed({ key: 'f' })).toBe(true)
    expect(fitAll).toHaveBeenCalledTimes(1)
    toolpath(); pressed({ key: 'f' }); simulate(); pressed({ key: 'f' })
    expect(fitAll).toHaveBeenCalledTimes(3)
  })
})

describe('never while a text field has the keyboard', () => {
  const fields: Array<[string, () => HTMLElement]> = [
    ['text input', () => Object.assign(document.createElement('input'), { type: 'text' })],
    ['number input', () => Object.assign(document.createElement('input'), { type: 'number' })],
    ['textarea', () => document.createElement('textarea')],
  ]
  it.each(fields)('%s: Delete, Backspace, Ctrl+C / V / D / A, F all stay the field\'s', (_n, make) => {
    mountShell(); toolpath()
    const fitAll = vi.fn(); ;(window as unknown as Record<string, unknown>).__cncViewport = { fitAll }
    const field = make(); document.body.appendChild(field); field.focus()
    for (const init of [{ key: 'Delete' }, { key: 'Backspace' }, { key: 'c', ctrlKey: true }, { key: 'v', ctrlKey: true }, { key: 'd', ctrlKey: true }, { key: 'a', ctrlKey: true }, { key: 'f' }]) {
      expect(pressed(init, field), JSON.stringify(init)).toBe(false)
    }
    expect(ops()).toEqual(['op-a', 'op-b'])
    expect(fitAll).not.toHaveBeenCalled()
  })
  it('a control inside a card that holds a field is the form: Ctrl+D there is not a duplicate', () => {
    mountShell(); toolpath()
    const card = document.createElement('div'); card.setAttribute('data-kit', 'Card')
    const field = document.createElement('input'); const button = document.createElement('button')
    card.append(field, button); document.body.appendChild(card); field.focus()
    expect(pressed({ key: 'Delete' }, button)).toBe(false)
    expect(ops()).toEqual(['op-a', 'op-b'])
    // a Mod chord reads the focused element: the field has it, so the chord is the field's
    expect(pressed({ key: 'd', ctrlKey: true }, field)).toBe(false)
    expect(ops()).toEqual(['op-a', 'op-b'])
  })
  it('an open dialog owns its keys', () => {
    mountShell(); toolpath(); act(() => { useCamStore.setState({ activeModal: 'new-operation' as never }) })
    expect(pressed({ key: 'Delete' })).toBe(false)
    expect(pressed({ key: 'd', ctrlKey: true })).toBe(false)
    expect(ops()).toEqual(['op-a', 'op-b'])
  })
})

describe('Escape closes an open popover first, wherever focus is', () => {
  it('the popover closes first and the selection stays; with none open the key goes on', async () => {
    const { onEscapeClose } = await import('../../components/ui/escapeClosers')
    mountShell(); act(() => { state().setSelectedGeometry('gasket') })
    let open = true
    const off = onEscapeClose(() => { open = false })
    expect(pressed({ key: 'Escape' })).toBe(true)
    expect(open).toBe(false)
    expect(state().viewer.selectedGeometryId).toBe('gasket')
    off()
    // nothing open any more: Escape goes on to the shell's own commands (the view's clear-selection)
    expect(takeEscapeKey({ key: 'Escape' })).toBe(false)
  })
  it('the most recently opened popover closes first, and a dialog keeps its own Escape', async () => {
    const { onEscapeClose } = await import('../../components/ui/escapeClosers')
    mountShell()
    const order: string[] = []
    const a = onEscapeClose(() => { order.push('a') }); const b = onEscapeClose(() => { order.push('b') })
    pressed({ key: 'Escape' }); b(); pressed({ key: 'Escape' })
    expect(order).toEqual(['b', 'a'])
    a()
  })
})

describe('Control and the part editor', () => {
  it('Control: Delete and F do nothing; Ctrl+A is kept from selecting the page', () => {
    mountShell(); act(() => { useCamStore.setState({ workspace: 'control' }) })
    expect(pressed({ key: 'Delete' })).toBe(false)
    expect(pressed({ key: 'f' })).toBe(false)
    expect(pressed({ key: 'a', ctrlKey: true })).toBe(true)
  })
  it('the part editor keeps its own Delete, Ctrl+C / V / D and F (the shell stands aside)', () => {
    mountShell(); act(() => { useCamStore.setState({ workspace: 'part' }) })
    for (const init of [{ key: 'Delete' }, { key: 'c', ctrlKey: true }, { key: 'v', ctrlKey: true }, { key: 'd', ctrlKey: true }, { key: 'f' }]) expect(pressed(init), JSON.stringify(init)).toBe(false)
    expect(pressed({ key: 's', ctrlKey: true })).toBe(true) // but Save is the project's
  })
  it('the part editor: F fits the 3D view, but not while a sketch is open (F is Fillet there)', async () => {
    const { modelPort } = await import('../../ui2/model/modelPort')
    const { sketchSessionStore } = await import('../../components/model3d/workbench/sketchSessionStore')
    mountShell(); act(() => { useCamStore.setState({ workspace: 'part' }) })
    const fitView = vi.fn()
    const port = modelPort()
    const spy = vi.spyOn(port, 'actions', 'get').mockReturnValue({ fitView } as never)
    expect(pressed({ key: 'f' })).toBe(true)
    expect(fitView).toHaveBeenCalledTimes(1)
    const open = vi.spyOn(sketchSessionStore, 'getState').mockReturnValue({ active: true } as never)
    expect(pressed({ key: 'f' })).toBe(false)
    expect(fitView).toHaveBeenCalledTimes(1)
    open.mockRestore(); spy.mockRestore()
  })
})
