// @vitest-environment jsdom
//
// UI M3 lane A1: the tree's bed and part-link commands write real records through the setup
// slice, each as one undo step, and the records come back after save and reopen and after
// browser recovery.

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

const { useCamStore, persistPartialize } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const slice = await import('../../store/slices/setup')
const { bedsOf, isObjectHidden, partLinksOf } = await import('../../lib/project/beds')

import type { Setup } from '../../types'

const state = () => useCamStore.getState()
let savedProjectText = ''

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
function twoSetups(): [string, string] {
  state().addSetup(plainSetup('setup-a', 0))
  state().addSetup(plainSetup('setup-b', 300))
  expect(state().project.setups.map(s => s.id)).toEqual(['setup-a', 'setup-b'])
  return ['setup-a', 'setup-b']
}
const layout = () => bedsOf(state().project).map(b => [b.name, b.setupIds])

beforeEach(() => {
  mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  state().newProject()
  savedProjectText = ''
  vi.stubGlobal('liencamHost', {
    saveFile: async (_filename: string, data: string | Uint8Array) => {
      savedProjectText = typeof data === 'string' ? data : new TextDecoder().decode(data)
      return 'C:\\Temp\\M3-A1.camproject'
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  resetDocumentHolder()
})

describe('beds and part links through the store (UI M3 A1)', () => {
  it('adds a bed, moves a setup onto it, and undo takes each step back', () => {
    const [a, b] = twoSetups()
    expect(state().project.beds).toBeUndefined()
    const bed2 = slice.addBed()
    expect(layout()).toEqual([['Bed 1', [a, b]], ['Bed 2', []]])
    expect(slice.moveSetupToBed(b, bed2)).toBe(true)
    expect(layout()).toEqual([['Bed 1', [a]], ['Bed 2', [b]]])
    expect(slice.renameBed(bed2, 'Sheet bed')).toBe(true)
    state().undo()
    expect(layout()).toEqual([['Bed 1', [a]], ['Bed 2', [b]]])
    state().undo()
    expect(layout()).toEqual([['Bed 1', [a, b]], ['Bed 2', []]])
    state().undo()
    expect(state().project.beds).toBeUndefined()
    expect(slice.removeBed('bed-1')).toBe(false)
  })

  it('links a part into a setup, turns it over and grids it; undo restores the link', () => {
    const [, b] = twoSetups()
    const id = slice.linkPartToSetup(b, { partId: 'bracket', partKind: 'geometry' })!
    const setupB = () => state().project.setups.find(s => s.id === b)!
    expect(partLinksOf(state().project, setupB()).map(l => [l.id, l.turn])).toEqual([[id, 'none']])
    slice.cyclePartLinkTurn(b, id)
    slice.updatePartLink(b, id, { pattern: { columns: 4, rows: 3, pitchXMm: 60, pitchYMm: 40 } })
    expect(setupB().partLinks).toMatchObject([{ id, turn: 'x', pattern: { columns: 4, rows: 3 } }])
    state().undo()
    expect(setupB().partLinks).toMatchObject([{ id, turn: 'x' }])
    expect(setupB().partLinks![0].pattern).toBeUndefined()
    slice.unlinkPart(b, id)
    expect(setupB().partLinks).toEqual([])
  })

  it('the eye on every row: beds and links keep their own flag, the rest go by key; undo shows it again', () => {
    const [a, b] = twoSetups()
    const link = slice.linkPartToSetup(b, { partId: 'bracket', partKind: 'geometry' })!
    const bed = { kind: 'bed', bedId: 'bed-1' } as const
    const linkRef = { kind: 'part-link', setupId: b, linkId: link } as const
    const stock = { kind: 'stock', setupId: a } as const
    const gearInB = { kind: 'table-item', bedId: 'bed-1', instanceId: 'v1', setupId: b } as const
    slice.setObjectHidden(bed, true)
    slice.setObjectHidden(linkRef, true)
    slice.setObjectHidden(stock, true)
    slice.setObjectHidden(gearInB, true)
    const p = () => state().project
    expect([bed, linkRef, stock, gearInB].map(r => isObjectHidden(p(), r))).toEqual([true, true, true, true])
    expect(isObjectHidden(p(), { kind: 'table-item', bedId: 'bed-1', instanceId: 'v1' })).toBe(false)
    expect(isObjectHidden(p(), { kind: 'stock', setupId: b })).toBe(false)
    expect(p().beds![0].hidden).toBe(true)
    expect(p().setups.find(s => s.id === b)!.partLinks![0].hidden).toBe(true)
    expect(p().hiddenObjects).toEqual([`stock:${a}`, `table-item:bed-1:v1:${b}`])
    const steps = state().projectHistory.length
    slice.setObjectHidden(stock, true)
    expect(state().projectHistory.length).toBe(steps)
    slice.setObjectHidden(stock, false)
    slice.setObjectHidden(gearInB, false)
    expect(p().hiddenObjects).toBeUndefined()
    state().undo()
    expect(isObjectHidden(p(), gearInB)).toBe(true)
    expect(isObjectHidden(p(), stock)).toBe(false)
  })

  it('save and reopen, and browser recovery, keep beds and links', async () => {
    const [a, b] = twoSetups()
    const bed2 = slice.addBed({ name: 'Bed 2' })
    slice.moveSetupToBed(b, bed2)
    const link = slice.linkPartToSetup(b, { partId: 'bracket', partKind: 'geometry' })!
    slice.turnPartLink(b, link, 'y')
    const beds = state().project.beds
    const links = state().project.setups.find(s => s.id === b)!.partLinks

    await state().saveProjectToFile()
    expect(savedProjectText).not.toBe('')
    const blob = JSON.stringify({ state: persistPartialize(state()), version: useCamStore.persist.getOptions().version })

    resetDocumentHolder()
    setDocumentStorage(new InMemoryDocumentStorage())
    useCamStore.setState(useCamStore.getInitialState(), true)
    await state().loadProjectFromFile(savedProjectText)
    expect(state().project.beds).toEqual(beds)
    expect(state().project.setups.find(s => s.id === b)!.partLinks).toEqual(links)
    expect(layout()).toEqual([['Bed 1', [a]], ['Bed 2', [b]]])

    const originalOptions = useCamStore.persist.getOptions()
    try {
      useCamStore.setState(useCamStore.getInitialState(), true)
      useCamStore.persist.setOptions({ storage: { getItem: () => JSON.parse(blob), setItem: () => {}, removeItem: () => {} } })
      await useCamStore.persist.rehydrate()
      expect(state().project.beds).toEqual(beds)
      expect(state().project.setups.find(s => s.id === b)!.partLinks).toEqual(links)
    } finally {
      useCamStore.persist.setOptions(originalOptions)
    }
  })
})
