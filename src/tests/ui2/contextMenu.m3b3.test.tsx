// @vitest-environment jsdom
// M3 (B3): the New UI right-click menus. Commands declare the object kinds they apply to and the
// registry answers which entries a right-click offers; one kit ContextMenu draws them; a row or the
// 3D view opens it through useRowMenu / useViewMenu. Every entry runs the store action the shipped
// tree runs for the same press.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { gearStateIn } from '../../lib/project/beds'
import { render, screen, cleanup, act, fireEvent, within } from '@testing-library/react'
import { useState } from 'react'
import type { ImportedGeometry, Operation, Setup, WorkholdingDefinition, WorkholdingInstance } from '../../types'
import type { MenuTarget } from '../../ui2/registry/types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { dialogStack } = await import('../../commands')
const { makeStock, makeWcs } = await import('../post/helpers')
const jaws = import.meta.glob('../../ui2/context-menu/closeJaws.ts', { eager: true })['../../ui2/context-menu/closeJaws.ts'] as typeof import('../../ui2/context-menu/closeJaws') | undefined
const { createDefaultRegistry, createWorkspaceRegistry, RegistryConflictError, WorkspaceRegistryProvider, workspaceRegistry } = await import('../../ui2/registry')
// the lane's modules load guarded, so a build without them fails each case at its first assertion
const found = import.meta.glob(['../../ui2/context-menu/index.ts', '../../ui2/context-menu/registration.tsx', '../../ui2/context-menu/ContextMenuHost.tsx'], { eager: true })
const laneReg = (found['../../ui2/context-menu/registration.tsx'] ?? null) as typeof import('../../ui2/context-menu/registration') | null
const laneHost = (found['../../ui2/context-menu/ContextMenuHost.tsx'] ?? null) as typeof import('../../ui2/context-menu/ContextMenuHost') | null
const lane = (found['../../ui2/context-menu/index.ts'] ?? null) as typeof import('../../ui2/context-menu') | null
const { registration } = laneReg ?? ({} as NonNullable<typeof laneReg>)
const { ContextMenuHost } = laneHost ?? ({} as NonNullable<typeof laneHost>)
const { contextMenu, quickAccessPins, useRowMenu, useViewMenu, QUICK_ACCESS_KEY, useRenameRequest, objectKeyOf } = lane ?? ({} as NonNullable<typeof lane>)

/** The lane is in the build: its modules load and the registry answers objectMenu(). */
function need(): void {
  expect(lane !== null && laneReg !== null && laneHost !== null, 'the right-click menus (src/ui2/context-menu) are in the build').toBe(true)
  expect(typeof createWorkspaceRegistry().objectMenu, 'the registry answers objectMenu()').toBe('function')
}

const state = () => useCamStore.getState()

function part(id: string, name: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } },
    ...extra,
  } as ImportedGeometry
}

const VISE: WorkholdingDefinition = { id: 'def-vise', revision: 1, name: 'Vise 1', kind: 'vise', components: [] }
const CLAMP: WorkholdingDefinition = { id: 'def-clamp', revision: 1, name: 'Toe clamp 1', kind: 'clamp', components: [] }
const instance = (id: string, definitionId: string): WorkholdingInstance => ({
  id, definitionId, definitionRevision: 1, setupScope: { kind: 'all' },
  worldPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, jointValuesMm: {},
} as WorkholdingInstance)

function seed(): { setupId: string; opId: string } {
  act(() => {
    state().newProject()
    state().setWorkspace('cam')
    state().addGeometry(part('bracket', 'Bracket'))
    state().addSetup({ id: 's1', name: 'Setup A', wcs: makeWcs({ id: 'wcs-s1', label: 'G54', fixtureOffset: 54 }), stock: makeStock(), notes: '', operations: [] } as unknown as Setup)
  })
  const setupId = 's1'
  const op = { id: 'op-1', name: 'Face top', type: 'face', enabled: true } as unknown as Operation
  act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        setups: s.project.setups.map((st, i) => (i === 0 ? { ...st, operations: [op] } : st)),
        workholding: { definitions: [VISE, CLAMP], instances: [instance('vise-1', 'def-vise'), instance('clamp-1', 'def-clamp')] },
      },
    }))
  })
  return { setupId, opId: 'op-1' }
}

