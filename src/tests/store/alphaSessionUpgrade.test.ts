// Beta upgrade (11-26): a browser session saved by the last public alpha (project
// schema 19, store wrapper v6) comes back through persistMerge. Machines, tools,
// libraries and settings must come back exactly; a session project the beta refuses
// (sketches from before layers, WO-3357 / ADR-0040) must not be thrown away
// silently: its saved JSON is kept once, the console warns, and Save a copy writes it.
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'

const saved = vi.hoisted(() => [] as Array<{ name: string; text: string }>)
vi.mock('../../lib/saveFile', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../lib/saveFile')>()
  return typedMock<typeof import('../../lib/saveFile')>({
    ...real,
    saveFile: async (name: string, contents: string | Blob) => {
      saved.push({ name, text: typeof contents === 'string' ? contents : await contents.text() })
      return 'download'
    },
  })
})

// Node suites have no browser storage; the kept copy lives in localStorage.
const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (key: string) => mem.get(key) ?? null,
    key: (index: number) => Array.from(mem.keys())[index] ?? null,
    removeItem: (key: string) => { mem.delete(key) },
    setItem: (key: string, value: string) => { mem.set(key, String(value)) },
  },
})

const { useCamStore, persistMerge } = await import('../../store')
const { readRegisteredLocalData, removeRegisteredLocalData } = await import('../../store/persistedKeys')
const { hasKeptSessionProject, saveKeptSessionProject } = await import('../../store/refusedSessionProject')

const HOLDER_FIELDS = ['document', 'modelItemDocuments', 'binaries', 'thumbnail']
function sessionProject(file: string, oldSketches: boolean) {
  const project = JSON.parse(readFileSync(file, 'utf8'))
  for (const field of HOLDER_FIELDS) delete project[field]
  project.schemaVersion = 19
  if (oldSketches) {
    // The alpha's one-sketch-one-layer shape: no layers list on the sketch.
    for (const row of project.geometry ?? []) for (const sketch of row.sketches ?? []) {
      delete sketch.layers
      delete sketch.currentLayerId
    }
  }
  return project
}

function alphaBlob(project: unknown) {
  const live = useCamStore.getState()
  const custom = { ...live.machineLibrary[0], id: 'shop-router', name: 'Shop router', travel: { x: 1234, y: 567, z: 89 } }
  const tool = { ...live.toolLibrary[0], id: 'my-upcut', name: 'My 6 mm upcut', diameter: 6, toolNumber: 42 }
  return structuredClone({
    project,
    machineLibrary: [...live.machineLibrary, custom],
    toolLibrary: [...live.toolLibrary, tool],
    toolLibraries: live.toolLibraries,
    holders: live.holders,
    appSettings: { ...live.appSettings, projectionToleranceDefault: 0.123 },
    control: { activeMachineId: 'shop-router' },
    removedMachineIds: ['gone-machine'],
  })
}

beforeEach(() => {
  saved.length = 0
  removeRegisteredLocalData('refusedSessionProject')
})

describe('alpha browser session upgrades to the beta', () => {
  it('keeps machines, tools, libraries and settings exactly', () => {
    const blob = alphaBlob(sessionProject('examples/01-fixture-plate/fixture-plate.camproject', false))
    const merged = persistMerge(structuredClone(blob), useCamStore.getState())
    expect(merged.machineLibrary.map(m => [m.id, m.name, m.travel])).toEqual(blob.machineLibrary.map(m => [m.id, m.name, m.travel]))
    expect(merged.toolLibrary.map(t => [t.id, t.name, t.diameter, t.toolNumber])).toEqual(blob.toolLibrary.map(t => [t.id, t.name, t.diameter, t.toolNumber]))
    expect(merged.toolLibraries).toEqual(blob.toolLibraries)
    expect(merged.appSettings.projectionToleranceDefault).toBe(0.123)
    expect(merged.control.activeMachineId).toBe('shop-router')
    expect(merged.removedMachineIds).toEqual(['gone-machine'])
  })

  it('opens a session project without old sketches unchanged (setups, operations, tools, stock)', () => {
    const project = sessionProject('examples/01-fixture-plate/fixture-plate.camproject', false)
    const merged = persistMerge(alphaBlob(project), useCamStore.getState())
    expect(merged.project.id).toBe(project.id)
    expect(merged.project.name).toBe(project.name)
    const ops = (p: { setups: Array<{ id: string; operations: Array<{ id: string; type: string; toolId?: string }> }> }) =>
      p.setups.map(s => [s.id, s.operations.map(o => [o.id, o.type, o.toolId])])
    expect(ops(merged.project)).toEqual(ops(project))
    expect(merged.project.sceneStock).toMatchObject(project.sceneStock)
    expect(merged.project.stocks).toEqual(project.stocks)
    expect(merged.project.machine.controller).toBe(project.machine.controller)
    expect(hasKeptSessionProject()).toBe(false)
  })

  it('keeps a refused session project, warns with Save a copy, and saves it as a file', async () => {
    const project = sessionProject('Example Projects/Full Suite.camproject', true)
    expect(project.geometry.some((g: { sketches?: unknown[] }) => (g.sketches ?? []).length > 0)).toBe(true)
    const merged = persistMerge(alphaBlob(project), useCamStore.getState())

    // The beta still refuses it (ADR-0040)...
    expect(merged.project.id).not.toBe(project.id)
    // ...but the work is kept, byte for byte, and the refusal is said where it is seen.
    expect(JSON.parse(readRegisteredLocalData('refusedSessionProject')!)).toEqual(project)
    const warning = merged.consoleEvents.find(e => e.action?.kind === 'save-kept-project')
    expect(warning?.severity).toBe('warning')
    expect(warning?.message).toMatch(/before sketches held layers/)
    expect(warning?.message).toMatch(/kept on this computer/)

    // Machines and tools still come back with the refused project.
    expect(merged.machineLibrary.some(m => m.id === 'shop-router')).toBe(true)
    expect(merged.toolLibrary.some(t => t.id === 'my-upcut')).toBe(true)

    expect(await saveKeptSessionProject()).toBe('download')
    expect(saved).toHaveLength(1)
    expect(saved[0].name).toBe('Full Suite (older version).camproject')
    expect(JSON.parse(saved[0].text)).toEqual(project)
    // Saving a copy never deletes the kept one.
    expect(hasKeptSessionProject()).toBe(true)
  })

  it('never overwrites a kept copy, and says nothing on a later clean boot', () => {
    const first = sessionProject('Example Projects/Full Suite.camproject', true)
    persistMerge(alphaBlob(first), useCamStore.getState())
    const second = { ...first, id: 'another-project', name: 'Another' }
    persistMerge(alphaBlob(second), useCamStore.getState())
    expect(JSON.parse(readRegisteredLocalData('refusedSessionProject')!).id).toBe(first.id)

    const clean = persistMerge(alphaBlob(sessionProject('examples/01-fixture-plate/fixture-plate.camproject', false)), useCamStore.getState())
    expect(clean.consoleEvents.some(e => e.action?.kind === 'save-kept-project')).toBe(false)
  })
})
