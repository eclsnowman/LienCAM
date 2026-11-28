// @vitest-environment jsdom
//
// M3 (A1): the right-click menus on beds, setups, part links and parts offer the bed and link
// entries, only where they fit the object, and each entry does what it says to the project.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

// jsdom's localStorage is broken under vitest's node launch flags (same shim as the WO-2950 test).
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
const { bedsOf, isObjectHidden, partLinksOf } = await import('../../lib/project/beds')
const { textFor } = await import('../../i18n')

import type { Setup } from '../../types'
import type { MenuTarget, ObjectCommandSpec } from '../../ui2/registry/types'

const state = () => useCamStore.getState()
const registry = createDefaultRegistry()
const words = textFor('ui2-beds.m3a1')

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

/** The entries a menu on `target` offers, as the menu host shows them (present ones only). */
const offered = (target: MenuTarget): ObjectCommandSpec[] =>
  registry.objectMenu(target, 'setup').filter(c => c.present?.({ workspace: 'setup', target }) ?? true)
/** This lane's entries in that menu (the menus' own entries are tested by their lane). */
const ids = (target: MenuTarget) => offered(target).filter(c => c.labelKey.startsWith('ui2-beds.m3a1:')).map(c => c.id)
const run = (target: MenuTarget, id: string) => {
  const c = offered(target).find(x => x.id === id)
  expect(c, id).toBeDefined()
  return c!.run({ workspace: 'setup', target })
}
const layout = () => bedsOf(state().project).map(b => [b.name, b.setupIds])

beforeEach(() => {
  mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  state().newProject()
  state().addSetup(plainSetup('setup-a', 0))
  state().addSetup(plainSetup('setup-b', 300))
})

afterEach(() => {
  resetDocumentHolder()
})

describe('right-click entries for beds and part links (M3 A1)', () => {
  it('every entry has words in the catalog', () => {
    const mine = ['project', 'bed', 'setup', 'part-link', 'part'].flatMap(kind =>
      registry.objectMenu({ kind } as MenuTarget, 'setup')).filter(c => c.labelKey.startsWith('ui2-beds.m3a1:'))
    // Owner 2026-11-08: Duplicate bed is available on the bed itself.
    expect(new Set(mine.map(c => c.id)).size).toBe(16)
    for (const c of mine) expect(words(c.labelKey.split(':')[1] as never)).not.toBe(c.labelKey.split(':')[1])
  })

  it('a bed: New bed, then Remove bed only once there are two; moving a setup between beds', () => {
    const bed1 = { kind: 'bed', bedId: 'bed-1' } as const
    // Owner 2026-11-08: beds are separate workspaces; rename and duplicate live on the bed.
    expect(ids(bed1)).toEqual(['bed.add', 'bed.duplicate', 'bed.hide'])
    expect(offered(bed1).some(c => c.id === 'bed.rename')).toBe(true)
    const setupB = { kind: 'setup', setupId: 'setup-b' } as const
    expect(ids(setupB)).toEqual(['setupRow.moveToNewBed'])
    run(setupB, 'setupRow.moveToNewBed')
    expect(layout()).toEqual([['Bed 1', ['setup-a']], ['Bed 2', ['setup-b']]])
    expect(ids(setupB)).toEqual(['setupRow.moveToPreviousBed', 'setupRow.moveToNewBed'])
    expect(ids({ kind: 'setup', setupId: 'setup-a' })).toEqual(['setupRow.moveToNextBed', 'setupRow.moveToNewBed'])
    run(setupB, 'setupRow.moveToPreviousBed')
    expect(layout()).toEqual([['Bed 1', ['setup-a', 'setup-b']], ['Bed 2', []]])
    expect(ids(bed1)).toEqual(['bed.add', 'bed.duplicate', 'bed.hide', 'bed.remove'])
    run(bed1, 'bed.hide')
    expect(isObjectHidden(state().project, bed1)).toBe(true)
    expect(ids(bed1)).toEqual(['bed.add', 'bed.duplicate', 'bed.show', 'bed.remove'])
    run({ kind: 'bed', bedId: 'bed-2' }, 'bed.remove')
    expect(layout()).toEqual([['Bed 1', ['setup-a', 'setup-b']]])
  })

  it('a part link: turn over about X or Y, back as designed, hide, remove; a part adds to the active setup', () => {
    state().setActiveSetup('setup-b')
    const part = { kind: 'part', partId: 'bracket', partKind: 'geometry' } as const
    expect(ids(part)).toContain('part.addToActiveSetup')
    run(part, 'part.addToActiveSetup')
    expect(ids(part)).not.toContain('part.addToActiveSetup')
    const setupB = () => state().project.setups.find(s => s.id === 'setup-b')!
    const linkId = partLinksOf(state().project, setupB())[0].id
    const link = { kind: 'part-link', setupId: 'setup-b', linkId } as const
    expect(ids(link)).toEqual(['partLink.turn.x', 'partLink.turn.y', 'partLink.hide', 'partLink.unlink'])
    run(link, 'partLink.turn.x')
    expect(setupB().partLinks![0].turn).toBe('x')
    expect(ids(link)).toEqual(['partLink.turn.y', 'partLink.turn.none', 'partLink.hide', 'partLink.unlink'])
    run(link, 'partLink.turn.none')
    expect(setupB().partLinks![0].turn).toBe('none')
    run(link, 'partLink.hide')
    expect(ids(link)).toContain('partLink.show')
    run(link, 'partLink.unlink')
    expect(setupB().partLinks).toEqual([])
    state().undo()
    expect(setupB().partLinks!.map(l => l.id)).toEqual([linkId])
  })
})
