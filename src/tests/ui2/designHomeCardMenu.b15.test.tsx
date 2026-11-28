// @vitest-environment jsdom
//
// Workflow review B-15 (rank 61): a part card on the Design home only opened its part. It now has the
// one right-click menu, at the pointer, and a ⋯ button opening the same menu: Open, Rename,
// Duplicate, Place in setup ▸, Configurations (while that preview is on) and Delete, which asks first.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore } = await import('../../store')
const { resolveMessage } = await import('../../notices')
const { partLinksOf } = await import('../../lib/project/beds')
const { DesignHome } = await import('../../ui2/model/DesignHome')
const { clearRecentParts } = await import('../../ui2/model/designHomeActions')
const { closeOpenPart } = await import('../../ui2/model/openPart')
const { TABROW_SLOT_ID } = await import('../../ui2/shell/RibbonBand')
const { WorkspaceRegistryProvider, workspaceRegistry } = await import('../../ui2/registry')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { contextMenu } = await import('../../ui2/context-menu/menuState')
type MessageKey = import('../../notices/types').MessageKey

const h = (key: string, vars?: Record<string, string>) => resolveMessage(`ui2-design.s3:${key}` as MessageKey, vars)
const base = useCamStore.getState()
const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 }, size: { x: 10, y: 10, z: 10 }, center: { x: 5, y: 5, z: 5 } }
const geo = (id: string, name: string, format: string, over: Record<string, unknown> = {}) =>
  ({ id, name, filename: name, type: 'mesh', format, loaded: true, boundingBox: box, ...pose, ...over })

/** One bed with Setups A and B. Bracket (a part made in Design) is in A; Plate (STEP) is in A. */
function project() {
  const setup = (id: string, name: string, partLinks: unknown[]) => ({
    id, name, notes: '', operations: [], partLinks,
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  })
  const link = (id: string, partId: string, partKind: string) => ({ id, partId, partKind, pose, turn: 'none' })
  return {
    ...base.project,
    beds: [{ id: 'bed-1', name: 'Bed 1', setupIds: ['s-a', 's-b'], tableItemIds: [] }],
    modelItems: [{ id: 'm-bracket', name: 'Bracket', documentState: 'empty' }],
    geometry: [
      geo('g-bracket', 'Bracket body', 'model', { modelItemId: 'm-bracket', modelBody: { bodyId: 'b1' } }),
      geo('g-plate', 'Plate.step', 'step'),
    ],
    setups: [
      setup('s-a', 'Setup A', [link('l1', 'm-bracket', 'model-item'), link('l2', 'g-plate', 'geometry')]),
      setup('s-b', 'Setup B', []),
    ],
    activeSetupId: 's-a',
  } as never
}

const home = () => render(
  <WorkspaceRegistryProvider registry={workspaceRegistry}>
    <div id={TABROW_SLOT_ID} /><DesignHome /><ContextMenuHost />
  </WorkspaceRegistryProvider>,
)
const card = (id: string) => screen.getByTestId(`design-home-part-s-a-${id}`)
const entries = () => within(screen.getByRole('menu')).getAllByRole('menuitem').map(el => el.querySelector('.kit-ctxmenu-label')?.textContent)
/** Right-click a card; before B-15 no menu opened. */
function menuOn(id: string): void {
  fireEvent.contextMenu(card(id), { clientX: 10, clientY: 10 })
  expect(screen.queryByRole('menu'), 'a menu').not.toBeNull()
}
const press = (label: string) => fireEvent.click(within(screen.getByRole('menu')).getAllByRole('menuitem').find(el => el.querySelector('.kit-ctxmenu-label')?.textContent === label)!)

beforeEach(() => {
  closeOpenPart()
  clearRecentParts()
  useCamStore.setState({
    workspace: 'cam', activeModal: null, activeSketch: null, sketchBlockEditId: null, activeModelItemId: null,
    project: project(), viewer: { ...base.viewer, mode: 'sketch', selectedGeometryId: null },
  })
})
afterEach(() => { act(() => contextMenu.close()); cleanup(); closeOpenPart(); vi.restoreAllMocks(); useCamStore.setState(base, true) })

describe('B-15: a Design home part card has a menu', () => {
  it('a right-click opens the menu at the pointer: Open, Rename, Duplicate, Place in setup, Configurations, Delete', () => {
    home()
    fireEvent.contextMenu(card('m-bracket'), { clientX: 200, clientY: 150 })
    // before: no menu; a card only opened its part
    expect(screen.queryByRole('menu'), 'a menu').not.toBeNull()
    expect(contextMenu.get()?.at).toEqual({ x: 200, y: 150 })
    // B-05 slice 4: Configurations is on for everyone, so a Design part's menu offers it too
    expect(entries()).toEqual([h('menuOpen'), h('menuRename'), h('menuDuplicate'), h('menuPlaceIn'), h('menuConfigurations'), h('menuDelete')])
  })

  it('the card\'s ⋯ button opens the same menu, and a click on it does not open the part', () => {
    home()
    expect(screen.queryByTestId('design-home-more-s-a-m-bracket'), 'a ⋯ button on the card').not.toBeNull()
    fireEvent.click(screen.getByTestId('design-home-more-s-a-m-bracket'))
    expect(screen.queryByRole('menu'), 'a menu').not.toBeNull()
    expect(entries()[0]).toBe(h('menuOpen'))
    expect(useCamStore.getState().activeModelItemId).toBeNull()
  })

  it('Configurations shows on a Design part (B-05 slice 4: on for everyone)', () => {
    home()
    menuOn('m-bracket')
    expect(entries()).toContain(h('menuConfigurations'))
  })

  it('Place in setup ▸ Setup B links the part there; Setup A, which has it, is not offered', () => {
    home()
    const spec = workspaceRegistry.objectMenu({ kind: 'design-part', partId: 'm-bracket', partKind: 'model-item' }, 'model').find(c => c.id === 'designHome.placeInSetup')
    expect(spec, 'Place in setup').toBeDefined()
    const ctx = { workspace: 'model' as const, target: { kind: 'design-part' as const, partId: 'm-bracket', partKind: 'model-item' as const } }
    const subs = spec!.submenu!(ctx)
    expect(subs.map(s => s.label)).toEqual(['Setup B'])
    act(() => subs[0].run())
    const setupB = useCamStore.getState().project.setups.find(s => s.id === 's-b')!
    expect(partLinksOf(useCamStore.getState().project, setupB).map(l => l.partId)).toEqual(['m-bracket'])
  })

  it('Rename turns the name into a field; Enter keeps the new name', () => {
    home()
    menuOn('m-bracket')
    press(h('menuRename'))
    const field = within(screen.getByTestId('design-home-rename-m-bracket')).getByRole('textbox')
    fireEvent.change(field, { target: { value: 'Bracket long' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(useCamStore.getState().project.modelItems?.find(m => m.id === 'm-bracket')?.name).toBe('Bracket long')
  })

  it('Delete on a file part used in Setup A asks first, naming the setup; Cancel keeps it', async () => {
    const ask = vi.fn(async () => false)
    useCamStore.setState({ requestConfirm: ask } as never)
    home()
    menuOn('g-plate')
    await act(async () => { press(h('menuDelete')) })
    expect(ask).toHaveBeenCalledTimes(1)
    expect((ask.mock.calls[0] as unknown as [{ body: string }])[0].body).toContain('Setup A')
    expect(useCamStore.getState().project.geometry.some(g => g.id === 'g-plate')).toBe(true)
  })
})