function Row({ target, label }: { target: MenuTarget; label: string }) {
  return <div tabIndex={0} data-testid="row" {...useRowMenu(target)}>{label}</div>
}

function mount(target: MenuTarget) {
  return render(
    <WorkspaceRegistryProvider registry={workspaceRegistry}>
      <Row target={target} label="row" />
      <ContextMenuHost />
    </WorkspaceRegistryProvider>,
  )
}

const openOn = () => { fireEvent.contextMenu(screen.getByTestId('row'), { clientX: 120, clientY: 80 }) }
const menu = () => screen.getByRole('menu')
const entries = () => within(menu()).getAllByRole('menuitem').map(el => el.querySelector('.kit-ctxmenu-label')?.textContent)

beforeEach(() => { mem.clear(); quickAccessPins?.reload() })
afterEach(() => { act(() => contextMenu?.close()); cleanup(); vi.restoreAllMocks() })

describe('object commands in the registry', () => {
  it('lists the entries that apply to a kind, band by band then by order, in the workspaces they name', () => {
    need()
    const registry = createWorkspaceRegistry()
    const run = vi.fn()
    registry.register({
      owner: 'lane-a',
      objectCommands: [
        { id: 'a.remove', labelKey: 'ui2-context-menu.m3b3:remove', appliesTo: ['setup'], section: 'remove', order: 10, run },
        { id: 'a.edit', labelKey: 'ui2-context-menu.m3b3:editSetup', appliesTo: ['setup', 'bed'], section: 'act', order: 20, run },
        { id: 'a.toolpathOnly', labelKey: 'ui2-context-menu.m3b3:generate', appliesTo: ['setup'], workspace: 'toolpath', section: 'act', order: 5, run },
      ],
    })
    registry.register({ owner: 'lane-b', objectCommands: [{ id: 'b.first', labelKey: 'ui2-context-menu.m3b3:makeActive', appliesTo: ['setup'], section: 'act', order: 10, run }] })
    const ids = (w: 'setup' | 'toolpath', kind: MenuTarget) => registry.objectMenu(kind, w).map(c => c.id)
    expect(ids('setup', { kind: 'setup', setupId: 's' })).toEqual(['b.first', 'a.edit', 'a.remove'])
    expect(ids('toolpath', { kind: 'setup', setupId: 's' })).toEqual(['a.toolpathOnly', 'b.first', 'a.edit', 'a.remove'])
    expect(ids('setup', { kind: 'bed', bedId: 'bed-1' })).toEqual(['a.edit'])
    expect(ids('setup', { kind: 'operation', setupId: 's', operationId: 'o' })).toEqual([])
  })

  it('refuses a second holder of an object command id, adding nothing', () => {
    need()
    const registry = createWorkspaceRegistry()
    const spec = { id: 'x.y', labelKey: 'ui2-context-menu.m3b3:remove', appliesTo: ['setup'], section: 'remove', order: 1, run: () => {} } as const
    registry.register({ owner: 'one', objectCommands: [spec] })
    expect(() => registry.register({ owner: 'two', objectCommands: [spec] })).toThrow(RegistryConflictError)
    expect(registry.objectMenu({ kind: 'setup', setupId: 's' }, 'setup')).toHaveLength(1)
  })

  it('the app registry holds the menu host and the menus, found from the lane folder', () => {
    need()
    expect(registration.owner).toBe('context-menu')
    expect((registration.windows ?? []).map(w => w.id)).toEqual(['context-menu'])
    const registry = createDefaultRegistry()
    expect(registry.windows().some(w => w.id === 'context-menu')).toBe(true)
    expect(registry.objectMenu({ kind: 'operation', setupId: 's', operationId: 'o' }, 'toolpath').length).toBeGreaterThan(0)
  })
})

