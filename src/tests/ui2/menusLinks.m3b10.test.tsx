// @vitest-environment jsdom
//
// M3 (B10): the right-click entries the plan still owed and the tree's row tools. Table gear offers
// Move, Hide and Show only this; Hide and Show reach every drawn object; Show only this leaves the
// picked object the one thing drawn and is one undo step; the more button on a row opens the same
// right-click menu; selecting a part, or a link to it, outlines every row of that part violet.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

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

// jsdom's localStorage is broken under vitest's node launch flags (same shim as the A1 menu test).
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
const { createDefaultRegistry } = await import('../../ui2/registry/default')
const { isObjectHidden, partLinksOf } = await import('../../lib/project/beds')
const { BrowserTree } = await import('../../ui2/browser/BrowserTree')
const { contextMenu } = await import('../../ui2/context-menu/menuState')

import type { ImportedGeometry, Setup, WorkholdingInstance } from '../../types'
import type { ProjectObjectRef } from '../../types/beds'
import type { BrowserNode } from '../../ui2/browser/types'
import type { MenuTarget, ObjectCommandSpec } from '../../ui2/registry/types'

const state = () => useCamStore.getState()
const registry = createDefaultRegistry()

function plainSetup(id: string, x: number): Setup {
  return {
    id, name: id,
    wcs: {
      id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, fixtureOffsetOwner: 'setup',
      origin: { x, y: 0, z: 18 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: {
      type: 'rectangular', width: 100, height: 60, depth: 18,
      offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'plywood',
    },
    operations: [], notes: '',
  } as unknown as Setup
}

const pose = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
const instance = (id: string, definitionId: string, scope: WorkholdingInstance['setupScope']): WorkholdingInstance =>
  ({ id, definitionId, definitionRevision: 1, setupScope: scope, worldPose: pose, jointValuesMm: {} }) as WorkholdingInstance

/** Bed 1 with a vise and a plate on its table; setup A links the bracket, holds one toe clamp; setup
 *  B links the same bracket. */
function seed(): void {
  state().addSetup(plainSetup('setup-a', 0))
  state().addSetup(plainSetup('setup-b', 300))
  const bracket = { id: 'bracket', name: 'Bracket', format: 'stl', position: pose.position, rotation: pose.rotation, boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 80, y: 60, z: 20 } } } as unknown as ImportedGeometry
  useCamStore.setState(st => ({ project: { ...st.project,
    activeSetupId: 'setup-a',
    geometry: [...st.project.geometry, bracket],
    beds: [{ id: 'bed-1', name: 'Bed 1', setupIds: ['setup-a', 'setup-b'], tableItemIds: ['vise-1', 'plate-1'] }],
    setups: st.project.setups.map(s => ({ ...s, partLinks: [{ id: `link-${s.id}`, partId: 'bracket', partKind: 'geometry' as const, pose, turn: 'none' as const }] })),
    workholding: {
      definitions: [
        { id: 'vise', revision: 1, name: 'Vise 1', kind: 'vise', components: [] },
        { id: 'plate', revision: 1, name: 'Fixture plate', kind: 'fixture', components: [] },
        { id: 'toe', revision: 1, name: 'Toe clamp', kind: 'clamp', components: [] },
      ],
      instances: [
        instance('vise-1', 'vise', { kind: 'all' }),
        instance('plate-1', 'plate', { kind: 'all' }),
        instance('toe-1', 'toe', { kind: 'setups', setupIds: ['setup-a'] }),
      ],
    } as never,
  } }))
}

const ctx = (target: MenuTarget) => ({ workspace: 'setup' as const, target })
/** The entries a menu on `target` offers, as the menu host shows them (present ones only). */
const offered = (target: MenuTarget): ObjectCommandSpec[] =>
  registry.objectMenu(target, 'setup').filter(c => c.present?.(ctx(target)) ?? true)
const ids = (target: MenuTarget) => offered(target).map(c => c.id)
const run = (target: MenuTarget, id: string) => {
  const c = offered(target).find(x => x.id === id)
  expect(c, id).toBeDefined()
  return c?.run(ctx(target))
}
const hidden = (ref: ProjectObjectRef) => isObjectHidden(state().project, ref)

const vise = { kind: 'table-item', bedId: 'bed-1', instanceId: 'vise-1' } as const
const plate = { kind: 'table-item', bedId: 'bed-1', instanceId: 'plate-1' } as const
const toe = { kind: 'hold-down', setupId: 'setup-a', instanceId: 'toe-1' } as const
const stockA = { kind: 'stock', setupId: 'setup-a' } as const
const linkA = { kind: 'part-link', setupId: 'setup-a', linkId: 'link-setup-a' } as const

beforeEach(() => {
  mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  state().newProject()
  seed()
})

afterEach(() => {
  cleanup()
  contextMenu.close()
  resetDocumentHolder()
})

