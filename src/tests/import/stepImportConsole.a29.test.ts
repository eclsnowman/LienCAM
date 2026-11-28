// @vitest-environment jsdom
//
// Workflow review A-29: a good STEP import left the console saying 'No events yet'. It now
// says what it imported; a STEP that lands nothing still says nothing new (its error path
// is the B-rep worker's own). Harness from importGeometryFileConsole.test.ts.

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

// Harness copied from BottomConsole.smoke.test.tsx: jsdom's default
// localStorage trips zustand's persist middleware here; a plain in-memory
// shim sidesteps it (this file only cares about the consoleEvents slice).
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

const cache2DStore = vi.hoisted(() => ({ reject: null as Error | null }))

vi.mock('../../lib/geometry2dCache', () => typedMock<typeof import('../../lib/geometry2dCache')>({
  cache2DGeometry: vi.fn(async () => {
    if (cache2DStore.reject) throw cache2DStore.reject
  }),
}))
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
}))

const dxfImporterActual = await vi.importActual<typeof import('../../lib/import/dxfImporter')>(
  '../../lib/import/dxfImporter',
)
const importDXFSpy = vi.fn(dxfImporterActual.importDXF)
vi.mock('../../lib/import/dxfImporter', () => typedMock<typeof import('../../lib/import/dxfImporter')>({
  importDXF: (...args: Parameters<typeof dxfImporterActual.importDXF>) => importDXFSpy(...args),
}))

const { importGeometryFile } = await import('../../lib/import/importGeometryFile')

function makeDeps() {
  return {
    importBrepGeometry: vi.fn(),
    addGeometry: vi.fn(),
  }
}

beforeEach(() => {
  useCamStore.setState({ consoleEvents: [], consoleReadThroughId: 0 })
  cache2DStore.reject = null
  importDXFSpy.mockClear()
  importDXFSpy.mockImplementation(dxfImporterActual.importDXF)
})

const stepFile = (name: string) => new File(['ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;'], name)
const landRows = (name: string, count: number) => vi.fn(async () => {
  const project = useCamStore.getState().project
  const rows = Array.from({ length: count }, (_, i) => ({ id: `step-${name}-${i}`, name: `${name} ${i}`, filename: name, format: 'step' }))
  useCamStore.setState({ project: { ...project, geometry: [...project.geometry, ...rows] } } as never)
})

describe('A-29: a STEP import says so in the console', () => {
  it('one solid', async () => {
    await importGeometryFile(stepFile('fixture.step'), { ...makeDeps(), importBrepGeometry: landRows('fixture.step', 1) })
    const events = useCamStore.getState().consoleEvents
    expect(events.map(e => [e.severity, e.source, e.message])).toEqual([['success', 'import', 'Imported "fixture" (STEP - 1 solid)']])
  })
  it('several solids', async () => {
    await importGeometryFile(stepFile('assembly.stp'), { ...makeDeps(), importBrepGeometry: landRows('assembly.stp', 3) })
    expect(useCamStore.getState().consoleEvents.at(-1)?.message).toBe('Imported "assembly" (STEP - 3 solids)')
  })
  it('a STEP that lands no rows adds no success line', async () => {
    await importGeometryFile(stepFile('empty.step'), { ...makeDeps(), importBrepGeometry: vi.fn(async () => {}) })
    expect(useCamStore.getState().consoleEvents).toEqual([])
  })
})