describe('the menu on a row', () => {
  it('opens at the pointer on right-click with a title row, and Escape closes it', () => {
    need()
    const { setupId } = seed()
    mount({ kind: 'setup', setupId })
    openOn()
    expect(menu().getAttribute('aria-label')).toBe(state().project.setups[0].name)
    expect(menu().style.left).toBe('120px')
    // B10's Hide sits in the show band, before Remove; B1's Rename (the classic row menu's) after Edit;
    // W1's Add part leads (setup first: the setup takes its parts from here)
    // P7-8: setup duplication is now an existing-menu action.
    expect(entries()).toEqual(['Add part', 'Edit setup…', 'Rename', 'New operation…', 'Flip side…', 'Duplicate', 'Move to a new bed', 'Hide', 'Remove setup'])
    expect(document.activeElement?.querySelector('.kit-ctxmenu-label')?.textContent).toBe('Add part')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement?.querySelector('.kit-ctxmenu-label')?.textContent).toBe('Edit setup…')
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(document.activeElement?.querySelector('.kit-ctxmenu-label')?.textContent).toBe('Remove setup')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement?.querySelector('.kit-ctxmenu-label')?.textContent).toBe('Add part')
    // Escape reaches the one dialog stack through the shortcut manager; the menu is its top entry
    let took = false
    act(() => { took = dialogStack.handleEscape() })
    expect(took).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('opens from the keyboard with Shift+F10 or the Menu key', () => {
    need()
    const { setupId } = seed()
    mount({ kind: 'setup', setupId })
    fireEvent.keyDown(screen.getByTestId('row'), { key: 'F10', shiftKey: true })
    expect(screen.getByRole('menu')).toBeTruthy()
    act(() => contextMenu.close())
    fireEvent.keyDown(screen.getByTestId('row'), { key: 'ContextMenu' })
    expect(screen.getByRole('menu')).toBeTruthy()
  })

  it('runs the store action the shipped tree runs, and closes', () => {
    need()
    const { setupId } = seed()
    const edit = vi.spyOn(state(), 'openEditSetup')
    mount({ kind: 'setup', setupId })
    openOn()
    fireEvent.click(within(menu()).getByText('Edit setup…'))
    expect(edit).toHaveBeenCalledWith(setupId)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('a press outside closes it', () => {
    need()
    const { setupId } = seed()
    mount({ kind: 'setup', setupId })
    openOn()
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('names table gear "on the table" and offers Place another and Remove from bed', () => {
    need()
    seed()
    mount({ kind: 'table-item', bedId: 'bed-1', instanceId: 'vise-1' })
    openOn()
    expect(menu().getAttribute('aria-label')).toBe('Vise 1 · on the table')
    // A2's Mate to table and Turn 90° lead the menu (src/ui2/workholding); B10's Move, Hide and
    // Show only this as plan-bed.png lists them (src/ui2/beds)
    expect(entries()).toEqual(['Mate to table', 'Move', 'Turn 90°', 'Close jaws on part…', 'Place another', 'Save to Shop library', 'Add to machine kit', 'Hide', 'Show only this', 'Remove from bed'])
    const slots = menu().querySelectorAll('.kit-ctxmenu-slot')
    expect([...slots].map(el => el.hasAttribute('data-rule'))).toEqual([false, false, false, true, false, false, false, true, false, true])
    expect(within(menu()).getByText('Remove from bed').closest('button')?.hasAttribute('data-danger')).toBe(true)
  })

  it('names a hold-down by its setup; Place another copies the clamp beside it', () => {
    need()
    const { setupId } = seed()
    const dup = vi.spyOn(state(), 'duplicateClamps').mockReturnValue([])
    mount({ kind: 'hold-down', setupId, instanceId: 'clamp-1' })
    openOn()
    expect(menu().getAttribute('aria-label')).toBe(`Toe clamp 1 · on ${state().project.setups[0].name}`)
    // a clamp not pinned to an edge: A2's Slide / Turn / Move to another edge / Pattern are left out
    expect(entries()).toEqual(['Place another', 'Save to Shop library', 'Hide', 'Show only this', 'Remove'])
    fireEvent.click(within(menu()).getByText('Place another'))
    expect(dup).toHaveBeenCalledWith(['clamp-1'])
  })

  it('an operation: Generate is dimmed with the toolpath reason while it is suppressed', () => {
    need()
    const { setupId, opId } = seed()
    mount({ kind: 'operation', setupId, operationId: opId })
    openOn()
    expect(entries()).toEqual(['Edit operation…', 'Generate', 'Duplicate', 'Export toolpath as SVG', 'Export toolpath as DXF', 'Suppress', 'Delete'])
    fireEvent.click(within(menu()).getByText('Suppress'))
    expect(state().project.setups[0].operations[0].enabled).toBe(false)
    openOn()
    expect(entries()).toContain('Unsuppress')
    const generate = within(menu()).getByText('Generate').closest('button')!
    expect(generate.getAttribute('aria-disabled')).toBe('true')
    const compute = vi.spyOn(state(), 'computeOperationToolpath')
    fireEvent.click(generate)
    expect(compute).not.toHaveBeenCalled()
  })

  it('a part offers Hide, then Show once it is hidden', () => {
    need()
    seed()
    mount({ kind: 'part', partId: 'bracket', partKind: 'geometry' })
    openOn()
    // B1 round 5: the classic row menu's Rename, Move to folder and Mark as workholding are here too;
    // W1 adds New setup from this part. Repin (rule 7, 11-02): #313 put the Place tools (Move, Rotate,
    // Drop to floor, Lay on face, Settle) on every part's menu in Setup, after Rename.
    expect(entries()).toEqual(['Edit part', 'Make a copy to edit', 'Open properties', 'Lock in place', 'Rename', 'Move', 'Rotate', 'Drop to floor', 'Lay on face', 'Settle', 'New setup from this part', 'Move to folder', 'Duplicate', 'Mark as workholding', 'Hide', 'Show only this', 'Remove'])
    fireEvent.click(within(menu()).getByText('Hide'))
    expect(state().project.geometry.find(g => g.id === 'bracket')?.hidden).toBe(true)
    openOn()
    expect(entries()).toContain('Show')
  })

  it('no menu for an object that is gone', () => {
    need()
    seed()
    mount({ kind: 'setup', setupId: 'missing' })
    openOn()
    expect(screen.queryByRole('menu')).toBeNull()
  })
})

describe('Pin to Quick access', () => {
  it('a ribbon tool pins to its workspace and the pins are saved; the menu then offers Unpin', () => {
    need()
    seed()
    const place = workspaceRegistry.ribbonPlaces().find(p => p.workspace === 'setup')!
    mount({ kind: 'ribbon-action', workspace: 'setup', actionId: place.action.id })
    openOn()
    fireEvent.click(within(menu()).getByText('Pin to Quick access'))
    expect(quickAccessPins.list('setup')).toEqual([place.action.id])
    expect(JSON.parse(mem.get(QUICK_ACCESS_KEY) ?? '{}')).toEqual({ setup: [place.action.id] })
    openOn()
    expect(entries()).toEqual(['Unpin from Quick access'])
    fireEvent.click(within(menu()).getByText('Unpin from Quick access'))
    expect(quickAccessPins.list('setup')).toEqual([])
  })

  it('a damaged saved value reads as no pins', () => {
    need()
    mem.set(QUICK_ACCESS_KEY, '{not json')
    quickAccessPins.reload()
    expect(quickAccessPins.list('toolpath')).toEqual([])
  })
})

describe('the 3D view', () => {
  function View({ pick }: { pick: (p: { x: number; y: number } | null) => MenuTarget | null }) {
    return <div data-testid="view" tabIndex={0} {...useViewMenu(pick)} />
  }

  it('opens the menu of the object under the pointer, and leaves a sketch\'s right-click over nothing alone', () => {
    need()
    const { setupId } = seed()
    let under: MenuTarget | null = null
    const pick = vi.fn(() => under)
    const mode = state().viewer.mode
    act(() => { useCamStore.setState(st => ({ viewer: { ...st.viewer, mode: 'sketch' } })) })
    render(<WorkspaceRegistryProvider registry={workspaceRegistry}><View pick={pick} /><ContextMenuHost /></WorkspaceRegistryProvider>)
    const empty = fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 10, clientY: 10 })
    expect(empty).toBe(true)
    expect(screen.queryByRole('menu')).toBeNull()
    act(() => { useCamStore.setState(st => ({ viewer: { ...st.viewer, mode } })) })
    under = { kind: 'setup', setupId }
    const handled = fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 30, clientY: 40 })
    expect(handled).toBe(false)
    expect(pick).toHaveBeenLastCalledWith({ x: 30, y: 40 })
    expect(screen.getByRole('menu')).toBeTruthy()
  })
})