describe('Move, Hide and Show only this (M3 B10)', () => {
  it('table gear offers Move after Mate to table, then Hide and Show only this, as plan-bed.png lists them', () => {
    const list = ids(vise)
    expect(list).toContain('tableGear.move')
    expect(list.indexOf('tableGear.move')).toBe(list.indexOf('tableGear.mateToTable') + 1)
    expect(list.indexOf('object.hide')).toBeGreaterThan(list.indexOf('gear.placeAnother'))
    expect(list.indexOf('object.showOnlyThis')).toBe(list.indexOf('object.hide') + 1)
  })

  it('Hide and Show on gear, hold-downs, stock and setups; a menu never lists Hide twice', () => {
    for (const ref of [vise, toe, stockA, { kind: 'setup', setupId: 'setup-a' } as const]) {
      expect(ids(ref), ref.kind).toContain('object.hide')
      run(ref, 'object.hide')
      expect(hidden(ref), ref.kind).toBe(true)
      expect(ids(ref), ref.kind).toContain('object.show')
      run(ref, 'object.show')
      expect(hidden(ref), ref.kind).toBe(false)
    }
    for (const ref of [vise, toe, stockA, linkA, { kind: 'bed', bedId: 'bed-1' } as const]) {
      const hides = offered(ref).filter(c => /hide/i.test(c.id))
      expect(hides.length, ref.kind).toBe(1)
    }
  })

  it('the work origin row has an eye, so its menu has Hide and Show too (one menu family, spec 15)', () => {
    const origin = { kind: 'work-origin', setupId: 'setup-a' } as const
    // before: its menu held Edit work origin only
    expect(ids(origin)).toContain('object.hide')
    run(origin, 'object.hide')
    expect(hidden(origin)).toBe(true)
    expect(ids(origin)).toContain('object.show')
    run(origin, 'object.show')
    expect(hidden(origin)).toBe(false)
    expect(offered(origin).filter(c => /hide/i.test(c.id))).toHaveLength(1)
  })

  it('Show only this leaves the vise the one thing drawn, and one Undo brings the rest back', () => {
    run(vise, 'object.showOnlyThis')
    expect(hidden(vise)).toBe(false)
    expect(hidden(plate)).toBe(true)
    expect(hidden(toe)).toBe(true)
    expect(hidden(stockA)).toBe(true)
    expect(hidden(linkA)).toBe(true)
    state().undo()
    for (const ref of [plate, toe, stockA, linkA]) expect(hidden(ref), ref.kind).toBe(false)
  })

  it('Show only this on a part shows its link and hides the rest of the setup; on a hidden object it shows it', () => {
    run(stockA, 'object.hide')
    run(stockA, 'object.showOnlyThis')
    expect(hidden(stockA)).toBe(false)
    expect(hidden(linkA)).toBe(true)
    run({ kind: 'part', partId: 'bracket', partKind: 'geometry' }, 'object.showOnlyThis')
    expect(hidden(linkA)).toBe(false)
    expect(hidden(stockA)).toBe(true)
    expect(hidden(vise)).toBe(true)
  })

  it('Show only this on a hold-down in another setup makes that setup the active one', () => {
    state().setActiveSetup('setup-b')
    run(toe, 'object.showOnlyThis')
    expect(state().project.activeSetupId).toBe('setup-a')
    expect(hidden(toe)).toBe(false)
    expect(hidden(stockA)).toBe(true)
  })
})

describe('row tools and the shared part (M3 B10)', () => {
  const node = (key: string, objectRef: ProjectObjectRef, extra: Partial<BrowserNode> = {}): BrowserNode =>
    ({ key, name: key, objectRef, hoverActions: [{ id: 'visible', label: 'Hide', icon: 'eye', run: () => {} }], ...extra })

  it('the more button on a row opens that object\'s right-click menu', () => {
    const view = render(<BrowserTree nodes={[node('vise', vise)]} />)
    const more = view.queryByTestId('browser-menu-vise')
    expect(more).not.toBeNull()
    if (more) fireEvent.click(more)
    expect(contextMenu.get()?.target).toEqual(vise)
  })

  it('selecting a link outlines every row of its part, under Parts and in each setup', () => {
    const linkB = { kind: 'part-link', setupId: 'setup-b', linkId: 'link-setup-b' } as const
    const part = { kind: 'part', partId: 'bracket', partKind: 'geometry' } as const
    const rows = [node('part', part), node('linkA', linkA), node('linkB', linkB), node('stock', stockA)]
    state().setSelectedGeometry('bracket')
    const view = render(<BrowserTree nodes={rows} />)
    const outlined = (key: string) => view.getByTestId(`browser-row-${key}`).parentElement?.getAttribute('data-shared-part')
    expect(['part', 'linkA', 'linkB', 'stock'].map(outlined)).toEqual(['true', 'true', 'true', null])
  })

  it('a part no setup links lights nothing', () => {
    useCamStore.setState(st => ({ project: { ...st.project, setups: st.project.setups.map(s => ({ ...s, partLinks: [] })) } }))
    expect(partLinksOf(state().project, state().project.setups[0])).toEqual([])
    state().setSelectedGeometry('bracket')
    const view = render(<BrowserTree nodes={[node('part', { kind: 'part', partId: 'bracket', partKind: 'geometry' })]} />)
    expect(view.getByTestId('browser-row-part').parentElement?.getAttribute('data-shared-part')).toBeNull()
  })

  it('a hidden row keeps its closed eye shown', () => {
    const view = render(<BrowserTree nodes={[node('stock', stockA, { hoverActions: [{ id: 'visible', label: 'Show', icon: 'eye-off', run: () => {} }] })]} />)
    expect(view.getByTestId('browser-row-stock').parentElement?.getAttribute('data-eye-off')).toBe('true')
    expect(view.getByTestId('browser-action-visible-stock').getAttribute('data-eye-off-button')).toBe('true')
  })
})
