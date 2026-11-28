import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { typedMock } from '../support/typedMock'

const meshes = vi.hoisted(() => new Map<string, ArrayBuffer>())
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async (id: string, bytes: ArrayBuffer) => { meshes.set(id, bytes) }),
  loadCachedSTL: vi.fn(async (id: string) => meshes.get(id) ?? null),
  removeCachedSTL: vi.fn(async () => {}),
}))
const { useCamStore } = await import('../../store')
const { resetDocumentHolder } = await import('../../doc/documentHolder')
const { STARTER_VISES, placeStarterVise } = await import('../../ui2/workholding/starterVises')
const { resolveWorkholding } = await import('../../lib/workholding/resolveWorkholding')
const state = () => useCamStore.getState()

beforeEach(() => {
  resetDocumentHolder()
  meshes.clear()
  state().newProject()
  vi.stubGlobal('window', {})
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const id = STARTER_VISES.find(v => v.url === url)!.id
    return new Response(readFileSync(resolve(`examples/workholding/${id}/${id}.workholding.json`), 'utf8'))
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('WO-3469 starter vise picker', () => {
  it('offers exactly the seven shipped generic options without embedding STEP geometry', () => {
    expect(STARTER_VISES.map(v => v.id)).toEqual([
      'low-profile-vise-200', 'mini-vise-200', 'modular-vise-128', 'modular-vise-134',
      'single-station-vise-inch', 'single-station-vise-metric', 'screw-vise-163',
    ])
    for (const vise of STARTER_VISES) {
      expect(vise.url).toContain('.workholding.json')
      expect(vise.picture).toContain(vise.id)
    }
  })
  for (const viseIndex of [0, 1, 2, 3, 4, 5, 6]) {
    it(`places option ${viseIndex + 1} through file import with one undo step and working jaw travel`, async () => {
      const vise = STARTER_VISES[viseIndex]
      const source = JSON.parse(readFileSync(`examples/workholding/${vise.id}/${vise.id}.workholding.json`, 'utf8'))
      const depth = state().projectHistory.length
      const instanceId = await placeStarterVise(vise)
      expect(instanceId).toBeTruthy()
      expect(state().projectHistory.length).toBe(depth + 1)
      const model = state().project.workholding!
      const instance = model.instances.find(i => i.id === instanceId)!
      const definition = model.definitions.find(d => d.id === instance.definitionId)!
      expect(definition.name).toBe(source.definition.name)
      expect(instance.worldPose).toEqual(source.placedAt.worldPose)
      expect(instance.jointValuesMm).toEqual(source.placedAt.jointValuesMm)
      expect(state().project.geometry.filter(g => g.workholding)).toHaveLength(definition.components.length)
      expect(meshes.size).toBe(definition.components.length)
      state().undo()
      expect(state().project.workholding?.instances ?? []).toHaveLength(0)
      state().redo()
      const moving = definition.components.find(c => c.joint)!
      for (const opening of [moving.joint!.minMm, moving.joint!.maxMm, moving.joint!.minMm]) {
        expect(state().setWorkholdingJointValue(instanceId!, moving.id, opening)).toBe(opening)
        const resolved = await resolveWorkholding(state().project, state().project.activeSetupId)
        expect(resolved.bodies.length).toBe(definition.components.length)
        expect(resolved.bodies.every(b => b.shape === 'exact')).toBe(true)
        expect(state().project.workholding!.instances[0].jointValuesMm[moving.id]).toBe(opening)
      }
    })
  }
  it('does not mutate the project when a packaged asset cannot load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    const depth = state().projectHistory.length
    await expect(placeStarterVise(STARTER_VISES[0])).rejects.toThrow('404')
    expect(state().projectHistory.length).toBe(depth)
    expect(state().project.workholding?.instances ?? []).toHaveLength(0)
  })
})