describe('Close jaws on stock (the vise starts on the stock; Close on part stays for later operations)', () => {
  const JAW_VISE: WorkholdingDefinition = {
    id: 'def-jaw', revision: 1, name: 'Vise 2', kind: 'vise',
    components: [
      { id: 'fixed', name: 'Body', geometryId: 'g-body', localPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } } },
      { id: 'jaw', name: 'Jaw', geometryId: 'g-jaw', localPose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, joint: { kind: 'linear', axis: { x: 0, y: 1, z: 0 }, minMm: 0, maxMm: 150, closedAtMm: 120 } },
    ],
  }
  const withJawVise = (maxMm = 150) => act(() => {
    useCamStore.setState(s => ({
      project: {
        ...s.project,
        workholding: {
          definitions: [{ ...JAW_VISE, components: JAW_VISE.components.map(c => (c.joint ? { ...c, joint: { ...c.joint, maxMm } } : c)) }],
          instances: [instance('vise-2', 'def-jaw')],
        },
      },
    }))
  })

  it('measures the stock across the jaw and keeps the opening within the travel', () => {
    expect(jaws, 'the Close jaws on stock helper is in the build').toBeDefined()
    const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 50, z: 20 } }
    seed()
    withJawVise()
    const across = jaws!.closeOnStock(state().project, 'vise-2', box)
    expect(across).toEqual({ openingMm: 50, widthMm: 50, atTravelEnd: false })
    withJawVise(40)
    expect(jaws!.closeOnStock(state().project, 'vise-2', box)).toEqual({ openingMm: 40, widthMm: 50, atTravelEnd: true })
    expect(jaws!.closeOnStock(state().project, 'missing', box)).toBeNull()
  })

  it('a vise with a jaw offers Close jaws on stock first, and it sets the opening to the stock', () => {
    need()
    expect(jaws, 'the Close jaws on stock helper is in the build').toBeDefined()
    seed()
    withJawVise()
    const box = jaws!.activeStockBox(state().project)
    expect(box, 'the seeded part makes an auto stock').not.toBeNull()
    mount({ kind: 'table-item', bedId: 'bed-1', instanceId: 'vise-2' })
    openOn()
    // first of the jaw entries, after A2's Mate to table and Turn 90° (src/ui2/workholding)
    expect(entries().slice(0, 5)).toEqual(['Mate to table', 'Move', 'Turn 90°', 'Close jaws on stock', 'Close jaws on part…'])
    fireEvent.click(within(menu()).getByText('Close jaws on stock'))
    // the opening is the active setup's own (plan: jaws in each setup); the vise's shared value stays
    const p = state().project
    const setup = p.setups.find(x => x.id === p.activeSetupId)!
    expect(gearStateIn(setup, p.workholding!.instances[0]).jointValuesMm.jaw).toBeCloseTo(box!.max.y - box!.min.y, 6)
    expect(state().consoleEvents.at(-1)?.message).toMatch(/^Close on stock: the vise "Vise 2" is set to /)
  })
})

