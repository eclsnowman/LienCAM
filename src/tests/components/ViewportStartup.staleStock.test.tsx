// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { typedMock } from '../support/typedMock'
import { createFakeSceneRuntime } from '../model3d/fakeSceneRuntime'

const pending = vi.hoisted(() => ({
  finish: () => {}, isCurrent: (): boolean => true, rebuildStock: vi.fn(), restoreNests: vi.fn(),
}))
vi.mock('../../lib/viewport/CNCViewport', () => {
  // jsdom has no WebGL; substitute the imperative renderer, keeping the real mount effect.
  class CNCViewport {
    constructor() {
      const methods = new Map<string, unknown>([
        ['referenceImageHost', () => ({ runtime: createFakeSceneRuntime(), canvas: document.createElement('canvas') })],
        ['rebuildStock', pending.rebuildStock],
      ])
      return new Proxy(this, { get: (_target, key) => {
        if (typeof key !== 'string') return undefined
        if (!methods.has(key)) methods.set(key, vi.fn())
        return methods.get(key)
      } })
    }
  }
  return typedMock<typeof import('../../lib/viewport/CNCViewport')>({
    CNCViewport: CNCViewport as unknown as typeof import('../../lib/viewport/CNCViewport').CNCViewport,
  })
})
vi.mock('../../components/viewport/ViewCube', () => typedMock<typeof import('../../components/viewport/ViewCube')>({ ViewCube: () => <></> }))
vi.mock('../../lib/viewport/restoreScene', async importOriginal => typedMock<typeof import('../../lib/viewport/restoreScene')>({
  ...await importOriginal<typeof import('../../lib/viewport/restoreScene')>(),
  restoreGeometryToViewport: vi.fn((...args: unknown[]) => {
    pending.isCurrent = (args[6] as (() => boolean) | undefined) ?? (() => true)
    return new Promise<void>(resolve => { pending.finish = resolve })
  }),
  restoreNestsToViewport: pending.restoreNests,
}))
const { useCamStore } = await import('../../store')
const { Viewport } = await import('../../components/viewport/Viewport')

afterEach(() => { cleanup(); vi.clearAllMocks() })

it('a startup restore superseded by File New cannot finish geometry, nests or stock', async () => {
  useCamStore.getState().newProject()
  // A real geometry record makes startup enter the asynchronous restore route.
  const { readFileSync } = await import('node:fs')
  const file = JSON.parse(readFileSync('Example Projects/Adaptive Clearing Shapes.camproject', 'utf8'))
  useCamStore.setState(s => ({ project: { ...s.project, geometry: file.geometry } }))
  render(<Viewport />)
  expect(pending.isCurrent()).toBe(true)
  act(() => { useCamStore.getState().newProject() })
  pending.rebuildStock.mockClear()
  pending.restoreNests.mockClear()
  await act(async () => { pending.finish() })
  expect(pending.isCurrent(), 'the geometry loader must be cancelled too').toBe(false)
  expect(pending.restoreNests).not.toHaveBeenCalled()
  expect(pending.rebuildStock).not.toHaveBeenCalled()
})