describe('a right-click only opens the menu (it selects nothing; the row it is about is lit)', () => {
  function View({ pick }: { pick: () => MenuTarget | null }) {
    return <div data-testid="view" tabIndex={0} {...useViewMenu(pick)} />
  }

  it('a part, an operation or a setup row: the selection, the active operation and setup stay as they were', () => {
    need()
    const { setupId, opId } = seed()
    act(() => { state().setSelectedGeometry(null); state().setActiveOperation(null) })
    const before = () => ({ part: state().viewer.selectedGeometryId, op: state().project.activeOperationId, setup: state().project.activeSetupId, modal: state().activeModal })
    const was = before()
    for (const target of [
      { kind: 'part', partId: 'bracket', partKind: 'geometry' },
      { kind: 'operation', setupId, operationId: opId },
      { kind: 'setup', setupId },
    ] as MenuTarget[]) {
      mount(target)
      openOn()
      expect(menu()).toBeTruthy()
      expect(before()).toEqual(was)
      expect(screen.getByTestId('row').hasAttribute('data-menu-open'), 'the row is lit while its menu is open').toBe(true)
      act(() => contextMenu.close())
      expect(screen.getByTestId('row').hasAttribute('data-menu-open')).toBe(false)
      cleanup()
    }
  })

  it('the 3D view: a part under the pointer opens its menu and stays unselected', () => {
    need()
    seed()
    act(() => { state().setSelectedGeometry(null) })
    render(<WorkspaceRegistryProvider registry={workspaceRegistry}><View pick={() => ({ kind: 'part', partId: 'bracket', partKind: 'geometry' })} /><ContextMenuHost /></WorkspaceRegistryProvider>)
    fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 30, clientY: 40 })
    expect(screen.getByRole('menu')).toBeTruthy()
    expect(state().viewer.selectedGeometryId).toBeNull()
  })

  it('Open properties is the step that selects: it points Properties at the part', () => {
    need()
    seed()
    act(() => { state().setSelectedGeometry(null) })
    mount({ kind: 'part', partId: 'bracket', partKind: 'geometry' })
    openOn()
    fireEvent.click(within(menu()).getByText('Open properties'))
    expect(state().viewer.selectedGeometryId).toBe('bracket')
  })
})

describe('the operation menu (the shipped tree\'s entries, in the tree and the 3D view)', () => {
  function seedOps(): { setupId: string; ids: string[] } {
    const { setupId } = seed()
    const op = (id: string, name: string) => ({ id, name, type: 'face', enabled: true }) as unknown as Operation
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, setups: s.project.setups.map(st => (st.id === setupId
        ? { ...st, operations: [op('op-a', 'Face top'), op('op-b', 'Pocket 2'), op('op-c', 'Contour')], operationFolders: [{ id: 'f1', name: 'Roughing' }] } as Setup
        : st)) } }))
    })
    return { setupId, ids: ['op-a', 'op-b', 'op-c'] }
  }
  const ids = () => state().project.setups[0].operations.map(o => o.id)

  it('a middle operation offers Edit, Generate, Rename, Duplicate, Move up and down, Move to folder, export, Suppress, Delete', () => {
    need()
    expect(typeof useRenameRequest, 'a row can open its name field from the menu (useRenameRequest)').toBe('function')
    const { setupId } = seedOps()
    function RenamingRow() {
      const target: MenuTarget = { kind: 'operation', setupId, operationId: 'op-b' }
      const [renaming, setRenaming] = useState(false)
      useRenameRequest(objectKeyOf(target), () => setRenaming(true))
      return <div tabIndex={0} data-testid="row" {...useRowMenu(target)}>{renaming ? <input data-testid="rename-field" /> : 'Pocket 2'}</div>
    }
    render(<WorkspaceRegistryProvider registry={workspaceRegistry}><RenamingRow /><ContextMenuHost /></WorkspaceRegistryProvider>)
    openOn()
    expect(entries()).toEqual(['Edit operation…', 'Generate', 'Rename…', 'Duplicate', 'Move up', 'Move down', 'Move to folder', 'Export toolpath as SVG', 'Export toolpath as DXF', 'Suppress', 'Delete'])
    fireEvent.click(within(menu()).getByText('Move up'))
    expect(ids()).toEqual(['op-b', 'op-a', 'op-c'])
    openOn()
    expect(entries()).not.toContain('Move up')
    fireEvent.click(within(menu()).getByText('Move down'))
    expect(ids()).toEqual(['op-a', 'op-b', 'op-c'])
    openOn()
    fireEvent.click(within(menu()).getByText('Rename…'))
    expect(screen.getByTestId('rename-field')).toBeTruthy()
    openOn()
    fireEvent.click(within(menu()).getByText('Move to folder'))
    // the folders open as a flyout beside the entry (the kit's one submenu model)
    const flyout = screen.getAllByRole('menu').at(-1)!
    fireEvent.click(within(flyout).getByText('Roughing'))
    expect(state().project.setups[0].operations.find(o => o.id === 'op-b')?.folderId).toBe('f1')
  })

  it('the 3D view: a toolpath under the pointer opens its operation\'s menu', () => {
    need()
    seedOps()
    const pickOperationAtClientPosition = vi.fn((x: number) => (x === 30 ? 'op-c' : null))
    Reflect.set(window, '__cncViewport', { pickOperationAtClientPosition })
    try {
      function PartView() {
        return <div data-testid="view" tabIndex={0} {...useViewMenu(() => ({ kind: 'part', partId: 'bracket', partKind: 'geometry' }))} />
      }
      render(<WorkspaceRegistryProvider registry={workspaceRegistry}><PartView /><ContextMenuHost /></WorkspaceRegistryProvider>)
      fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 30, clientY: 40 })
      expect(pickOperationAtClientPosition).toHaveBeenCalledWith(30, 40)
      expect(menu().getAttribute('aria-label')).toBe('Contour')
      expect(entries()[0]).toBe('Edit operation…')
      fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 60, clientY: 40 })
      expect(entries()[0]).toBe('Edit part')
    } finally {
      Reflect.deleteProperty(window, '__cncViewport')
    }
  })
})

describe('Escape on an open menu', () => {
  function FocusRow({ target }: { target: MenuTarget }) {
    return <div data-testid="row" {...useRowMenu(target)}><button type="button" data-testid="row-button">Bracket</button></div>
  }
  function View({ pick }: { pick: () => MenuTarget | null }) {
    return <div data-testid="view" tabIndex={0} {...useViewMenu(pick)} />
  }

  it('closes the menu from its own keys and gives focus back to the row it opened from', () => {
    need()
    seed()
    render(
      <WorkspaceRegistryProvider registry={workspaceRegistry}>
        <button type="button" data-testid="elsewhere">elsewhere</button>
        <FocusRow target={{ kind: 'part', partId: 'bracket', partKind: 'geometry' }} />
        <ContextMenuHost />
      </WorkspaceRegistryProvider>,
    )
    screen.getByTestId('elsewhere').focus()
    fireEvent.contextMenu(screen.getByTestId('row-button'), { clientX: 120, clientY: 80 })
    expect(menu().contains(document.activeElement)).toBe(true)
    const outer = vi.fn()
    document.addEventListener('keydown', outer)
    try {
      fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    } finally {
      document.removeEventListener('keydown', outer)
    }
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('row-button'))
    // the menu took the key: no other keydown listener saw it
    expect(outer).not.toHaveBeenCalled()
  })

  it('in the 3D view, closes and gives focus back to the view', () => {
    need()
    seed()
    render(
      <WorkspaceRegistryProvider registry={workspaceRegistry}>
        <View pick={() => ({ kind: 'part', partId: 'bracket', partKind: 'geometry' })} />
        <ContextMenuHost />
      </WorkspaceRegistryProvider>,
    )
    fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 30, clientY: 40 })
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId('view'))
  })
})

describe('the menu opens at the pointer at every interface scale', () => {
  /** The interface scale zooms the menu: it is drawn `scale` times its own size. */
  function zoomMenu(scale: number) {
    const own = (el: Element, size: number) => (el.classList.contains('kit-ctxmenu') ? size : 0)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return own(this, 200) })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return own(this, 150) })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const w = own(this, 200) * scale
      const h = own(this, 150) * scale
      return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h, toJSON: () => ({}) } as DOMRect
    })
  }
  const placed = () => ({ left: parseFloat(menu().style.left), top: parseFloat(menu().style.top) })
  const pickPart = (): MenuTarget => ({ kind: 'part', partId: 'bracket', partKind: 'geometry' })
  function PartView() {
    return <div data-testid="view" tabIndex={0} {...useViewMenu(pickPart)} />
  }

  it.each([0.75, 1, 1.25])('at %s the menu corner is at the pointer (a tree row)', scale => {
    need()
    seed()
    zoomMenu(scale)
    mount({ kind: 'part', partId: 'bracket', partKind: 'geometry' })
    fireEvent.contextMenu(screen.getByTestId('row'), { clientX: 500, clientY: 400 })
    // in the menu's own pixels, so it is drawn at window point (500, 400)
    expect(placed().left * scale).toBeCloseTo(500, 6)
    expect(placed().top * scale).toBeCloseTo(400, 6)
  })

  it('at 125% in the 3D view it opens at the pointer, and turns back only at the window edge', () => {
    need()
    seed()
    zoomMenu(1.25)
    render(
      <WorkspaceRegistryProvider registry={workspaceRegistry}>
        <PartView />
        <ContextMenuHost />
      </WorkspaceRegistryProvider>,
    )
    fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 300, clientY: 200 })
    expect(placed().left * 1.25).toBeCloseTo(300, 6)
    expect(placed().top * 1.25).toBeCloseTo(200, 6)
    act(() => contextMenu.close())
    // near the bottom-right corner (the window is 1024 x 768): it opens to the left of the pointer
    // and rises to stay inside, all of it on screen
    fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 1000, clientY: 700 })
    const { left, top } = placed()
    expect((left + 200) * 1.25).toBeCloseTo(1000, 6)
    expect((top + 150) * 1.25).toBeLessThanOrEqual(window.innerHeight)
    expect(top * 1.25).toBeLessThan(700)
  })
})

describe('Edit in Design (part and part link)', () => {
  it('an imported part opens in Model as the active part (Edit as model), never a blank sketch (M3-B6)', () => {
    need()
    seed()
    const wrap = vi.fn(async () => ({ ok: true }))
    useCamStore.setState({ wrapImportedGeometryAsModelItem: wrap })
    mount({ kind: 'part', partId: 'bracket', partKind: 'geometry' })
    openOn()
    expect(entries()[0]).toBe('Edit part')
    fireEvent.click(within(menu()).getByText('Edit part'))
    expect(wrap).toHaveBeenCalledWith('bracket')
    expect(state().activeSketch).toBeNull()
  })

  it('a model item: Model opens with it the active item', async () => {
    need()
    seed()
    let id = ''
    act(() => { id = state().addModelItem() })
    act(() => { useCamStore.setState({ activeModelItemId: null }) })
    mount({ kind: 'part', partId: id, partKind: 'model-item' })
    openOn()
    expect(entries()).toContain('Edit part')
    fireEvent.click(within(menu()).getByText('Edit part'))
    await vi.waitFor(() => {
      expect(state().workspace).toBe('part')
      expect(state().activeModelItemId).toBe(id)
    })
  })
})

describe('the 3D view over empty space (the camera and what the view draws, in the kit menu)', () => {
  function EmptyView() {
    return <div data-testid="view" tabIndex={0} {...useViewMenu(() => null)} />
  }
  const mountView = () => render(<WorkspaceRegistryProvider registry={workspaceRegistry}><EmptyView /><ContextMenuHost /></WorkspaceRegistryProvider>)

  it('opens the kit menu at the pointer with the view entries, and its toggles say what a press does now', () => {
    need()
    seed()
    const fitAll = vi.fn()
    const setCameraView = vi.fn()
    Reflect.set(window, '__cncViewport', { fitAll, setCameraView })
    try {
      act(() => { useCamStore.setState(st => ({ viewer: { ...st.viewer, showStock: true, showWorkpiece: true, showToolpath: true, showGrid: true } })) })
      mountView()
      const handled = fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 200, clientY: 150 })
      expect(handled, 'the view took the right-click (the old menu stays shut)').toBe(false)
      expect(menu().classList.contains('kit-ctxmenu')).toBe(true)
      expect(menu().getAttribute('aria-label')).toBe('3D view')
      expect(entries()).toEqual(['Fit all', 'Isometric view', 'Top view', 'Hide stock', 'Hide parts', 'Hide toolpaths', 'Hide grid'])
      fireEvent.click(within(menu()).getByText('Fit all'))
      expect(fitAll).toHaveBeenCalledTimes(1)
      fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 200, clientY: 150 })
      fireEvent.click(within(menu()).getByText('Top view'))
      expect(setCameraView).toHaveBeenLastCalledWith('top')
      fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 200, clientY: 150 })
      fireEvent.click(within(menu()).getByText('Hide grid'))
      expect(state().viewer.showGrid).toBe(false)
      fireEvent.contextMenu(screen.getByTestId('view'), { clientX: 200, clientY: 150 })
      expect(entries()).toContain('Show grid')
    } finally {
      Reflect.deleteProperty(window, '__cncViewport')
    }
  })
})

describe('Open properties (part, part link and stock menus)', () => {
  it('is on the part menu and unfolds the Properties card of the workspace', async () => {
    need()
    seed()
    const { panelPrefs } = await import('../../ui2/shell/prefs')
    act(() => panelPrefs.set('setup', 'properties', { folded: true }))
    mount({ kind: 'part', partId: 'bracket', partKind: 'geometry' })
    openOn()
    expect(entries()).toContain('Open properties')
    fireEvent.click(within(menu()).getByText('Open properties'))
    expect(panelPrefs.get('setup').properties?.folded ?? false).toBe(false)
    expect(state().activePanelId).toBe('properties')
  })
})
